-- 在 Supabase SQL Editor 執行（jibucoffee 專案 ntmvivvhdapbckljevck）
-- AA／分次收款（2026-12-06）：一張單可以分幾次收（現金、轉帳、LINE Pay 掃碼都可以），收齊才算已結帳。
--   每一筆收款記在 pos_payments；收齊時訂單 pay_method＝那一種（都一樣時）或 'mixed'（混合）。
--   一般一次付清的單照舊，不會有 pos_payments。報表、大交班、收據遇到 mixed 就看 pos_payments。
-- 需先跑過 db/70、db/71。可重複執行。
create table if not exists public.pos_payments (
  id               bigserial primary key,
  order_id         uuid not null references public.pos_orders(id),
  client_uuid      uuid unique,                                   -- 防重送
  method           text not null check (method in ('cash','linepay','transfer')),
  amount           int  not null check (amount > 0),
  cash_received    int,
  change_due       int,
  linepay_order_id text,
  linepay_txn      text,
  refund_txn       text,
  refunded_at      timestamptz,
  created_at       timestamptz not null default now(),
  created_by       uuid default auth.uid()
);
create index if not exists pos_payments_order_idx on public.pos_payments (order_id);
alter table public.pos_payments enable row level security;
drop policy if exists pos_payments_read on public.pos_payments;
create policy pos_payments_read on public.pos_payments for select to authenticated using (public.is_owner() or public.is_pos_user());
revoke insert, update, delete on public.pos_payments from anon, authenticated;
grant select on public.pos_payments to authenticated;

alter table public.pos_orders drop constraint if exists pos_orders_pay_method_check;
alter table public.pos_orders add constraint pos_orders_pay_method_check check (pay_method is null or pay_method in ('cash','linepay','ubereats','transfer','mixed'));

-- 已收多少（不含已退款）
create or replace function public.pos_paid_sum(p_order uuid) returns int language sql stable security definer set search_path = public as $$
  select coalesce(sum(amount), 0)::int from public.pos_payments where order_id = p_order and refunded_at is null;
$$;

-- 防呆：已經分次收過款的單，不能再用「一次付清」結帳；金額不能刪到比已收的還少；有 LINE Pay 分次款沒退不能作廢
create or replace function public.pos_orders_aa_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_paid int;
begin
  if not exists (select 1 from public.pos_payments where order_id = new.id) then return new; end if;
  v_paid := public.pos_paid_sum(new.id);
  if new.status = 'paid' and old.status <> 'paid' and coalesce(current_setting('pos.aa_finalize', true), '') <> '1' then
    raise exception '這張已經分次收過款（已收 %），請用「分開付」繼續收', v_paid;
  end if;
  if new.status = 'open' and new.total < v_paid then
    raise exception '已經先收了 %，刪掉品項後金額會比已收的少，請先退款', v_paid;
  end if;
  if new.status = 'void' and old.status <> 'void'
     and exists (select 1 from public.pos_payments where order_id = new.id and method = 'linepay' and refunded_at is null) then
    raise exception '這張有 LINE Pay 分次款還沒退，請用「LINE Pay 退款」';
  end if;
  return new;
end $$;
drop trigger if exists pos_orders_aa_guard on public.pos_orders;
create trigger pos_orders_aa_guard before update of status, total on public.pos_orders for each row execute function public.pos_orders_aa_guard();

-- 收齊就結帳（內部用）
create or replace function public.pos_aa_finalize(p_order uuid, p_staff uuid, p_carrier text, p_buyer_ban text, p_npoban text)
returns boolean language plpgsql security definer set search_path = public as $$
declare o public.pos_orders; v_methods text[]; v_paid int;
begin
  select * into o from public.pos_orders where id = p_order;
  v_paid := public.pos_paid_sum(p_order);
  if v_paid < o.total then return false; end if;
  if public.pos_invoice_opt_error(p_carrier, p_buyer_ban, p_npoban) is not null then p_carrier := null; p_buyer_ban := null; p_npoban := null; end if;
  select array_agg(distinct method) into v_methods from public.pos_payments where order_id = p_order and refunded_at is null;
  perform set_config('pos.aa_finalize', '1', true);
  update public.pos_orders set status = 'paid', pay_method = case when cardinality(v_methods) = 1 then v_methods[1] else 'mixed' end,
         paid_at = now(), paid_by = p_staff, carrier = p_carrier, buyer_ban = p_buyer_ban, npoban = p_npoban,
         cash_received = null, change_due = null
   where id = p_order;
  perform set_config('pos.aa_finalize', '', true);
  return true;
end $$;
revoke all on function public.pos_aa_finalize(uuid, uuid, text, text, text) from public, anon, authenticated;

