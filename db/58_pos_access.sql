-- 在 Supabase SQL Editor 執行（jibucoffee 專案 ntmvivvhdapbckljevck）
-- 收銀（POS）測試期只開給指定帳號（2026-12-05 使用者指定：只讓自己的帳號看到收銀）。
-- staff.can_pos：有勾才看得到收銀入口、能結帳、能看訂單、能作廢。只有 owner 能改這個欄位。
-- 開給某人：update public.staff set can_pos = true where email = '...';
-- 需先跑過 db/57。可重複執行。

alter table public.staff add column if not exists can_pos boolean not null default false;

create or replace function public.is_pos_user()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.staff where id = auth.uid() and is_active and can_pos)
$$;

-- 欄位保護補上 can_pos（其餘照 db/23）
create or replace function public.protect_staff_columns()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then
    new.role             := old.role;
    new.base_salary      := old.base_salary;
    new.insured_salary   := old.insured_salary;
    new.employee_no      := old.employee_no;
    new.department       := old.department;
    new.position         := old.position;
    new.hire_date        := old.hire_date;
    new.labor_insurance  := old.labor_insurance;
    new.health_insurance := old.health_insurance;
    new.pension          := old.pension;
    new.is_active        := old.is_active;
    new.name             := old.name;
    new.employ_type      := old.employ_type;
    new.hourly_rate      := old.hourly_rate;
    new.can_daily_close  := old.can_daily_close;
    new.can_pos          := old.can_pos;
  end if;
  return new;
end;
$$;

-- 讀取：只有收銀使用者（商品、選項、訂單）
drop policy if exists pos_categories_read on public.pos_categories;
create policy pos_categories_read on public.pos_categories for select to authenticated using (public.is_pos_user());
drop policy if exists pos_products_read on public.pos_products;
create policy pos_products_read on public.pos_products for select to authenticated using (public.is_pos_user());
drop policy if exists pos_modifiers_read on public.pos_modifiers;
create policy pos_modifiers_read on public.pos_modifiers for select to authenticated using (public.is_pos_user());
drop policy if exists pos_orders_read on public.pos_orders;
create policy pos_orders_read on public.pos_orders for select to authenticated using (public.is_pos_user());
drop policy if exists pos_order_items_read on public.pos_order_items;
create policy pos_order_items_read on public.pos_order_items for select to authenticated using (public.is_pos_user());

-- 結帳、作廢也只限收銀使用者（同 db/57 的函式，權限檢查改成 is_pos_user）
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


-- 開給誰：不寫在這裡（公開 repo 不放 email），另外執行 update public.staff set can_pos = true where id = '<staff id>';
