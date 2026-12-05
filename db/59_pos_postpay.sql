-- 在 Supabase SQL Editor 執行（jibucoffee 專案 ntmvivvhdapbckljevck）
-- 收銀改成「後結帳」（2026-12-05 使用者：我們是後結帳，先點餐出單，客人要走才結帳）。
--   送單：pos_open_order → 訂單狀態 open（未結帳），有取餐號、可填桌號
--   加點：pos_add_items（同一張單再加，每次送單是一個批次，之後出製作單用）
--   刪單品：pos_void_item（結帳前客人取消一杯；留紀錄不刪）
--   結帳：pos_pay_order → paid；總額一律由後端依明細重算
--   作廢整單：pos_void_order（open／paid 都可）
-- 每個寫入都帶 client_uuid 防重送。需先跑過 db/57、db/58。可重複執行。

-- 1) 欄位
alter table public.pos_orders drop constraint if exists pos_orders_status_check;
alter table public.pos_orders add constraint pos_orders_status_check check (status in ('open','paid','void'));
alter table public.pos_orders alter column status set default 'open';
alter table public.pos_orders alter column pay_method drop not null;
alter table public.pos_orders drop constraint if exists pos_orders_pay_method_check;
alter table public.pos_orders add constraint pos_orders_pay_method_check check (pay_method is null or pay_method in ('cash','linepay','ubereats','transfer'));
alter table public.pos_orders add column if not exists table_label text;          -- 桌號／牌號（可空）
alter table public.pos_orders add column if not exists paid_at timestamptz;
alter table public.pos_orders add column if not exists paid_by uuid references public.staff(id);
update public.pos_orders set paid_at = created_at, paid_by = created_by where status = 'paid' and paid_at is null;

alter table public.pos_order_items add column if not exists batch_no int not null default 1;
alter table public.pos_order_items add column if not exists created_at timestamptz not null default now();
alter table public.pos_order_items add column if not exists created_by uuid references public.staff(id);
alter table public.pos_order_items add column if not exists voided boolean not null default false;
alter table public.pos_order_items add column if not exists void_reason text;
alter table public.pos_order_items add column if not exists voided_at timestamptz;

-- 每一次送單／加點／結帳的防重送紀錄
create table if not exists public.pos_requests (
  client_uuid uuid primary key,
  order_id    uuid not null references public.pos_orders(id),
  kind        text not null,                -- open / add / pay
  batch_no    int,
  created_at  timestamptz not null default now()
);
alter table public.pos_requests enable row level security;
revoke all on public.pos_requests from anon, authenticated;

-- 2) 共用：把前端品項換算成明細（價格全以資料庫為準）
create or replace function public.pos_price_lines(p_items jsonb)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare it jsonb; m record; md record; v_price int; v_qty int; v_mods jsonb; v_mp int; v_lines jsonb := '[]';
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception '沒有品項'; end if;
  for it in select * from jsonb_array_elements(p_items) loop
    select p.id, p.name, p.price, p.is_active, c.key as cat into m
      from public.pos_products p join public.pos_categories c on c.id = p.category_id
     where p.id = (it->>'product_id')::int;
    if not found or not m.is_active then raise exception '品項不存在或已下架'; end if;
    v_price := m.price;
    if v_price is null then
      v_price := nullif(it->>'price','')::int;
      if v_price is null or v_price <= 0 then raise exception '「%」是時價品項，請填價格', m.name; end if;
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
    v_lines := v_lines || jsonb_build_object('product_id', m.id, 'cat', m.cat, 'name', m.name, 'unit_price', v_price,
      'mods', v_mods, 'mods_price', v_mp, 'qty', v_qty, 'note', nullif(trim(coalesce(it->>'note','')),''), 'line_total', (v_price + v_mp) * v_qty);
  end loop;
  return v_lines;
end $$;

