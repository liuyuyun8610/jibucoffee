-- 在 Supabase SQL Editor 執行（jibucoffee 專案 ntmvivvhdapbckljevck）
-- 桌位管理（2026-12-05 使用者：桌位要在後台圖像化管理，可以拖曳自己設定，像 iCHEF 那樣）。
-- 平面圖以格為單位：寬 48 格 × 高 40 格；桌子形狀 square 方桌(5×5)／wide 寬桌(8×4)／long 長桌(4×8)／round 圓桌(5×5)。
-- 收銀送單時點平面圖選桌，pos_orders.table_id 記哪一桌、table_label 留桌名快照。
-- 讀：收銀使用者；改：老闆或收銀使用者。需先跑過 db/58。可重複執行。

create table if not exists public.pos_areas (
  id          serial primary key,
  name        text not null,
  sort_order  int  not null default 0,
  is_active   boolean not null default true
);

create table if not exists public.pos_tables (
  id          serial primary key,
  area_id     int  not null references public.pos_areas(id),
  label       text not null,
  shape       text not null default 'round' check (shape in ('square','wide','long','round')),
  x           int  not null default 0 check (x between 0 and 47),
  y           int  not null default 0 check (y between 0 and 39),
  is_active   boolean not null default true,
  created_at  timestamptz not null default now()
);
create unique index if not exists pos_tables_label_uq on public.pos_tables (area_id, label) where is_active;

alter table public.pos_orders add column if not exists table_id int references public.pos_tables(id);

alter table public.pos_areas  enable row level security;
alter table public.pos_tables enable row level security;
drop policy if exists pos_areas_read on public.pos_areas;
create policy pos_areas_read on public.pos_areas for select to authenticated using (public.is_pos_user() or public.is_owner());
drop policy if exists pos_areas_write on public.pos_areas;
create policy pos_areas_write on public.pos_areas for all to authenticated using (public.is_pos_user() or public.is_owner()) with check (public.is_pos_user() or public.is_owner());
drop policy if exists pos_tables_read on public.pos_tables;
create policy pos_tables_read on public.pos_tables for select to authenticated using (public.is_pos_user() or public.is_owner());
drop policy if exists pos_tables_write on public.pos_tables;
create policy pos_tables_write on public.pos_tables for all to authenticated using (public.is_pos_user() or public.is_owner()) with check (public.is_pos_user() or public.is_owner());
grant select, insert, update, delete on public.pos_areas, public.pos_tables to authenticated;
grant usage on sequence public.pos_areas_id_seq, public.pos_tables_id_seq to authenticated;

-- 照 iCHEF 目前的配置先排好（12/05 截圖）
insert into public.pos_areas (name, sort_order)
select v.n, v.s from (values ('1F', 10), ('設計公司', 20)) v(n, s)
where not exists (select 1 from public.pos_areas);
insert into public.pos_tables (area_id, label, shape, x, y)
select (select id from public.pos_areas where name = '1F'), v.l, v.sh, v.x, v.y
from (values
  ('A6','round',1,1), ('A5','round',9,1), ('A4','square',16,1), ('A3','wide',23,1), ('A2','round',36,1), ('A1','round',42,1),
  ('A9','round',13,13), ('A7','round',1,16), ('A8','round',1,32),
  ('B6','round',12,23), ('B5','round',18,23), ('B4','round',24,23), ('B3','round',30,23), ('B2','round',36,23), ('B1','round',42,23)
) v(l, sh, x, y)
where not exists (select 1 from public.pos_tables);

-- 送單時可帶桌位
create or replace function public.pos_open_order(
  p_client uuid, p_items jsonb, p_dine text default '內用', p_table text default null, p_note text default null, p_table_id int default null
) returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.pos_requests; o public.pos_orders; v_id uuid; v_date date := (now() at time zone 'Asia/Taipei')::date; v_no int; v_lines jsonb; v_label text;
begin
  if not public.is_pos_user() then raise exception '這個帳號沒有開收銀權限' using errcode = '42501'; end if;
  select * into r from public.pos_requests where client_uuid = p_client;
  if found then select * into o from public.pos_orders where id = r.order_id;
    return jsonb_build_object('id', o.id, 'ticket_no', o.ticket_no, 'total', o.total, 'dup', true); end if;
  v_label := nullif(trim(coalesce(p_table,'')),'');
  if p_table_id is not null then
    select label into v_label from public.pos_tables where id = p_table_id and is_active;
    if not found then raise exception '找不到這個桌位'; end if;
  end if;
  v_lines := public.pos_price_lines(p_items);
  perform pg_advisory_xact_lock(hashtext('pos_ticket_' || v_date));
  select coalesce(max(ticket_no), 0) + 1 into v_no from public.pos_orders where business_date = v_date;
  insert into public.pos_orders (client_uuid, business_date, ticket_no, dine, table_id, table_label, subtotal, discount, total, status, note, created_by)
  values (p_client, v_date, v_no, coalesce(p_dine,'內用'), p_table_id, v_label, 0, 0, 0, 'open', nullif(trim(coalesce(p_note,'')),''), auth.uid())
  returning id into v_id;
  perform public.pos_insert_lines(v_id, 1, v_lines);
  perform public.pos_recalc(v_id);
  insert into public.pos_requests (client_uuid, order_id, kind, batch_no) values (p_client, v_id, 'open', 1);
  select * into o from public.pos_orders where id = v_id;
  return jsonb_build_object('id', v_id, 'ticket_no', v_no, 'total', o.total, 'dup', false);
end $$;
drop function if exists public.pos_open_order(uuid, jsonb, text, text, text);
revoke all on function public.pos_open_order(uuid, jsonb, text, text, text, int) from public, anon;
grant execute on function public.pos_open_order(uuid, jsonb, text, text, text, int) to authenticated;
