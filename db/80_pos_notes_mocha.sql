-- 在 Supabase SQL Editor 執行（jibucoffee 專案 ntmvivvhdapbckljevck）
-- 那張下半部截圖＝鹹奶油摩卡：補 Lt.I、XH、NTH 與庫存消耗
insert into pos_product_modifiers (product_id, modifier_id, sort_order)
select p.id, m.id, v.so from pos_products p, (values ('Lt.I',60),('XH',70),('NTH',80)) v(n, so) join pos_modifiers m on m.name = v.n
 where p.name = '鹹奶油摩卡' on conflict (product_id, modifier_id) do update set sort_order = excluded.sort_order;
delete from pos_recipes where product_id = (select id from pos_products where name = '鹹奶油摩卡');
insert into pos_recipes (product_id, stock_item_id, qty)
select p.id, s.id, v.q from pos_products p, (values ('1882海鹽焦糖醬',0.2),('義式濃縮豆',15),('柳營鮮乳',200)) v(n, q) join stock_items s on s.name = v.n
 where p.name = '鹹奶油摩卡';
select (select string_agg(m.name,'、' order by pm.sort_order) from pos_product_modifiers pm join pos_modifiers m on m.id=pm.modifier_id where pm.product_id=p.id) notes,
  (select string_agg(s.name||' '||r.qty, '、') from pos_recipes r join stock_items s on s.id=r.stock_item_id where r.product_id=p.id) stock from pos_products p where name = '鹹奶油摩卡';