create or replace function public.pos_insert_lines(p_order uuid, p_batch int, p_lines jsonb)
returns void language sql security definer set search_path = public as $$
  insert into public.pos_order_items (order_id, batch_no, product_id, category_key, name, unit_price, mods, mods_price, qty, note, line_total, created_by)
  select p_order, p_batch, (l->>'product_id')::int, l->>'cat', l->>'name', (l->>'unit_price')::int, l->'mods', (l->>'mods_price')::int,
         (l->>'qty')::int, l->>'note', (l->>'line_total')::int, auth.uid()
    from jsonb_array_elements(p_lines) l;
$$;

create or replace function public.pos_recalc(p_order uuid)
returns void language sql security definer set search_path = public as $$
  update public.pos_orders o
     set subtotal = s.sub, total = greatest(s.sub - o.discount, 0)
    from (select coalesce(sum(line_total) filter (where not voided), 0)::int sub from public.pos_order_items where order_id = p_order) s
   where o.id = p_order;
$$;

-- 3) 送單（開新單，未結帳）
create or replace function public.pos_open_order(
  p_client uuid, p_items jsonb, p_dine text default '內用', p_table text default null, p_note text default null
) returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.pos_requests; o public.pos_orders; v_id uuid; v_date date := (now() at time zone 'Asia/Taipei')::date; v_no int; v_lines jsonb;
begin
  if not public.is_pos_user() then raise exception '這個帳號沒有開收銀權限' using errcode = '42501'; end if;
  select * into r from public.pos_requests where client_uuid = p_client;
  if found then select * into o from public.pos_orders where id = r.order_id;
    return jsonb_build_object('id', o.id, 'ticket_no', o.ticket_no, 'total', o.total, 'dup', true); end if;
  v_lines := public.pos_price_lines(p_items);
  perform pg_advisory_xact_lock(hashtext('pos_ticket_' || v_date));
  select coalesce(max(ticket_no), 0) + 1 into v_no from public.pos_orders where business_date = v_date;
  insert into public.pos_orders (client_uuid, business_date, ticket_no, dine, table_label, subtotal, discount, total, status, note, created_by)
  values (p_client, v_date, v_no, coalesce(p_dine,'內用'), nullif(trim(coalesce(p_table,'')),''), 0, 0, 0, 'open', nullif(trim(coalesce(p_note,'')),''), auth.uid())
  returning id into v_id;
  perform public.pos_insert_lines(v_id, 1, v_lines);
  perform public.pos_recalc(v_id);
  insert into public.pos_requests (client_uuid, order_id, kind, batch_no) values (p_client, v_id, 'open', 1);
  select * into o from public.pos_orders where id = v_id;
  return jsonb_build_object('id', v_id, 'ticket_no', v_no, 'total', o.total, 'dup', false);
end $$;

