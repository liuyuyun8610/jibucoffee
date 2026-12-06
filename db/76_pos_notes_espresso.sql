-- 在 Supabase SQL Editor 執行（jibucoffee 專案 ntmvivvhdapbckljevck）
-- 品項註記＋庫存消耗（2026-12-06，照 iCHEF 截圖）：濃縮、美式；新增庫存品「義式濃縮豆」（克），每杯 15 克。可重複執行。
-- 義式：濃縮、美式的註記與庫存消耗（照 iCHEF 截圖）
insert into stock_items (name, unit, base_unit, pack_size, category, track, on_hand, safe_qty, is_active, note, sort_order)
select '義式濃縮豆', '克', '克', 1, '咖啡豆', true, 0, 1250, true, '從 iCHEF 搬過來（iCHEF 預設進退貨價格 250）', 0
 where not exists (select 1 from stock_items where name = '義式濃縮豆');
create temp table want(pname text, mname text, so int);
insert into want values
 ('濃縮','個人杯',10),('濃縮','鮮奶油',20),('濃縮','加一份濃縮',30),
 ('美式','冰',10),('美式','熱',20),('美式','加一份濃縮',30),('美式','個人杯',40),('美式','Lt.I',50),('美式','NTH',60),('美式','鮮奶油',70),('美式','加一點牛奶',80);
delete from pos_product_modifiers where product_id in (select p.id from pos_products p where p.name in (select pname from want));
insert into pos_product_modifiers (product_id, modifier_id, sort_order)
select p.id, m.id, w.so from want w join pos_products p on p.name = w.pname join pos_modifiers m on m.name = w.mname;
update pos_products set mods_custom = true where name in (select pname from want);
delete from pos_recipes where product_id in (select id from pos_products where name in ('濃縮','美式')) and stock_item_id = (select id from stock_items where name = '義式濃縮豆');
insert into pos_recipes (product_id, stock_item_id, qty)
select p.id, s.id, 15 from pos_products p, stock_items s where p.name in ('濃縮','美式') and s.name = '義式濃縮豆';
select p.name, (select string_agg(m.name,'、' order by pm.sort_order) from pos_product_modifiers pm join pos_modifiers m on m.id=pm.modifier_id where pm.product_id=p.id) notes,
  (select string_agg(s.name||' '||r.qty||s.base_unit, '、') from pos_recipes r join stock_items s on s.id=r.stock_item_id where r.product_id=p.id) stock
  from pos_products p where p.name in ('濃縮','美式');
