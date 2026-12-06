-- 在 Supabase SQL Editor 執行（jibucoffee 專案 ntmvivvhdapbckljevck）
-- 拆單／併單（2026-12-06）
--   拆單：同桌客人要分開結帳 → 勾要拆出去的品項（可拆部分數量），變成同桌的新單、新取餐號，各自結帳。
--   併單：兩張未結帳的單合成一張（例：朋友後來才到、換桌合併）→ 品項搬過去，被併的那張標「已併入」。
--   都只限未結帳的單。被併的單不算作廢（merged_into 有值），報表另外排除。
-- 需先跑過 db/59、db/60。可重複執行。
alter table public.pos_orders add column if not exists merged_into uuid references public.pos_orders(id);

-- 拆單：p_items = [{id: 品項 id, qty: 要拆走幾份}]
create or replace function public.pos_split_order(p_client uuid, p_order uuid, p_items jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.pos_requests; o public.pos_orders; n public.pos_orders; it jsonb; i public.pos_order_items;
        v_qty int; v_id uuid; v_date date := (now() at time zone 'Asia/Taipei')::date; v_no int; v_moved int := 0;
begin
  if not public.is_pos_user() then raise exception '這個帳號沒有開收銀權限' using errcode = '42501'; end if;
  select * into r from public.pos_requests where client_uuid = p_client;
  if found then select * into n from public.pos_orders where id = r.order_id;
    return jsonb_build_object('id', n.id, 'ticket_no', n.ticket_no, 'total', n.total, 'dup', true); end if;
  select * into o from public.pos_orders where id = p_order for update;
  if not found then raise exception '找不到這張單'; end if;
  if o.status <> 'open' then raise exception '只有未結帳的單可以拆'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception '請選要拆出去的品項'; end if;

  perform pg_advisory_xact_lock(hashtext('pos_ticket_' || v_date));
  select coalesce(max(ticket_no), 0) + 1 into v_no from public.pos_orders where business_date = v_date;
  insert into public.pos_orders (client_uuid, business_date, ticket_no, dine, table_id, table_label, subtotal, discount, total, status, note, created_by)
  values (p_client, v_date, v_no, o.dine, o.table_id, o.table_label, 0, 0, 0, 'open', '從 ' || o.ticket_no || ' 號拆出', auth.uid())
  returning id into v_id;

  for it in select * from jsonb_array_elements(p_items) loop
    select * into i from public.pos_order_items where id = (it->>'id')::bigint and order_id = p_order and not voided for update;
    if not found then raise exception '品項不在這張單上'; end if;
    v_qty := coalesce((it->>'qty')::int, i.qty);
    if v_qty < 1 or v_qty > i.qty then raise exception '「%」拆的數量不對', i.name; end if;
    if v_qty = i.qty then
      update public.pos_order_items set order_id = v_id where id = i.id;
    else
      update public.pos_order_items set qty = qty - v_qty, line_total = (unit_price + mods_price) * (qty - v_qty) where id = i.id;
      insert into public.pos_order_items (order_id, batch_no, product_id, category_key, name, unit_price, mods, mods_price, qty, note, line_total, created_at, created_by)
      values (v_id, i.batch_no, i.product_id, i.category_key, i.name, i.unit_price, i.mods, i.mods_price, v_qty, i.note, (i.unit_price + i.mods_price) * v_qty, i.created_at, i.created_by);
    end if;
    v_moved := v_moved + v_qty;
  end loop;
  if not exists (select 1 from public.pos_order_items where order_id = p_order and not voided) then
    raise exception '不能全部拆走：至少留一項在原本的單';
  end if;
  perform public.pos_recalc(p_order);
  perform public.pos_recalc(v_id);
  insert into public.pos_requests (client_uuid, order_id, kind) values (p_client, v_id, 'split');
  select * into n from public.pos_orders where id = v_id;
  return jsonb_build_object('id', n.id, 'ticket_no', n.ticket_no, 'total', n.total, 'table_label', n.table_label, 'dine', n.dine, 'dup', false);
end $$;
revoke all on function public.pos_split_order(uuid, uuid, jsonb) from public, anon;
grant execute on function public.pos_split_order(uuid, uuid, jsonb) to authenticated;

-- 併單：把 p_source 的品項搬進 p_target（加點批次往後排），p_source 標已併入
create or replace function public.pos_merge_orders(p_target uuid, p_source uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t public.pos_orders; s public.pos_orders; v_base int;
begin
  if not public.is_pos_user() then raise exception '這個帳號沒有開收銀權限' using errcode = '42501'; end if;
  if p_target = p_source then raise exception '不能跟自己併'; end if;
  -- 依 id 順序上鎖，避免兩台同時併單互卡
  perform 1 from public.pos_orders where id in (p_target, p_source) order by id for update;
  select * into t from public.pos_orders where id = p_target;
  select * into s from public.pos_orders where id = p_source;
  if t.id is null or s.id is null then raise exception '找不到單'; end if;
  if t.status <> 'open' or s.status <> 'open' then raise exception '只有未結帳的單可以併'; end if;
  select coalesce(max(batch_no), 0) into v_base from public.pos_order_items where order_id = p_target;
  update public.pos_order_items set order_id = p_target, batch_no = v_base + batch_no where order_id = p_source;
  update public.pos_orders set customer_id = coalesce(customer_id, s.customer_id) where id = p_target;
  update public.pos_orders set status = 'void', void_reason = '併入 ' || t.ticket_no || ' 號', voided_by = auth.uid(), voided_at = now(),
         merged_into = p_target, subtotal = 0, total = 0 where id = p_source;
  perform public.pos_recalc(p_target);
  select * into t from public.pos_orders where id = p_target;
  return jsonb_build_object('id', t.id, 'ticket_no', t.ticket_no, 'total', t.total, 'from', s.ticket_no);
end $$;
revoke all on function public.pos_merge_orders(uuid, uuid) from public, anon;
grant execute on function public.pos_merge_orders(uuid, uuid) to authenticated;
