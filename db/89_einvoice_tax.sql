-- 在 Supabase SQL Editor 執行（jibucoffee 專案 ntmvivvhdapbckljevck）
-- 發票稅別設定（2026-12-06，照 iCHEF「商品預設稅別與稅率」）：預設稅別（應稅／零稅／免稅）、預設稅率、
--   是否讓商品各別設定稅別。開發票時（edge function einvoice）依這裡的設定填稅別與各類銷售額。需先跑過 db/86。可重複執行。
create table if not exists public.einvoice_settings (
  id          int primary key default 1 check (id = 1),     -- 只有一筆
  tax_type    int not null default 1 check (tax_type in (1, 2, 3)),   -- 1 應稅(TX) 2 零稅(TZ) 3 免稅(TF)
  tax_rate    numeric not null default 0.05 check (tax_rate >= 0 and tax_rate < 1),
  per_product boolean not null default false,               -- true＝商品可各別設定稅別
  updated_at  timestamptz not null default now()
);
insert into public.einvoice_settings (id) values (1) on conflict do nothing;
alter table public.einvoice_settings enable row level security;
drop policy if exists einvoice_settings_read on public.einvoice_settings;
create policy einvoice_settings_read on public.einvoice_settings for select to authenticated using (public.is_owner() or public.is_pos_user());
drop policy if exists einvoice_settings_owner on public.einvoice_settings;
create policy einvoice_settings_owner on public.einvoice_settings for update to authenticated using (public.is_owner()) with check (public.is_owner());
grant select, update on public.einvoice_settings to authenticated;

alter table public.pos_products add column if not exists tax_type int check (tax_type is null or tax_type in (1, 2, 3));   -- null＝用預設

-- 照 iCHEF「發票開立設定」其他可以改的欄位
alter table public.einvoice_settings add column if not exists enabled boolean not null default true;          -- 啟用電子發票（關掉＝收銀結帳不開發票）
alter table public.einvoice_settings add column if not exists seller_ban text not null default '95139454';     -- 營業人統一編號（要和光貿帳號一致）
alter table public.einvoice_settings add column if not exists seller_name text not null default '坨與他的朋友咖啡工作室';   -- 營業人登記名稱
alter table public.einvoice_settings add column if not exists seller_address text;                              -- 營業（稅籍）登記地址
alter table public.einvoice_settings add column if not exists print_title text not null default '一坨咖啡';      -- 證明聯最上面印的店名
alter table public.einvoice_settings add column if not exists remind_emails text[] not null default '{}';       -- 提醒信箱（最多 10 組）
alter table public.einvoice_settings add column if not exists allow_skip boolean not null default false;       -- 結帳時可手動選「不開發票」
alter table public.einvoice_settings add column if not exists default_issue boolean not null default true;     -- 結帳時預設開立
alter table public.einvoice_settings drop constraint if exists einvoice_settings_emails_check;
alter table public.einvoice_settings add constraint einvoice_settings_emails_check check (cardinality(remind_emails) <= 10);
alter table public.einvoice_settings drop constraint if exists einvoice_settings_ban_check;
alter table public.einvoice_settings add constraint einvoice_settings_ban_check check (seller_ban ~ '^[0-9]{8}$');
-- 單號註記：這張單不開發票（結帳時手動關掉）
alter table public.pos_orders add column if not exists no_invoice boolean not null default false;
