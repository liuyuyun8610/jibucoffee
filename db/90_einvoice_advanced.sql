-- 在 Supabase SQL Editor 執行（jibucoffee 專案 ntmvivvhdapbckljevck）
-- 進階設定照 iCHEF 三層：啟用進階設定 → 電子發票模組開關（結帳時可手動開關）→ 預設狀態（預設開立）。需先跑過 db/89。可重複執行。
alter table public.einvoice_settings add column if not exists advanced boolean not null default false;  -- 啟用進階設定（iCHEF 同名），關掉時下面兩個不作用
