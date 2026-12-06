-- 在 Supabase SQL Editor 執行（jibucoffee 專案 ntmvivvhdapbckljevck）
-- 更正：那張下半部截圖（Lt.I、XH、NTH＋海鹽焦糖醬）不是焦糖醬拿鐵的 → 焦糖醬拿鐵只留上半部看得到的註記、拿掉庫存消耗
delete from pos_product_modifiers where product_id = (select id from pos_products where name = '焦糖醬拿鐵')
  and modifier_id in (select id from pos_modifiers where name in ('Lt.I','XH','NTH'));
delete from pos_recipes where product_id = (select id from pos_products where name = '焦糖醬拿鐵');
select (select string_agg(m.name,'、' order by pm.sort_order) from pos_product_modifiers pm join pos_modifiers m on m.id=pm.modifier_id where pm.product_id=p.id) notes,
       (select count(*) from pos_recipes where product_id = p.id) rcp from pos_products p where name = '焦糖醬拿鐵';
