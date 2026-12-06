-- 在 Supabase SQL Editor 執行（jibucoffee 專案 ntmvivvhdapbckljevck）
-- 註記總表預設（2026-12-06）：照 iCHEF 原本的註記建好（名稱照抄）。
--   哪些品項要用，由老闆在「收銀設定 → 商品 → 註記」自己選。需先跑過 db/72。可重複執行。
update public.pos_modifiers set name = '加一份濃縮' where group_key = 'extra' and name = '多一份濃縮'
  and not exists (select 1 from public.pos_modifiers where group_key = 'extra' and name = '加一份濃縮');
insert into public.pos_modifiers (group_key, name, price, applies_to, sort_order) values
  ('extra', '鮮奶油',     10, '{}', 40),
  ('extra', '加一點牛奶',  0, '{}', 50),
  ('extra', '個人杯',     -5, '{}', 60),
  ('note',  'Lt.I',        0, '{}', 70),
  ('note',  'XH',          0, '{}', 80),
  ('note',  'NTH',         0, '{}', 90),
  ('note',  'X肉桂粉',     0, '{}', 100)
on conflict (group_key, name) do nothing;
-- 順序：冰、熱、換燕麥奶、加一份濃縮，接著上面這些
update public.pos_modifiers set sort_order = case name when '冰' then 10 when '熱' then 11 when '換燕麥奶' then 20 when '加一份濃縮' then 30 else sort_order end
 where name in ('冰','熱','換燕麥奶','加一份濃縮');
select group_key, name, price, sort_order from public.pos_modifiers order by sort_order;
