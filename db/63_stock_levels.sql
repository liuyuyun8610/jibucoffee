-- 在 Supabase SQL Editor 執行（jibucoffee 專案 ntmvivvhdapbckljevck）
-- 庫存量與自動扣料（2026-12-05，POS 規劃第 8 節）：
--   ・stock_items 加「要追蹤」「庫存單位」「每叫貨單位換算」「現有量」「安全量」
--   ・pos_recipes：每個收銀品項用掉哪些庫存、各多少（庫存單位）
--   ・收銀結帳（status → paid）自動扣料；已結帳的單作廢自動加回
--   ・叫貨（purchases 新增／修改／刪除）自動加減，用品名對應 stock_items.name
--   ・盤點：stock_count() 直接改成實際數量，差額記一筆
--   ・每一筆增減都記在 stock_moves，可追溯
-- 需先跑過 db/18、db/57～59。可重複執行。

alter table public.stock_items add column if not exists track     boolean not null default false;  -- 要追蹤庫存量
alter table public.stock_items add column if not exists base_unit text;                             -- 庫存單位（g、ml、個）
alter table public.stock_items add column if not exists pack_size numeric not null default 1;      -- 叫貨 1 個單位＝多少庫存單位（例：牛奶 1 瓶＝946 ml）
alter table public.stock_items add column if not exists on_hand   numeric not null default 0;      -- 現有量（庫存單位）
alter table public.stock_items add column if not exists safe_qty  numeric not null default 0;      -- 安全量（低於就提醒叫貨）

create table if not exists public.stock_moves (
  id            bigserial primary key,
  stock_item_id uuid not null references public.stock_items(id),
  delta         numeric not null,                 -- 正＝增加、負＝減少（庫存單位）
  kind          text not null check (kind in ('sale','sale_void','purchase','purchase_edit','count','adjust')),
  ref_id        text,                             -- 訂單 id／叫貨 id
  note          text,
  after_qty     numeric,                          -- 異動後的現有量
  created_by    uuid,
  created_at    timestamptz not null default now()
);
create index if not exists stock_moves_item_idx on public.stock_moves (stock_item_id, created_at desc);

create table if not exists public.pos_recipes (
  product_id    int  not null references public.pos_products(id),
  stock_item_id uuid not null references public.stock_items(id),
  qty           numeric not null check (qty > 0),  -- 做一份用掉多少（庫存單位）
  primary key (product_id, stock_item_id)
);

alter table public.stock_moves enable row level security;
alter table public.pos_recipes enable row level security;
drop policy if exists stock_moves_read on public.stock_moves;
create policy stock_moves_read on public.stock_moves for select to authenticated using (public.is_owner() or public.is_pos_user());
revoke insert, update, delete on public.stock_moves from anon, authenticated;
drop policy if exists pos_recipes_all on public.pos_recipes;
create policy pos_recipes_all on public.pos_recipes for all to authenticated using (public.is_owner() or public.is_pos_user()) with check (public.is_owner() or public.is_pos_user());
grant select, insert, update, delete on public.pos_recipes to authenticated;
-- 收銀使用者也能讀、改庫存品項（設定追蹤、安全量）
drop policy if exists "stock_items pos user" on public.stock_items;
create policy "stock_items pos user" on public.stock_items for all to authenticated using (public.is_pos_user()) with check (public.is_pos_user());

-- 共用：異動一筆
create or replace function public.stock_move(p_item uuid, p_delta numeric, p_kind text, p_ref text, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare v_after numeric;
begin
  if p_delta = 0 then return; end if;
  update public.stock_items set on_hand = on_hand + p_delta where id = p_item returning on_hand into v_after;
  insert into public.stock_moves (stock_item_id, delta, kind, ref_id, note, after_qty, created_by)
  values (p_item, p_delta, p_kind, p_ref, p_note, v_after, auth.uid());
end $$;
revoke all on function public.stock_move(uuid, numeric, text, text, text) from public, anon, authenticated;

-- 1) 收銀結帳扣料／已結帳作廢加回
create or replace function public.pos_orders_stock()
returns trigger language plpgsql security definer set search_path = public as $$
declare r record; sgn int;
begin
  if new.status = 'paid' and old.status is distinct from 'paid' then sgn := -1;
  elsif old.status = 'paid' and new.status = 'void' then sgn := 1;
  else return new; end if;
  for r in
    select rc.stock_item_id, sum(rc.qty * i.qty) as used
      from public.pos_order_items i join public.pos_recipes rc on rc.product_id = i.product_id
      join public.stock_items s on s.id = rc.stock_item_id and s.track
     where i.order_id = new.id and not i.voided
     group by rc.stock_item_id
  loop
    perform public.stock_move(r.stock_item_id, sgn * r.used, case when sgn < 0 then 'sale' else 'sale_void' end, new.id::text,
      new.ticket_no || ' 號' || case when sgn < 0 then '結帳' else '作廢' end);
  end loop;
  return new;
end $$;
drop trigger if exists pos_orders_stock on public.pos_orders;
create trigger pos_orders_stock after update of status on public.pos_orders for each row execute function public.pos_orders_stock();

-- 2) 叫貨加減（品名對應、只算有追蹤的）
create or replace function public.purchases_stock()
returns trigger language plpgsql security definer set search_path = public as $$
declare s record; d numeric;
begin
  if tg_op in ('UPDATE','DELETE') then
    select * into s from public.stock_items where name = old.item_name and track limit 1;
    if found then perform public.stock_move(s.id, -old.quantity * s.pack_size, case when tg_op = 'DELETE' then 'purchase_edit' else 'purchase_edit' end, old.id::text,
      case when tg_op = 'DELETE' then '刪除叫貨 ' else '修改叫貨（扣回原數量）' end || old.order_date); end if;
  end if;
  if tg_op in ('INSERT','UPDATE') then
    select * into s from public.stock_items where name = new.item_name and track limit 1;
    if found then perform public.stock_move(s.id, new.quantity * s.pack_size, 'purchase', new.id::text, '叫貨 ' || new.order_date); end if;
  end if;
  return coalesce(new, old);
end $$;
drop trigger if exists purchases_stock on public.purchases;
create trigger purchases_stock after insert or delete or update of quantity, item_name on public.purchases for each row execute function public.purchases_stock();

-- 3) 盤點：把現有量改成實際數量
create or replace function public.stock_count(p_item uuid, p_actual numeric, p_note text default null)
returns numeric language plpgsql security definer set search_path = public as $$
declare cur numeric;
begin
  if not (public.is_owner() or public.is_pos_user()) then raise exception '沒有權限盤點' using errcode = '42501'; end if;
  if p_actual is null or p_actual < 0 then raise exception '數量不正確'; end if;
  select on_hand into cur from public.stock_items where id = p_item for update;
  if not found then raise exception '找不到這個品項'; end if;
  perform public.stock_move(p_item, p_actual - cur, 'count', null, coalesce(nullif(trim(p_note),''), '盤點'));
  return p_actual;
end $$;
revoke all on function public.stock_count(uuid, numeric, text) from public, anon;
grant execute on function public.stock_count(uuid, numeric, text) to authenticated;
