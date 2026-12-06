-- 在 Supabase SQL Editor 執行（jibucoffee 專案 ntmvivvhdapbckljevck）
-- LINE Pay 退款（2026-12-06）：老闆在收銀 App 對 LINE Pay 收款的單按「退款」
--   → edge function linepay-pay（action=refund）呼叫 LINE Pay 全額退款 → 成功才把單作廢。
--   用 LINE Pay 收的單不能直接「作廢」（不然錢沒退、帳卻不見），一定要走退款。
-- 需先跑過 db/66。可重複執行。
alter table public.pos_orders add column if not exists linepay_refund_txn text;   -- LINE Pay 退款交易號
alter table public.pos_orders add column if not exists linepay_refunded_at timestamptz;

-- 退款成功後作廢（只給 edge function 用）
create or replace function public.pos_linepay_refunded(p_order uuid, p_staff uuid, p_refund_txn text, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o public.pos_orders;
begin
  select * into o from public.pos_orders where id = p_order for update;
  if not found then raise exception '找不到這張單'; end if;
  update public.pos_orders
     set status = 'void', void_reason = 'LINE Pay 已退款：' || coalesce(nullif(trim(p_reason), ''), '未填原因'),
         voided_by = p_staff, voided_at = now(), linepay_refund_txn = p_refund_txn, linepay_refunded_at = now()
   where id = p_order returning * into o;
  return jsonb_build_object('id', o.id, 'ticket_no', o.ticket_no, 'total', o.total);
end $$;
revoke all on function public.pos_linepay_refunded(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.pos_linepay_refunded(uuid, uuid, text, text) to service_role;

-- 作廢：LINE Pay 掃碼收的單要先退款
create or replace function public.pos_void_order(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare o public.pos_orders;
begin
  if not public.is_pos_user() or not public.is_daily_closer() then raise exception '只有開了收銀權限、且可做大交班的人可以作廢' using errcode = '42501'; end if;
  if coalesce(trim(p_reason),'') = '' then raise exception '請填作廢原因'; end if;
  select * into o from public.pos_orders where id = p_id for update;
  if not found then raise exception '找不到這筆訂單'; end if;
  if o.status = 'void' then return; end if;
  if o.status = 'paid' and o.linepay_txn is not null and o.linepay_refund_txn is null then
    raise exception '這張是 LINE Pay 掃碼收的，請用「LINE Pay 退款」，錢才會退回客人';
  end if;
  if not public.is_owner() and o.business_date <> (now() at time zone 'Asia/Taipei')::date then
    raise exception '只能作廢今天的訂單，之前的請老闆處理';
  end if;
  update public.pos_orders set status = 'void', void_reason = trim(p_reason), voided_by = auth.uid(), voided_at = now() where id = p_id;
end $$;
