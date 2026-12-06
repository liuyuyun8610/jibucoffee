-- 在 Supabase SQL Editor 執行（jibucoffee 專案 ntmvivvhdapbckljevck）
-- 品項註記＋庫存消耗（2026-12-06，照 iCHEF 截圖）：葡萄美式、柳橙美式、拿鐵、香草拿鐵、烤花生拿鐵。庫存品沿用叫貨清單同一樣東西。需先跑過 db/76。可重複執行。
-- 義式第二批：葡萄美式、柳橙美式、拿鐵、香草拿鐵、烤花生拿鐵（照 iCHEF 截圖）
-- 庫存品沿用叫貨清單裡同一樣東西，補上消耗單位與安全庫存（iCHEF 的值）
update stock_items set base_unit = '克', safe_qty = 1200 where name = 'Fantasy-葡萄糖漿';
update stock_items set base_unit = '克', safe_qty = 1200 where name = 'Fantasy-香吉士柳橙糖漿';
update stock_items set base_unit = '克', safe_qty = 780  where name = 'San sway-香草果露';
update stock_items set base_unit = '克', safe_qty = 600  where name = 'San sway-烤花生果露';
update stock_items set base_unit = 'ml', safe_qty = 9270 where name = '柳營鮮乳';
create temp table want(pname text, mname text, so int);
insert into want
select '葡萄美式(冰)', x, o from unnest(array['冰','加一份濃縮','個人杯','Lt.I']) with ordinality t(x,o) union all
select '柳橙美式(冰)', x, o from unnest(array['冰','加一份濃縮','個人杯','Lt.I']) with ordinality t(x,o) union all
select '拿鐵', x, o from unnest(array['冰','熱','換燕麥奶','加一份濃縮','個人杯','Lt.I','XH','NTH','鮮奶油']) with ordinality t(x,o) union all
select '香草拿鐵', x, o from unnest(array['冰','熱','換燕麥奶','加一份濃縮','個人杯','Lt.I','XH','NTH']) with ordinality t(x,o) union all
select '烤花生拿鐵', x, o from unnest(array['冰','熱','換燕麥奶','加一份濃縮','個人杯','Lt.I','XH','NTH']) with ordinality t(x,o);
delete from pos_product_modifiers where product_id in (select id from pos_products where name in (select pname from want));
insert into pos_product_modifiers (product_id, modifier_id, sort_order)
select p.id, m.id, w.so * 10 from want w join pos_products p on p.name = w.pname join pos_modifiers m on m.name = w.mname;
update pos_products set mods_custom = true where name in (select pname from want);
create temp table rcp(pname text, sname text, qty numeric);
insert into rcp values
 ('葡萄美式(冰)','Fantasy-葡萄糖漿',30),('葡萄美式(冰)','義式濃縮豆',15),
 ('柳橙美式(冰)','Fantasy-香吉士柳橙糖漿',30),('柳橙美式(冰)','義式濃縮豆',15),
 ('拿鐵','義式濃縮豆',15),('拿鐵','柳營鮮乳',250),
 ('香草拿鐵','San sway-香草果露',15),('香草拿鐵','義式濃縮豆',15),('香草拿鐵','柳營鮮乳',200),
 ('烤花生拿鐵','San sway-烤花生果露',15),('烤花生拿鐵','義式濃縮豆',15),('烤花生拿鐵','柳營鮮乳',200);
delete from pos_recipes where product_id in (select id from pos_products where name in (select pname from rcp));
insert into pos_recipes (product_id, stock_item_id, qty)
select p.id, s.id, r.qty from rcp r join pos_products p on p.name = r.pname join stock_items s on s.name = r.sname;
select p.name, (select string_agg(m.name,'、' order by pm.sort_order) from pos_product_modifiers pm join pos_modifiers m on m.id=pm.modifier_id where pm.product_id=p.id) notes,
  (select string_agg(s.name||' '||r.qty||coalesce(s.base_unit,''), '、') from pos_recipes r join stock_items s on s.id=r.stock_item_id where r.product_id=p.id) stock
  from pos_products p where p.name in (select pname from want);
