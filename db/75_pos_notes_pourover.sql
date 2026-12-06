-- 在 Supabase SQL Editor 執行（jibucoffee 專案 ntmvivvhdapbckljevck）
-- 品項註記預設（2026-12-06，照使用者給的 iCHEF 截圖）：手沖 4 支＝冰、熱、個人杯；店裡沒有的兩支先新增。需先跑過 db/72、db/73。可重複執行。
insert into pos_products (category_id, name, price, sort_order, mods_custom)
select c.id, v.name, v.price, v.so, true from pos_categories c,
  (values ('衣索比亞西達瑪 班莎 龐貝', 220, 300), ('花蓮秀林鄉泥妲SL34', 280, 310)) v(name, price, so)
 where c.name = '手沖' and not exists (select 1 from pos_products p where p.name = v.name);
delete from pos_product_modifiers where product_id in (select id from pos_products where name in ('衣索比亞西達瑪 班莎 龐貝','花蓮秀林鄉泥妲SL34','肯亞','台東流淚谷'));
with t as (select id from pos_products where name in ('衣索比亞西達瑪 班莎 龐貝','花蓮秀林鄉泥妲SL34','肯亞','台東流淚谷'))
insert into pos_product_modifiers (product_id, modifier_id, sort_order)
select t.id, m.id, case m.name when '冰' then 10 when '熱' then 20 else 30 end from t, pos_modifiers m where m.name in ('冰','熱','個人杯');
update pos_products set mods_custom = true where name in ('衣索比亞西達瑪 班莎 龐貝','花蓮秀林鄉泥妲SL34','肯亞','台東流淚谷');
select p.name, p.price, (select string_agg(m.name,'、' order by pm.sort_order) from pos_product_modifiers pm join pos_modifiers m on m.id=pm.modifier_id where pm.product_id=p.id) notes
  from pos_products p where name in ('衣索比亞西達瑪 班莎 龐貝','花蓮秀林鄉泥妲SL34','肯亞','台東流淚谷');
