-- 在 Supabase SQL Editor 執行（jibucoffee 專案 ntmvivvhdapbckljevck）
-- 最後一個品項也能刪（2026-12-06）：點錯時刪掉再加點正確的，取餐號、桌位都不用重來。
--   刪光的單留在未結帳（$0），可以加點，或整筆作廢；沒有品項的單不能結帳。
-- 需先跑過 db/59、db/70。可重複執行。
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
  update public.pos_order_items set voided = true, void_reason = trim(p_reason), voided_at = now() where id = p_item and not voided;
  perform public.pos_recalc(o.id);
  select * into o from public.pos_orders where id = o.id;
  return jsonb_build_object('total', o.total,
    'left', (select count(*) from public.pos_order_items where order_id = o.id and not voided));
end $$;

-- 結帳：沒有品項的單不能結（其餘同 db/70）
create or replace function public.pos_pay_guard_items() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'paid' and old.status <> 'paid'
     and not exists (select 1 from public.pos_order_items where order_id = new.id and not voided) then
    raise exception '這張單沒有品項，請先加點或整筆作廢';
  end if;
  return new;
end $$;
drop trigger if exists pos_pay_guard_items on public.pos_orders;
create trigger pos_pay_guard_items before update of status on public.pos_orders
  for each row execute function public.pos_pay_guard_items();
