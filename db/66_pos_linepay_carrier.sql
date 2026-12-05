-- 在 Supabase SQL Editor 執行（jibucoffee 專案 ntmvivvhdapbckljevck）
-- LINE Pay 掃碼收款＋電子發票載具（2026-12-06）
--   載具：結帳時掃客人手機條碼（/ 開頭共 8 碼），先存在訂單上，日後開電子發票用。
--   LINE Pay：收銀 App 掃客人的付款碼 → edge function linepay-pay 呼叫 LINE Pay Offline API v4
--            → 成功才用 pos_linepay_settle 記成已結帳（只有 service role 能呼叫，前端不能假造）。
--   原本「LINE Pay（只記錄）」的手動方式保留，給 LINE Pay 還沒設定好或用店內原本機器收款時用。
-- 需先跑過 db/59。可重複執行。

alter table public.pos_orders add column if not exists carrier text;            -- 手機條碼載具，例 /ABC+123
alter table public.pos_orders drop constraint if exists pos_orders_carrier_check;
alter table public.pos_orders add constraint pos_orders_carrier_check check (carrier is null or carrier ~ '^/[0-9A-Z.+-]{7}$');
alter table public.pos_orders add column if not exists linepay_order_id text;   -- 送給 LINE Pay 的 orderId（查詢／退款用）
alter table public.pos_orders add column if not exists linepay_txn text;        -- LINE Pay transactionId（19 位數，存文字）

-- 結帳：多一個載具參數（其餘同 db/59）
drop function if exists public.pos_pay_order(uuid, uuid, text, int, int);
create or replace function public.pos_pay_order(
  p_client uuid, p_order uuid, p_pay text, p_cash int default null, p_discount int default 0, p_carrier text default null
) returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.pos_requests; o public.pos_orders;
begin
  if not public.is_pos_user() then raise exception '這個帳號沒有開收銀權限' using errcode = '42501'; end if;
  select * into r from public.pos_requests where client_uuid = p_client;
  if found then select * into o from public.pos_orders where id = r.order_id;
    return jsonb_build_object('id', o.id, 'ticket_no', o.ticket_no, 'total', o.total, 'change_due', o.change_due, 'dup', true); end if;
  if p_pay not in ('cash','linepay','ubereats','transfer') then raise exception '付款方式不正確'; end if;
  if p_carrier is not null and p_carrier !~ '^/[0-9A-Z.+-]{7}$' then raise exception '載具格式不對（/ 開頭共 8 碼）'; end if;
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
     set status = 'paid', pay_method = p_pay, paid_at = now(), paid_by = auth.uid(), carrier = p_carrier,
         cash_received = case when p_pay = 'cash' then p_cash end,
         change_due    = case when p_pay = 'cash' then p_cash - o.total end
   where id = p_order
  returning * into o;
  insert into public.pos_requests (client_uuid, order_id, kind) values (p_client, p_order, 'pay');
  return jsonb_build_object('id', o.id, 'ticket_no', o.ticket_no, 'total', o.total, 'change_due', o.change_due, 'dup', false);
end $$;
revoke all on function public.pos_pay_order(uuid, uuid, text, int, int, text) from public, anon;
grant execute on function public.pos_pay_order(uuid, uuid, text, int, int, text) to authenticated;

-- LINE Pay 掃碼前：重算金額、記下這次送給 LINE Pay 的 orderId，回傳應收金額（只給 edge function 用）
create or replace function public.pos_linepay_prepare(p_order uuid, p_lp_order text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o public.pos_orders;
begin
  select * into o from public.pos_orders where id = p_order for update;
  if not found then raise exception '找不到這張單'; end if;
  if o.status <> 'open' then raise exception '這張單不是未結帳狀態'; end if;
  perform public.pos_recalc(p_order);
  update public.pos_orders set linepay_order_id = p_lp_order where id = p_order returning * into o;
  if o.total <= 0 then raise exception '金額是 0，不用收款'; end if;
  return jsonb_build_object('total', o.total, 'ticket_no', o.ticket_no);
end $$;

-- LINE Pay 扣款成功後記成已結帳（只給 edge function 用；p_staff＝按結帳的人）
create or replace function public.pos_linepay_settle(p_client uuid, p_order uuid, p_staff uuid, p_txn text, p_amount int, p_carrier text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.pos_requests; o public.pos_orders;
begin
  select * into r from public.pos_requests where client_uuid = p_client;
  if found then select * into o from public.pos_orders where id = r.order_id;
    return jsonb_build_object('id', o.id, 'ticket_no', o.ticket_no, 'total', o.total, 'dup', true); end if;
  if p_carrier is not null and p_carrier !~ '^/[0-9A-Z.+-]{7}$' then p_carrier := null; end if;   -- 錢已經收了，載具格式錯就不存，不擋結帳
  select * into o from public.pos_orders where id = p_order for update;
  if not found then raise exception '找不到這張單'; end if;
  if o.status <> 'open' then raise exception '這張單不是未結帳狀態'; end if;
  if o.total <> p_amount then raise exception '金額不一致（單上 %，LINE Pay %）', o.total, p_amount; end if;
  update public.pos_orders
     set status = 'paid', pay_method = 'linepay', paid_at = now(), paid_by = p_staff, carrier = p_carrier, linepay_txn = p_txn,
         cash_received = null, change_due = null
   where id = p_order returning * into o;
  insert into public.pos_requests (client_uuid, order_id, kind) values (p_client, p_order, 'pay');
  return jsonb_build_object('id', o.id, 'ticket_no', o.ticket_no, 'total', o.total, 'dup', false);
end $$;
revoke all on function public.pos_linepay_prepare(uuid, text) from public, anon, authenticated;
revoke all on function public.pos_linepay_settle(uuid, uuid, uuid, text, int, text) from public, anon, authenticated;
grant execute on function public.pos_linepay_prepare(uuid, text) to service_role;
grant execute on function public.pos_linepay_settle(uuid, uuid, uuid, text, int, text) to service_role;