-- 收一筆（現金／轉帳）；p_amount 是這個人要付的錢；現金填收了多少
create or replace function public.pos_add_payment(p_client uuid, p_order uuid, p_method text, p_amount int, p_cash int default null,
  p_carrier text default null, p_buyer_ban text default null, p_npoban text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o public.pos_orders; v_left int; v_done boolean; v_err text;
begin
  if not public.is_pos_user() then raise exception '這個帳號沒有開收銀權限' using errcode = '42501'; end if;
  if exists (select 1 from public.pos_payments where client_uuid = p_client) then
    select * into o from public.pos_orders where id = p_order;
    return jsonb_build_object('id', o.id, 'ticket_no', o.ticket_no, 'total', o.total, 'paid', public.pos_paid_sum(p_order), 'done', o.status = 'paid', 'dup', true);
  end if;
  if p_method not in ('cash','transfer') then raise exception '付款方式不正確'; end if;
  v_err := public.pos_invoice_opt_error(p_carrier, p_buyer_ban, p_npoban); if v_err is not null then raise exception '%', v_err; end if;
  select * into o from public.pos_orders where id = p_order for update;
  if not found then raise exception '找不到這張單'; end if;
  if o.status <> 'open' then raise exception '這張單不是未結帳狀態'; end if;
  if not exists (select 1 from public.pos_payments where order_id = p_order) then perform public.pos_recalc(p_order); select * into o from public.pos_orders where id = p_order; end if;
  if not exists (select 1 from public.pos_order_items where order_id = p_order and not voided) then raise exception '這張單沒有品項'; end if;
  v_left := o.total - public.pos_paid_sum(p_order);
  if p_amount is null or p_amount < 1 or p_amount > v_left then raise exception '金額不對（還要收 %）', v_left; end if;
  if p_method = 'cash' and (p_cash is null or p_cash < p_amount) then raise exception '收現金額不足'; end if;
  insert into public.pos_payments (order_id, client_uuid, method, amount, cash_received, change_due)
  values (p_order, p_client, p_method, p_amount, case when p_method = 'cash' then p_cash end, case when p_method = 'cash' then p_cash - p_amount end);
  v_done := public.pos_aa_finalize(p_order, auth.uid(), p_carrier, p_buyer_ban, p_npoban);
  return jsonb_build_object('id', o.id, 'ticket_no', o.ticket_no, 'total', o.total, 'paid', public.pos_paid_sum(p_order), 'done', v_done,
    'change_due', case when p_method = 'cash' then p_cash - p_amount end, 'dup', false);
end $$;
revoke all on function public.pos_add_payment(uuid, uuid, text, int, int, text, text, text) from public, anon;
grant execute on function public.pos_add_payment(uuid, uuid, text, int, int, text, text, text) to authenticated;

-- LINE Pay 分次：掃碼前檢查（只給 edge function）
create or replace function public.pos_linepay_prepare_part(p_order uuid, p_amount int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o public.pos_orders; v_left int;
begin
  select * into o from public.pos_orders where id = p_order for update;
  if not found then raise exception '找不到這張單'; end if;
  if o.status <> 'open' then raise exception '這張單不是未結帳狀態'; end if;
  if not exists (select 1 from public.pos_payments where order_id = p_order) then perform public.pos_recalc(p_order); select * into o from public.pos_orders where id = p_order; end if;
  v_left := o.total - public.pos_paid_sum(p_order);
  if p_amount is null or p_amount < 1 or p_amount > v_left then raise exception '金額不對（還要收 %）', v_left; end if;
  return jsonb_build_object('ticket_no', o.ticket_no, 'left', v_left);
end $$;

-- LINE Pay 分次：扣款成功後記一筆（只給 edge function）
create or replace function public.pos_linepay_settle_part(p_client uuid, p_order uuid, p_staff uuid, p_txn text, p_amount int, p_lp_order text,
  p_carrier text default null, p_buyer_ban text default null, p_npoban text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o public.pos_orders; v_done boolean;
begin
  select * into o from public.pos_orders where id = p_order for update;
  if exists (select 1 from public.pos_payments where client_uuid = p_client) then
    return jsonb_build_object('id', o.id, 'ticket_no', o.ticket_no, 'total', o.total, 'paid', public.pos_paid_sum(p_order), 'done', o.status = 'paid', 'dup', true);
  end if;
  insert into public.pos_payments (order_id, client_uuid, method, amount, linepay_order_id, linepay_txn, created_by)
  values (p_order, p_client, 'linepay', p_amount, p_lp_order, p_txn, p_staff);
  v_done := case when o.status = 'open' then public.pos_aa_finalize(p_order, p_staff, p_carrier, p_buyer_ban, p_npoban) else false end;
  return jsonb_build_object('id', o.id, 'ticket_no', o.ticket_no, 'total', o.total, 'paid', public.pos_paid_sum(p_order), 'done', v_done, 'dup', false);
end $$;

-- LINE Pay 分次款退款完成（只給 edge function）
create or replace function public.pos_payment_refunded(p_payment bigint, p_refund_txn text)
returns void language sql security definer set search_path = public as $$
  update public.pos_payments set refund_txn = p_refund_txn, refunded_at = now() where id = p_payment and refunded_at is null;
$$;
revoke all on function public.pos_linepay_prepare_part(uuid, int) from public, anon, authenticated;
revoke all on function public.pos_linepay_settle_part(uuid, uuid, uuid, text, int, text, text, text, text) from public, anon, authenticated;
revoke all on function public.pos_payment_refunded(bigint, text) from public, anon, authenticated;
grant execute on function public.pos_linepay_prepare_part(uuid, int) to service_role;
grant execute on function public.pos_linepay_settle_part(uuid, uuid, uuid, text, int, text, text, text, text) to service_role;
grant execute on function public.pos_payment_refunded(bigint, text) to service_role;