-- 4) 加點
create or replace function public.pos_add_items(p_client uuid, p_order uuid, p_items jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.pos_requests; o public.pos_orders; v_lines jsonb; v_batch int;
begin
  if not public.is_pos_user() then raise exception '這個帳號沒有開收銀權限' using errcode = '42501'; end if;
  select * into r from public.pos_requests where client_uuid = p_client;
  if found then select * into o from public.pos_orders where id = r.order_id;
    return jsonb_build_object('id', o.id, 'ticket_no', o.ticket_no, 'total', o.total, 'batch_no', r.batch_no, 'dup', true); end if;
  select * into o from public.pos_orders where id = p_order for update;
  if not found then raise exception '找不到這張單'; end if;
  if o.status <> 'open' then raise exception '這張單已經結帳或作廢，不能再加點'; end if;
  v_lines := public.pos_price_lines(p_items);
  select coalesce(max(batch_no), 0) + 1 into v_batch from public.pos_order_items where order_id = p_order;
  perform public.pos_insert_lines(p_order, v_batch, v_lines);
  perform public.pos_recalc(p_order);
  insert into public.pos_requests (client_uuid, order_id, kind, batch_no) values (p_client, p_order, 'add', v_batch);
  select * into o from public.pos_orders where id = p_order;
  return jsonb_build_object('id', o.id, 'ticket_no', o.ticket_no, 'total', o.total, 'batch_no', v_batch, 'dup', false);
end $$;

-- 5) 結帳前刪掉某一品項（留紀錄）
create or replace function public.pos_void_item(p_item bigint, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare i public.pos_order_items; o public.pos_orders;
begin
  if not public.is_pos_user() then raise exception '這個帳號沒有開收銀權限' using errcode = '42501'; end if;
  if coalesce(trim(p_reason),'') = '' then raise exception '請填原因'; end if;
  select * into i from public.pos_order_items where id = p_item;
  if not found then raise exception '找不到這個品項'; end if;
  select * into o from public.pos_orders where id = i.order_id for update;
  if o.status <> 'open' then raise exception '已結帳的單不能刪品項，要整筆作廢'; end if;
  if (select count(*) from public.pos_order_items where order_id = o.id and not voided and id <> p_item) = 0 then
    raise exception '這是最後一個品項，請改成整筆作廢';
  end if;
  update public.pos_order_items set voided = true, void_reason = trim(p_reason), voided_at = now() where id = p_item and not voided;
  perform public.pos_recalc(o.id);
  select * into o from public.pos_orders where id = o.id;
  return jsonb_build_object('total', o.total);
end $$;

-- 6) 結帳
create or replace function public.pos_pay_order(
  p_client uuid, p_order uuid, p_pay text, p_cash int default null, p_discount int default 0
) returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.pos_requests; o public.pos_orders;
begin
  if not public.is_pos_user() then raise exception '這個帳號沒有開收銀權限' using errcode = '42501'; end if;
  select * into r from public.pos_requests where client_uuid = p_client;
  if found then select * into o from public.pos_orders where id = r.order_id;
    return jsonb_build_object('id', o.id, 'ticket_no', o.ticket_no, 'total', o.total, 'change_due', o.change_due, 'dup', true); end if;
  if p_pay not in ('cash','linepay','ubereats','transfer') then raise exception '付款方式不正確'; end if;
  select * into o from public.pos_orders where id = p_order for update;
  if not found then raise exception '找不到這張單'; end if;
  if o.status = 'paid' then raise exception '這張單已經結過帳了'; end if;
  if o.status = 'void' then raise exception '這張單已作廢'; end if;
  update public.pos_orders set discount = coalesce(p_discount, 0) where id = p_order;
  perform public.pos_recalc(p_order);
  select * into o from public.pos_orders where id = p_order;
  if coalesce(p_discount,0) < 0 or coalesce(p_discount,0) > o.subtotal then raise exception '折扣不正確'; end if;
  if p_pay = 'cash' and (p_cash is null or p_cash < o.total) then raise exception '收現金額不足'; end if;
  update public.pos_orders
     set status = 'paid', pay_method = p_pay, paid_at = now(), paid_by = auth.uid(),
         cash_received = case when p_pay = 'cash' then p_cash end,
         change_due    = case when p_pay = 'cash' then p_cash - o.total end
   where id = p_order
  returning * into o;
  insert into public.pos_requests (client_uuid, order_id, kind) values (p_client, p_order, 'pay');
  return jsonb_build_object('id', o.id, 'ticket_no', o.ticket_no, 'total', o.total, 'change_due', o.change_due, 'dup', false);
end $$;

-- 舊的「點完馬上結帳」函式不用了
drop function if exists public.pos_create_order(uuid, jsonb, text, text, int, int, text);

revoke all on function public.pos_price_lines(jsonb) from public, anon, authenticated;
revoke all on function public.pos_insert_lines(uuid, int, jsonb) from public, anon, authenticated;
revoke all on function public.pos_recalc(uuid) from public, anon, authenticated;
revoke all on function public.pos_open_order(uuid, jsonb, text, text, text) from public, anon;
revoke all on function public.pos_add_items(uuid, uuid, jsonb) from public, anon;
revoke all on function public.pos_void_item(bigint, text) from public, anon;
revoke all on function public.pos_pay_order(uuid, uuid, text, int, int) from public, anon;
grant execute on function public.pos_open_order(uuid, jsonb, text, text, text) to authenticated;
grant execute on function public.pos_add_items(uuid, uuid, jsonb) to authenticated;
grant execute on function public.pos_void_item(bigint, text) to authenticated;
grant execute on function public.pos_pay_order(uuid, uuid, text, int, int) to authenticated;
