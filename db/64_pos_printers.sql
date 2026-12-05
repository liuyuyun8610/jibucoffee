-- 在 Supabase SQL Editor 執行（jibucoffee 專案 ntmvivvhdapbckljevck）
-- 出單機設定（2026-12-05）：收銀送單／加點時印吧台製作單、結帳印明細。
-- 印法：網頁直接 POST Epson ePOS-Print XML 到 https://<印表機 IP>/cgi-bin/epos/service.cgi（TM-m30III 內建，免裝軟體）。
-- 每台可設定：印製作單／印結帳明細、只印某些分類（null＝全部）。設定存資料庫，所有 iPad 共用。
-- 需先跑過 db/58。可重複執行。
create table if not exists public.pos_printers (
  id          serial primary key,
  name        text not null,                 -- 例：吧台、收銀台
  host        text not null,                 -- IP 或主機名，例 192.168.1.50
  ticket      boolean not null default true, -- 印製作單
  receipt     boolean not null default false,-- 印結帳明細
  categories  text[],                        -- 只印這些分類的品項（pos_categories.key）；null＝全部
  is_active   boolean not null default true,
  sort_order  int not null default 0,
  created_at  timestamptz not null default now()
);
alter table public.pos_printers enable row level security;
drop policy if exists pos_printers_all on public.pos_printers;
create policy pos_printers_all on public.pos_printers for all to authenticated using (public.is_owner() or public.is_pos_user()) with check (public.is_owner() or public.is_pos_user());
grant select, insert, update, delete on public.pos_printers to authenticated;
grant usage on sequence public.pos_printers_id_seq to authenticated;
