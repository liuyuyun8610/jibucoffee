-- 在 Supabase SQL Editor 執行（jibucoffee 專案 ntmvivvhdapbckljevck）
-- 電子發票前置（2026-12-06）：結帳時記下發票方式——紙本／手機載具／統編／捐贈。
--   之後接上加值中心（光貿或綠界）就依這些欄位開票。三者互斥：有統編不能捐贈、捐贈不存載具。
-- 需先跑過 db/66、db/69。可重複執行。
alter table public.pos_orders add column if not exists buyer_ban text;   -- 買方統編 8 碼
alter table public.pos_orders add column if not exists npoban text;      -- 捐贈愛心碼 3–7 碼
alter table public.pos_orders drop constraint if exists pos_orders_buyer_ban_check;
alter table public.pos_orders add constraint pos_orders_buyer_ban_check check (buyer_ban is null or buyer_ban ~ '^[0-9]{8}$');
alter table public.pos_orders drop constraint if exists pos_orders_npoban_check;
alter table public.pos_orders add constraint pos_orders_npoban_check check (npoban is null or npoban ~ '^[0-9]{3,7}$');
alter table public.pos_orders drop constraint if exists pos_orders_invoice_one_check;
alter table public.pos_orders add constraint pos_orders_invoice_one_check
  check ((carrier is not null)::int + (buyer_ban is not null)::int + (npoban is not null)::int <= 1);

-- 共用檢查：回傳錯誤訊息，沒問題回 null
create or replace function public.pos_invoice_opt_error(p_carrier text, p_ban text, p_npoban text)
returns text language sql immutable as $$
  select case
    when (p_carrier is not null)::int + (p_ban is not null)::int + (p_npoban is not null)::int > 1 then '載具、統編、捐贈只能選一種'
    when p_carrier is not null and p_carrier !~ '^/[0-9A-Z.+-]{7}$' then '載具格式不對（/ 開頭共 8 碼）'
    when p_ban is not null and p_ban !~ '^[0-9]{8}$' then '統編要 8 碼數字'
    when p_npoban is not null and p_npoban !~ '^[0-9]{3,7}$' then '愛心碼要 3–7 碼數字'
  end
$$;

-- 結帳：多統編、愛心碼
drop function if exists public.pos_pay_order(uuid, uuid, text, int, int, text);
create or replace function public.pos_pay_order(
  p_client uuid, p_order uuid, p_pay text, p_cash int default null, p_discount int default 0,
  p_carrier text default null, p_buyer_ban text default null, p_npoban text default null
) returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.pos_requests; o public.pos_orders; v_err text;
begin
  if not public.is_pos_user() then raise exception '這個帳號沒有開收銀權限' using errcode = '42501'; end if;
  select * into r from public.pos_requests where client_uuid = p_client;
  if found then select * into o from public.pos_orders where id = r.order_id;
    return jsonb_build_object('id', o.id, 'ticket_no', o.ticket_no, 'total', o.total, 'change_due', o.change_due, 'dup', true); end if;
  if p_pay not in ('cash','linepay','ubereats','transfer') then raise exception '付款方式不正確'; end if;
  v_err := public.pos_invoice_opt_error(p_carrier, p_buyer_ban, p_npoban); if v_err is not null then raise exception '%', v_err; end if;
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
         carrier = p_carrier, buyer_ban = p_buyer_ban, npoban = p_npoban,
         cash_received = case when p_pay = 'cash' then p_cash end,
         change_due    = case when p_pay = 'cash' then p_cash - o.total end
   where id = p_order
  returning * into o;
  insert into public.pos_requests (client_uuid, order_id, kind) values (p_client, p_order, 'pay');
  return jsonb_build_object('id', o.id, 'ticket_no', o.ticket_no, 'total', o.total, 'change_due', o.change_due, 'dup', false);
end $$;
revoke all on function public.pos_pay_order(uuid, uuid, text, int, int, text, text, text) from public, anon;
grant execute on function public.pos_pay_order(uuid, uuid, text, int, int, text, text, text) to authenticated;

-- LINE Pay 扣款成功後記帳：多統編、愛心碼（錢已收，格式不對就不存，不擋結帳）
drop function if exists public.pos_linepay_settle(uuid, uuid, uuid, text, int, text);
create or replace function public.pos_linepay_settle(p_client uuid, p_order uuid, p_staff uuid, p_txn text, p_amount int,
  p_carrier text default null, p_buyer_ban text default null, p_npoban text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.pos_requests; o public.pos_orders;
begin
  select * into r from public.pos_requests where client_uuid = p_client;
  if found then select * into o from public.pos_orders where id = r.order_id;
    return jsonb_build_object('id', o.id, 'ticket_no', o.ticket_no, 'total', o.total, 'dup', true); end if;
  if public.pos_invoice_opt_error(p_carrier, p_buyer_ban, p_npoban) is not null then p_carrier := null; p_buyer_ban := null; p_npoban := null; end if;
  select * into o from public.pos_orders where id = p_order for update;
  if not found then raise exception '找不到這張單'; end if;
  if o.status <> 'open' then raise exception '這張單不是未結帳狀態'; end if;
  if o.total <> p_amount then raise exception '金額不一致（單上 %，LINE Pay %）', o.total, p_amount; end if;
  update public.pos_orders
     set status = 'paid', pay_method = 'linepay', paid_at = now(), paid_by = p_staff, linepay_txn = p_txn,
         carrier = p_carrier, buyer_ban = p_buyer_ban, npoban = p_npoban, cash_received = null, change_due = null
   where id = p_order returning * into o;
  insert into public.pos_requests (client_uuid, order_id, kind) values (p_client, p_order, 'pay');
  return jsonb_build_object('id', o.id, 'ticket_no', o.ticket_no, 'total', o.total, 'dup', false);
end $$;
revoke all on function public.pos_linepay_settle(uuid, uuid, uuid, text, int, text, text, text) from public, anon, authenticated;
grant execute on function public.pos_linepay_settle(uuid, uuid, uuid, text, int, text, text, text) to service_role;
