-- 在 Supabase SQL Editor 執行（jibucoffee 專案 ntmvivvhdapbckljevck）
-- 品項註記＋庫存消耗（2026-12-06，照 iCHEF 截圖）：義式第三批，新增草莓巧克力燕麥拿鐵、荔枝草莓美式、綜合莓果美式、維也納拿鐵。可重複執行。
-- 義式第三批（照 iCHEF 截圖）：焦糖醬拿鐵、鹹奶油摩卡、抹茶咖啡、愛爾蘭拿鐵、青蘋果氣泡美式，新增草莓巧克力燕麥拿鐵、荔枝草莓美式
insert into pos_products (category_id, name, price, sort_order, mods_custom)
select c.id, v.name, v.price, v.so, true from pos_categories c,
  (values ('草莓巧克力燕麥拿鐵', 200, 300), ('荔枝草莓美式', 180, 310)) v(name, price, so)
 where c.name = '義式咖啡' and not exists (select 1 from pos_products p where p.name = v.name);
drop table if exists want; create temp table want(pname text, mname text, so int);
insert into want
select '焦糖醬拿鐵', x, o from unnest(array['冰','熱','換燕麥奶','加一份濃縮','個人杯','Lt.I','XH','NTH']) with ordinality t(x,o) union all
select '鹹奶油摩卡', x, o from unnest(array['冰','熱','換燕麥奶','加一份濃縮','個人杯']) with ordinality t(x,o) union all
select '草莓巧克力燕麥拿鐵', x, o from unnest(array['冰','熱','個人杯']) with ordinality t(x,o) union all
select '荔枝草莓美式', x, o from unnest(array['冰','加一份濃縮','個人杯']) with ordinality t(x,o) union all
select '青蘋果氣泡美式(冰)', x, o from unnest(array['加一份濃縮','個人杯','Lt.I']) with ordinality t(x,o) union all
select '抹茶咖啡', x, o from unnest(array['冰','熱','換燕麥奶','加一份濃縮','個人杯','Lt.I','XH','NTH']) with ordinality t(x,o) union all
select '愛爾蘭拿鐵（無酒）', x, o from unnest(array['冰','熱','換燕麥奶','加一份濃縮','個人杯','Lt.I','XH','NTH']) with ordinality t(x,o);
delete from pos_product_modifiers where product_id in (select id from pos_products where name in (select pname from want));
insert into pos_product_modifiers (product_id, modifier_id, sort_order)
select p.id, m.id, w.so * 10 from want w join pos_products p on p.name = w.pname join pos_modifiers m on m.name = w.mname;
update pos_products set mods_custom = true where name in (select pname from want);
-- 焦糖醬拿鐵庫存消耗（iCHEF：海鹽焦糖醬 0.2 克、義式濃縮豆 15 克、柳營 200 ml）
update stock_items set base_unit = '克', safe_qty = 950 where name = '1882海鹽焦糖醬';
drop table if exists rcp; create temp table rcp(pname text, sname text, qty numeric);
insert into rcp values ('焦糖醬拿鐵','1882海鹽焦糖醬',0.2),('焦糖醬拿鐵','義式濃縮豆',15),('焦糖醬拿鐵','柳營鮮乳',200);
delete from pos_recipes where product_id in (select id from pos_products where name in (select pname from rcp));
insert into pos_recipes (product_id, stock_item_id, qty)
select p.id, s.id, r.qty from rcp r join pos_products p on p.name = r.pname join stock_items s on s.name = r.sname;
select p.name, (select count(*) from pos_product_modifiers where product_id=p.id) n,
  (select string_agg(s.name||' '||r.qty, '、') from pos_recipes r join stock_items s on s.id=r.stock_item_id where r.product_id=p.id) stock
  from pos_products p where p.name in (select pname from want);
-- 義式第三批補：新增綜合莓果美式、Einspänner Latte(維也納拿鐵)
insert into pos_products (category_id, name, price, sort_order, mods_custom)
select c.id, v.name, v.price, v.so, true from pos_categories c,
  (values ('綜合莓果美式', 135, 320), ('Einspänner Latte(維也納拿鐵)', 180, 330)) v(name, price, so)
 where c.name = '義式咖啡' and not exists (select 1 from pos_products p where p.name = v.name);
drop table if exists want; create temp table want(pname text, mname text, so int);
insert into want
select '綜合莓果美式', x, o from unnest(array['加一份濃縮','個人杯','Lt.I']) with ordinality t(x,o) union all
select 'Einspänner Latte(維也納拿鐵)', x, o from unnest(array['換燕麥奶','加一份濃縮','個人杯']) with ordinality t(x,o);
delete from pos_product_modifiers where product_id in (select id from pos_products where name in (select pname from want));
insert into pos_product_modifiers (product_id, modifier_id, sort_order)
select p.id, m.id, w.so * 10 from want w join pos_products p on p.name = w.pname join pos_modifiers m on m.name = w.mname;
select p.name, p.price, (select string_agg(m.name,'、' order by pm.sort_order) from pos_product_modifiers pm join pos_modifiers m on m.id=pm.modifier_id where pm.product_id=p.id) notes from pos_products p where p.name in (select pname from want);
