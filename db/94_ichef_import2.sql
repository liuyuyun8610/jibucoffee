-- 在 Supabase SQL Editor 執行（jibucoffee 專案 ntmvivvhdapbckljevck）
-- iCHEF 資料匯入第二批（2026-12-06，從 iCHEF 後台唯讀讀取）：
--   ichef_closes：小結／關帳（每一次的時間、誰做的、金額、短溢）
--   ichef_orders：結帳紀錄（每張單的時間、金額、內用外帶、人數、付款方式、收多少找多少、是否作廢）
--   ichef_item_daily：每天每個商品賣幾份、多少錢
--   ichef_daily 加每天短溢、作廢金額
-- 只有老闆讀得到；資料由匯入程式寫入。可重複執行。
create table if not exists public.ichef_closes (
  uuid        text primary key,
  kind        text not null,              -- daily＝關帳、close＝小結
  at          timestamptz not null,
  manager     text,
  total       int,
  short       numeric,                    -- 短溢（+ 多、- 少）
  cancelled_count int,
  drawer      text,
  daily_uuid  text,                       -- 小結屬於哪一次關帳
  imported_at timestamptz not null default now()
);
create table if not exists public.ichef_orders (
  invoice_number text primary key,
  uuid        text,
  at          timestamptz not null,
  total       int,
  discount    int,
  service     text,                       -- 內用／外帶
  source      text,
  people      int,
  payments    jsonb,                      -- [{t 類型, n 名稱, a 金額, paid 客付, chg 找零}]
  cancelled   boolean not null default false,
  cancelled_at timestamptz,
  imported_at timestamptz not null default now()
);
create index if not exists ichef_orders_at_idx on public.ichef_orders (at);
create table if not exists public.ichef_item_daily (
  day      date not null,
  item     text not null,
  category text,
  qty      int,
  amount   int,
  primary key (day, item)
);
alter table public.ichef_daily add column if not exists short_amount numeric;
alter table public.ichef_daily add column if not exists cancelled_amount int;
do $$ declare t text; begin
  foreach t in array array['ichef_closes','ichef_orders','ichef_item_daily'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_owner', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.is_owner())', t || '_owner', t);
    execute format('revoke insert, update, delete on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;
