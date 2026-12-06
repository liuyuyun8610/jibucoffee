-- 在 Supabase SQL Editor 執行（jibucoffee 專案 ntmvivvhdapbckljevck）
-- 菜單即時同步（2026-12-06）：後台改分類、品項、價格、註記，收銀 iPad 馬上更新（Supabase Realtime）。
--   只把菜單相關的表加進 realtime（RLS 照樣生效：只有收銀帳號收得到）。可重複執行。
do $$
declare t text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  foreach t in array array['pos_categories','pos_products','pos_modifiers','pos_product_modifiers'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
select tablename from pg_publication_tables where pubname = 'supabase_realtime' order by 1;
