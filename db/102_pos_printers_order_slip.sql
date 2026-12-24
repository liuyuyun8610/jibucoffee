-- 在 Supabase SQL Editor 執行（jibucoffee 專案 ntmvivvhdapbckljevck）
-- 點餐明細（2026-12-25）：送單、加點後自動印一張「點餐明細（未結帳）」給客人（品項、金額、小計）。
-- 每台出單機多一個開關 order_slip；預設關。可重複執行。
alter table public.pos_printers add column if not exists order_slip boolean not null default false;
select count(*) as printers_n, count(*) filter (where order_slip) as order_slip_on from public.pos_printers;
