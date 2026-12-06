-- 在 Supabase SQL Editor 執行（jibucoffee 專案 ntmvivvhdapbckljevck）
-- 電子發票（光貿 Amego，2026-12-06）：結帳後由 edge function einvoice 開立，存在 pos_invoices；作廢／退款時一併作廢。
--   沒設定 AMEGO_TAX_ID／AMEGO_APP_KEY 時用光貿公開測試公司（12345678）開，is_test=true，不是真的發票。
--   只有 service role（edge function）能寫；收銀帳號與老闆可讀。需先跑過 db/70。可重複執行。
create table if not exists public.pos_invoices (
  order_id       uuid primary key references public.pos_orders(id),
  invoice_number text,                  -- AB12345678
  invoice_time   timestamptz,
  random_number  text,
  barcode        text,
  qrcode_left    text,
  qrcode_right   text,
  seller_ban     text,
  buyer_ban      text,
  carrier        text,
  npoban         text,
  amount         int,
  status         text not null default 'issued' check (status in ('issued','void','error')),
  is_test        boolean not null default false,
  error          text,                  -- 開立失敗的原因（status=error）
  printed_count  int not null default 0,
  void_reason    text,
  void_at        timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index if not exists pos_invoices_number_idx on public.pos_invoices (invoice_number);
alter table public.pos_invoices enable row level security;
drop policy if exists pos_invoices_read on public.pos_invoices;
create policy pos_invoices_read on public.pos_invoices for select to authenticated using (public.is_owner() or public.is_pos_user());
revoke insert, update, delete on public.pos_invoices from anon, authenticated;
grant select on public.pos_invoices to authenticated;

-- 證明聯印了幾次（第二次起要印「補印」）
create or replace function public.pos_invoice_printed(p_order uuid)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.is_pos_user() then raise exception '這個帳號沒有開收銀權限' using errcode = '42501'; end if;
  update public.pos_invoices set printed_count = printed_count + 1, updated_at = now() where order_id = p_order returning printed_count into n;
  return n;
end $$;
revoke all on function public.pos_invoice_printed(uuid) from public, anon;
grant execute on function public.pos_invoice_printed(uuid) to authenticated;
