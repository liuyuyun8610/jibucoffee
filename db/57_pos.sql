-- 在 Supabase SQL Editor 執行（jibucoffee 專案 ntmvivvhdapbckljevck）
-- 自建 POS 第一階段（2026-12-05）：點餐、現金／LINE Pay 收款紀錄、作廢、銷售報表。
-- 規劃見桌面「一坨咖啡_自建POS_規劃總整理.md」。原則：
--   ・金額一律由後端依菜單計算（前端傳的價格不採信），整數新台幣
--   ・訂單不刪除，只能作廢（留作廢人／時間／原因）
--   ・client_uuid 防重送：同一次結帳按兩下只會成立一筆
--   ・第一階段 LINE Pay 只是「記錄已收款」（店內既有方式收），尚未串 LINE Pay API；發票仍由 iCHEF 開
-- 付款方式：現金、LINE Pay、Uber Eats、轉帳（iCHEF 現有三種＋轉帳）。
-- 需先跑過 db/08（menu）、db/12（staff、is_owner）、db/24（is_daily_closer）。可重複執行。

-- 在職員工（任何職位）
create or replace function public.is_active_staff()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.staff where id = auth.uid() and is_active)
$$;

-- 菜單價格是文字（例「135」），轉成整數；轉不出來＝時價（null）
create or replace function public.menu_price_int(p text)
returns int language sql immutable as $$
  select case when p ~ '^\s*\d+\s*$' then trim(p)::int else null end
$$;

-- 0) 收銀商品：自己一份，不直接用官網菜單（iCHEF 的分類比官網多：咖啡酒、零售、咖啡豆…）。
--    先從官網菜單匯入，之後用 iCHEF 商品報表補齊。price 為 null＝時價（結帳時手填）。
create table if not exists public.pos_categories (
  id          serial primary key,
  key         text not null unique,          -- 對應加價選項 applies_to
  name        text not null,
  sort_order  int  not null default 0,
  is_active   boolean not null default true
);
create table if not exists public.pos_products (
  id           serial primary key,
  category_id  int  not null references public.pos_categories(id),
  name         text not null,
  price        int  check (price is null or price >= 0),
  menu_item_id bigint,                         -- 對應官網菜單（可空）
  sort_order   int  not null default 0,
  is_active    boolean not null default true,
  created_at   timestamptz not null default now(),
  unique (category_id, name)
);
insert into public.pos_categories (key, name, sort_order)
select key, name_zh, sort_order from public.menu_categories where is_active
on conflict (key) do nothing;
insert into public.pos_products (category_id, name, price, menu_item_id, sort_order)
select pc.id, i.name_zh, public.menu_price_int(i.price), i.id, i.sort_order
  from public.menu_items i join public.menu_categories c on c.id = i.category_id join public.pos_categories pc on pc.key = c.key
 where i.is_active
on conflict (category_id, name) do nothing;

-- 1) 加價選項：溫度、換奶、加濃縮…（applies_to＝菜單分類 key，空＝全部品項）
create table if not exists public.pos_modifiers (
  id          serial primary key,
  group_key   text not null,                 -- temp / milk / extra / sugar …同組單選
  name        text not null,
  price       int  not null default 0 check (price >= 0),
  applies_to  text[],                        -- 例 {espresso}；null＝全部
  sort_order  int  not null default 0,
  is_active   boolean not null default true,
  unique (group_key, name)
);
insert into public.pos_modifiers (group_key, name, price, applies_to, sort_order) values
  ('temp',  '熱',         0,  '{espresso,not_coffee,pour_over}', 10),
  ('temp',  '冰',         0,  '{espresso,not_coffee,pour_over}', 11),
  ('milk',  '換燕麥奶',   20, '{espresso}', 20),
  ('extra', '多一份濃縮', 15, '{espresso}', 30)
on conflict (group_key, name) do nothing;

-- 2) 訂單
create table if not exists public.pos_orders (
  id            uuid primary key default gen_random_uuid(),
  client_uuid   uuid not null unique,                     -- 防重送
  business_date date not null default ((now() at time zone 'Asia/Taipei')::date),
  ticket_no     int  not null,                            -- 當日取餐號，從 1 起
  dine          text not null default '內用' check (dine in ('內用','外帶')),
  subtotal      int  not null check (subtotal >= 0),
  discount      int  not null default 0 check (discount >= 0),
  total         int  not null check (total >= 0),
  pay_method    text not null check (pay_method in ('cash','linepay','ubereats','transfer')),
  cash_received int,
  change_due    int,
  status        text not null default 'paid' check (status in ('paid','void')),
  note          text,
  void_reason   text,
  voided_by     uuid references public.staff(id),
  voided_at     timestamptz,
  created_by    uuid references public.staff(id),
  created_at    timestamptz not null default now(),
  unique (business_date, ticket_no)
);
create index if not exists pos_orders_date_idx on public.pos_orders (business_date, status);

