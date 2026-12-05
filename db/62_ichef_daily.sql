-- 在 Supabase SQL Editor 執行（jibucoffee 專案 ntmvivvhdapbckljevck）
-- iCHEF 歷史每日業績（2026-12-05 從 iCHEF「業績概況」匯出匯入）：自建收銀上線前的營收，
-- 給年度營運總覽接續用。資料不放 repo（公開），由 liuyuyun8610 另外匯入。只有老闆讀得到。
create table if not exists public.ichef_daily (
  day        date primary key,
  revenue    int  not null default 0,      -- 營業額
  discount   int  not null default 0,      -- 折扣金額
  guests     int  not null default 0,      -- 來客數
  avg_ticket numeric not null default 0,   -- 客單價
  turnover   numeric not null default 0,   -- 翻桌率
  imported_at timestamptz not null default now()
);
alter table public.ichef_daily enable row level security;
drop policy if exists ichef_daily_owner on public.ichef_daily;
create policy ichef_daily_owner on public.ichef_daily for select to authenticated using (public.is_owner());
revoke insert, update, delete on public.ichef_daily from anon, authenticated;
