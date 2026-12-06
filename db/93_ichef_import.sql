-- 在 Supabase SQL Editor 執行（jibucoffee 專案 ntmvivvhdapbckljevck）
-- iCHEF 資料匯入（2026-12-06，使用者同意；從 iCHEF 後台唯讀讀取）：
--   ichef_invoices：iCHEF 開過的每一張電子發票（號碼、時間、金額、統編、載具、是否作廢）
--   ichef_daily 加每天各付款方式的金額（現金、LINE Pay、其他）
--   iCHEF 每期的字軌寫進 einvoice_track_others（字軌對照頁自動有資料）
-- 只有老闆讀得到；資料由匯入程式用 service role 寫入。可重複執行。
create table if not exists public.ichef_invoices (
  invoice_number text primary key,
  issued_at      timestamptz not null,
  amount         int not null,
  sales          int,
  tax            int,
  free_tax       int,
  buyer_ban      text,        -- 00000000＝沒打統編
  carrier        text,        -- 手機條碼等（'--'＝沒有）
  cancelled      boolean not null default false,
  cancelled_at   timestamptz,
  imported_at    timestamptz not null default now()
);
create index if not exists ichef_invoices_time_idx on public.ichef_invoices (issued_at);
alter table public.ichef_invoices enable row level security;
drop policy if exists ichef_invoices_owner on public.ichef_invoices;
create policy ichef_invoices_owner on public.ichef_invoices for select to authenticated using (public.is_owner());
revoke insert, update, delete on public.ichef_invoices from anon, authenticated;
grant select on public.ichef_invoices to authenticated;

alter table public.ichef_daily add column if not exists pay_cash int;
alter table public.ichef_daily add column if not exists pay_linepay int;
alter table public.ichef_daily add column if not exists pay_other int;