create table if not exists public.pos_order_items (
  id           bigserial primary key,
  order_id     uuid not null references public.pos_orders(id) on delete restrict,
  product_id   int,                            -- pos_products.id；改名或下架也留得住（name 是快照）
  category_key text,
  name         text not null,
  unit_price   int  not null check (unit_price >= 0),
  mods         jsonb not null default '[]',    -- [{id,name,price}]
  mods_price   int  not null default 0,
  qty          int  not null check (qty > 0),
  note         text,
  line_total   int  not null
);
create index if not exists pos_order_items_order_idx on public.pos_order_items (order_id);

alter table public.pos_categories  enable row level security;
alter table public.pos_products    enable row level security;
alter table public.pos_modifiers   enable row level security;
alter table public.pos_orders      enable row level security;
alter table public.pos_order_items enable row level security;

-- 讀：在職員工都能看（收銀、查單）；寫：只能經下方函式，或老闆管理選項
drop policy if exists pos_categories_read on public.pos_categories;
create policy pos_categories_read on public.pos_categories for select to authenticated using (public.is_active_staff());
drop policy if exists pos_categories_owner on public.pos_categories;
create policy pos_categories_owner on public.pos_categories for all to authenticated using (public.is_owner()) with check (public.is_owner());
drop policy if exists pos_products_read on public.pos_products;
create policy pos_products_read on public.pos_products for select to authenticated using (public.is_active_staff());
drop policy if exists pos_products_owner on public.pos_products;
create policy pos_products_owner on public.pos_products for all to authenticated using (public.is_owner()) with check (public.is_owner());
drop policy if exists pos_modifiers_read  on public.pos_modifiers;
create policy pos_modifiers_read  on public.pos_modifiers for select to authenticated using (public.is_active_staff());
drop policy if exists pos_modifiers_owner on public.pos_modifiers;
create policy pos_modifiers_owner on public.pos_modifiers for all to authenticated using (public.is_owner()) with check (public.is_owner());
drop policy if exists pos_orders_read on public.pos_orders;
create policy pos_orders_read on public.pos_orders for select to authenticated using (public.is_active_staff());
drop policy if exists pos_order_items_read on public.pos_order_items;
create policy pos_order_items_read on public.pos_order_items for select to authenticated using (public.is_active_staff());
revoke insert, update, delete on public.pos_orders, public.pos_order_items from anon, authenticated;

