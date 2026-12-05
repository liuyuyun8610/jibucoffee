-- 在 Supabase SQL Editor 執行（jibucoffee 專案 ntmvivvhdapbckljevck）
-- 收銀設定後台（staff/pos-admin.html）：收銀使用者也能改商品、分類、加價選項（原本只有 owner）。2026-12-05
-- 需先跑過 db/57、db/58。可重複執行。
drop policy if exists pos_categories_owner on public.pos_categories;
create policy pos_categories_owner on public.pos_categories for all to authenticated using (public.is_owner() or public.is_pos_user()) with check (public.is_owner() or public.is_pos_user());
drop policy if exists pos_products_owner on public.pos_products;
create policy pos_products_owner on public.pos_products for all to authenticated using (public.is_owner() or public.is_pos_user()) with check (public.is_owner() or public.is_pos_user());
drop policy if exists pos_modifiers_owner on public.pos_modifiers;
create policy pos_modifiers_owner on public.pos_modifiers for all to authenticated using (public.is_owner() or public.is_pos_user()) with check (public.is_owner() or public.is_pos_user());
grant select, insert, update on public.pos_categories, public.pos_products, public.pos_modifiers to authenticated;
grant usage on sequence public.pos_categories_id_seq, public.pos_products_id_seq, public.pos_modifiers_id_seq to authenticated;
