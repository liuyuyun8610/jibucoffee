-- 在 Supabase SQL Editor 執行（jibucoffee 專案 ntmvivvhdapbckljevck）
-- 單品註記（2026-12-06）：每個品項自己選要用哪些註記、排什麼順序（例：只有冰、只有熱、不能換燕麥奶）。
--   「註記設定」＝全部註記的總表（原「加價選項」）；註記可以減價（例：自備杯 -5）。
--   品項有設定 → 收銀只顯示那些；沒設定的品項沿用舊的「適用分類」。
--   第一次執行會把目前依分類套用的註記，展開成每個品項的設定。
-- 需先跑過 db/59。可重複執行。
create table if not exists public.pos_product_modifiers (
  product_id  int not null references public.pos_products(id) on delete cascade,
  modifier_id int not null references public.pos_modifiers(id) on delete cascade,
  sort_order  int not null default 0,
  primary key (product_id, modifier_id)
);
alter table public.pos_product_modifiers enable row level security;
drop policy if exists pos_product_modifiers_read on public.pos_product_modifiers;
create policy pos_product_modifiers_read on public.pos_product_modifiers for select to authenticated using (public.is_pos_user());
drop policy if exists pos_product_modifiers_owner on public.pos_product_modifiers;
create policy pos_product_modifiers_owner on public.pos_product_modifiers for all to authenticated
  using (public.is_owner() or public.is_pos_user()) with check (public.is_owner() or public.is_pos_user());
grant select, insert, update, delete on public.pos_product_modifiers to authenticated;

-- 品項有沒有自己設定過（有設定就算全刪光也照設定＝沒有註記）
alter table public.pos_products add column if not exists mods_custom boolean not null default false;

-- 第一次：依舊的適用分類展開（只做還沒設定過的品項）
insert into public.pos_product_modifiers (product_id, modifier_id, sort_order)
select p.id, m.id, m.sort_order
  from public.pos_products p join public.pos_categories c on c.id = p.category_id
  join public.pos_modifiers m on m.is_active and (m.applies_to is null or c.key = any(m.applies_to))
 where not p.mods_custom
on conflict do nothing;
update public.pos_products set mods_custom = true where not mods_custom;

-- 註記可以減價（-500～500）
alter table public.pos_modifiers drop constraint if exists pos_modifiers_price_check;
alter table public.pos_modifiers add constraint pos_modifiers_price_check check (price between -500 and 500);

-- 換算明細：品項有自己的註記設定就只認那些（順序也照設定）；單價加註記不能小於 0
create or replace function public.pos_price_lines(p_items jsonb)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare it jsonb; m record; md record; v_price int; v_qty int; v_mods jsonb; v_mp int; v_lines jsonb := '[]';
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception '沒有品項'; end if;
  for it in select * from jsonb_array_elements(p_items) loop
    select p.id, p.name, p.price, p.is_active, p.mods_custom, c.key as cat into m
      from public.pos_products p join public.pos_categories c on c.id = p.category_id
     where p.id = (it->>'product_id')::int;
    if not found or not m.is_active then raise exception '品項不存在或已下架'; end if;
    v_price := m.price;
    if v_price is null then
      v_price := nullif(it->>'price','')::int;
      if v_price is null or v_price <= 0 then raise exception '「%」是時價品項，請填價格', m.name; end if;
    end if;
    v_qty := coalesce((it->>'qty')::int, 1);
    if v_qty < 1 or v_qty > 99 then raise exception '數量不正確'; end if;
    v_mods := '[]'; v_mp := 0;
    for md in select p.*, coalesce(pm.sort_order, p.sort_order) so from public.pos_modifiers p
               left join public.pos_product_modifiers pm on pm.modifier_id = p.id and pm.product_id = m.id
               where p.id in (select (x)::int from jsonb_array_elements_text(coalesce(it->'mod_ids','[]')) x)
                 and p.is_active
                 and (case when m.mods_custom then pm.product_id is not null else (p.applies_to is null or m.cat = any(p.applies_to)) end)
               order by so loop
      v_mods := v_mods || jsonb_build_object('id', md.id, 'name', md.name, 'price', md.price);
      v_mp := v_mp + md.price;
    end loop;
    if v_price + v_mp < 0 then raise exception '「%」加上註記後金額小於 0', m.name; end if;
    v_lines := v_lines || jsonb_build_object('product_id', m.id, 'cat', m.cat, 'name', m.name, 'unit_price', v_price,
      'mods', v_mods, 'mods_price', v_mp, 'qty', v_qty, 'note', nullif(trim(coalesce(it->>'note','')),''), 'line_total', (v_price + v_mp) * v_qty);
  end loop;
  return v_lines;
end $$;