-- 3) 結帳：p_items = [{product_id, qty, mod_ids:[..], note, price(僅時價品項)}]
create or replace function public.pos_create_order(
  p_client uuid, p_items jsonb, p_pay text, p_dine text default '內用',
  p_cash int default null, p_discount int default 0, p_note text default null
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_old public.pos_orders; v_id uuid; v_date date := (now() at time zone 'Asia/Taipei')::date;
  v_no int; v_sub int := 0; v_total int; it jsonb; m record; v_price int; v_qty int;
  v_mods jsonb; v_mp int; md record; v_cat text; v_lines jsonb := '[]';
begin
  if not public.is_pos_user() then raise exception '這個帳號沒有開收銀權限' using errcode = '42501'; end if;   -- is_pos_user 見 db/58
  select * into v_old from public.pos_orders where client_uuid = p_client;
  if found then   -- 同一次結帳重送：回傳原本那筆
    return jsonb_build_object('id', v_old.id, 'ticket_no', v_old.ticket_no, 'total', v_old.total, 'change_due', v_old.change_due, 'dup', true);
  end if;
  if p_pay not in ('cash','linepay','ubereats','transfer') then raise exception '付款方式不正確'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception '訂單沒有品項'; end if;

  for it in select * from jsonb_array_elements(p_items) loop
    select p.id, p.name as name_zh, p.price, p.is_active, c.key as cat into m
      from public.pos_products p join public.pos_categories c on c.id = p.category_id
     where p.id = (it->>'product_id')::int;
    if not found or not m.is_active then raise exception '品項不存在或已下架'; end if;
    v_price := m.price;
    if v_price is null then   -- 時價品項（期間限定、小黑板）才接受手填價格
      v_price := nullif(it->>'price','')::int;
      if v_price is null or v_price <= 0 then raise exception '「%」是時價品項，請填價格', m.name_zh; end if;
    end if;
    v_qty := coalesce((it->>'qty')::int, 1);
    if v_qty < 1 or v_qty > 99 then raise exception '數量不正確'; end if;
    v_mods := '[]'; v_mp := 0;
    for md in select p.* from public.pos_modifiers p
               where p.id in (select (x)::int from jsonb_array_elements_text(coalesce(it->'mod_ids','[]')) x)
                 and p.is_active and (p.applies_to is null or m.cat = any(p.applies_to))
               order by p.sort_order loop
      v_mods := v_mods || jsonb_build_object('id', md.id, 'name', md.name, 'price', md.price);
      v_mp := v_mp + md.price;
    end loop;
    v_sub := v_sub + (v_price + v_mp) * v_qty;
    v_lines := v_lines || jsonb_build_object('product_id', m.id, 'cat', m.cat, 'name', m.name_zh, 'unit_price', v_price,
      'mods', v_mods, 'mods_price', v_mp, 'qty', v_qty, 'note', nullif(trim(coalesce(it->>'note','')),''), 'line_total', (v_price + v_mp) * v_qty);
  end loop;

  if coalesce(p_discount,0) < 0 or coalesce(p_discount,0) > v_sub then raise exception '折扣不正確'; end if;
  v_total := v_sub - coalesce(p_discount,0);
  if p_pay = 'cash' and (p_cash is null or p_cash < v_total) then raise exception '收現金額不足'; end if;

  perform pg_advisory_xact_lock(hashtext('pos_ticket_' || v_date));
  select coalesce(max(ticket_no), 0) + 1 into v_no from public.pos_orders where business_date = v_date;

  insert into public.pos_orders (client_uuid, business_date, ticket_no, dine, subtotal, discount, total, pay_method,
                                 cash_received, change_due, note, created_by)
  values (p_client, v_date, v_no, coalesce(p_dine,'內用'), v_sub, coalesce(p_discount,0), v_total, p_pay,
          case when p_pay = 'cash' then p_cash end, case when p_pay = 'cash' then p_cash - v_total end,
          nullif(trim(coalesce(p_note,'')),''), auth.uid())
  returning id into v_id;

  insert into public.pos_order_items (order_id, product_id, category_key, name, unit_price, mods, mods_price, qty, note, line_total)
  select v_id, (l->>'product_id')::int, l->>'cat', l->>'name', (l->>'unit_price')::int, l->'mods', (l->>'mods_price')::int,
         (l->>'qty')::int, l->>'note', (l->>'line_total')::int
    from jsonb_array_elements(v_lines) l;

  return jsonb_build_object('id', v_id, 'ticket_no', v_no, 'total', v_total,
    'change_due', case when p_pay = 'cash' then p_cash - v_total end, 'dup', false);
end $$;

-- 4) 作廢：老闆或可日結者；員工只能作廢當天的單
create or replace function public.pos_void_order(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare o public.pos_orders;
begin
  if not public.is_pos_user() or not public.is_daily_closer() then raise exception '只有開了收銀權限、且可做大交班的人可以作廢' using errcode = '42501'; end if;
  if coalesce(trim(p_reason),'') = '' then raise exception '請填作廢原因'; end if;
  select * into o from public.pos_orders where id = p_id for update;
  if not found then raise exception '找不到這筆訂單'; end if;
  if o.status = 'void' then return; end if;
  if not public.is_owner() and o.business_date <> (now() at time zone 'Asia/Taipei')::date then
    raise exception '只能作廢今天的訂單，之前的請老闆處理';
  end if;
  update public.pos_orders set status = 'void', void_reason = trim(p_reason), voided_by = auth.uid(), voided_at = now() where id = p_id;
end $$;

revoke all on function public.pos_create_order(uuid, jsonb, text, text, int, int, text) from public, anon;
revoke all on function public.pos_void_order(uuid, text) from public, anon;
grant execute on function public.pos_create_order(uuid, jsonb, text, text, int, int, text) to authenticated;
grant execute on function public.pos_void_order(uuid, text) to authenticated;
