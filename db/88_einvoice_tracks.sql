-- 在 Supabase SQL Editor 執行（jibucoffee 專案 ntmvivvhdapbckljevck）
-- 字軌對照（2026-12-06）：過渡期 iCHEF（資通）和收銀（光貿）同時開發票，號碼範圍不能重疊。
--   老闆在後台「電子發票」頁填 iCHEF 那段字軌；頁面自動從光貿抓光貿那段，比對有沒有重疊。
--   每張光貿開出的發票也會檢查：號碼落在 iCHEF 範圍內就標警告（pos_invoices.warn）。需先跑過 db/86。可重複執行。
create table if not exists public.einvoice_track_others (
  id         bigserial primary key,
  year       int  not null,                          -- 西元年
  period     int  not null check (period between 0 and 5),   -- 0:1-2月 … 5:11-12月
  code       text not null check (code ~ '^[A-Z]{2}$'),
  start_no   text not null check (start_no ~ '^[0-9]{8}$'),
  end_no     text not null check (end_no ~ '^[0-9]{8}$'),
  who        text not null default 'iCHEF（資通）',
  note       text,
  created_at timestamptz not null default now(),
  check (end_no >= start_no)
);
alter table public.einvoice_track_others enable row level security;
drop policy if exists einvoice_track_others_owner on public.einvoice_track_others;
create policy einvoice_track_others_owner on public.einvoice_track_others for all to authenticated
  using (public.is_owner()) with check (public.is_owner());
grant select, insert, update, delete on public.einvoice_track_others to authenticated;
grant usage on sequence public.einvoice_track_others_id_seq to authenticated;

alter table public.pos_invoices add column if not exists warn text;   -- 號碼落在別的系統的字軌範圍等警告
