-- 在 Supabase SQL Editor 執行（jibucoffee 專案 ntmvivvhdapbckljevck）
-- 點餐客人資料（2026-12-06）：不主動問客人名字電話，由店員在收銀 App 把單「記到某位客人」
--   （例：短髮眼鏡小姐、阿哲），後台就能看這位客人大多喝什麼、通常星期幾幾點來。
--   沿用 db/67 的 pos_customers：電話改成可空（只有候位留過電話的才有）、改用 id 當主鍵。
--   只有收銀帳號（is_pos_user）與老闆看得到。需先跑過 db/67。可重複執行。

-- 1) pos_customers：id 主鍵、電話可空但不重複
alter table public.pos_customers add column if not exists id bigserial;
do $$ begin
  if exists (select 1 from pg_constraint where conname = 'pos_customers_pkey'
               and pg_get_constraintdef(oid) like '%(phone)%') then
    alter table public.pos_customers drop constraint pos_customers_pkey;
    alter table public.pos_customers add primary key (id);
  end if;
end $$;
alter table public.pos_customers alter column phone drop not null;
create unique index if not exists pos_customers_phone_key on public.pos_customers (phone);
grant usage on sequence public.pos_customers_id_seq to authenticated;
comment on column public.pos_customers.name is '稱呼，例：王小姐、短髮眼鏡小姐、阿哲';
comment on column public.pos_customers.note is '特徵或習慣，店員自己記';

-- 2) 單、候位都可以連到客人
alter table public.pos_orders   add column if not exists customer_id bigint references public.pos_customers(id) on delete set null;
alter table public.pos_waitlist add column if not exists customer_id bigint references public.pos_customers(id) on delete set null;
create index if not exists pos_orders_customer_idx on public.pos_orders (customer_id, created_at);

-- 3) 候位登記：留電話就記進電話簿，並把這筆候位連到該客人（改成 before insert 才能回填 customer_id）
create or replace function public.pos_waitlist_customer() returns trigger
language plpgsql security definer set search_path = public as $$
declare p text := regexp_replace(coalesce(new.phone, ''), '\D', '', 'g'); v bigint;
begin
  if length(p) >= 8 then
    insert into public.pos_customers (phone, name, visits, first_seen, last_seen)
    values (p, new.name, 1, coalesce(new.created_at, now()), coalesce(new.created_at, now()))
    on conflict (phone) do update
      set name = excluded.name, visits = pos_customers.visits + 1, last_seen = excluded.last_seen
    returning id into v;
    new.customer_id := v;
  end if;
  return new;
end $$;
drop trigger if exists pos_waitlist_customer on public.pos_waitlist;
create trigger pos_waitlist_customer before insert on public.pos_waitlist for each row execute function public.pos_waitlist_customer();
update public.pos_waitlist w set customer_id = c.id from public.pos_customers c
 where w.customer_id is null and c.phone = regexp_replace(w.phone, '\D', '', 'g');

-- 4) 把一張單記到某位客人（p_customer 傳 null＝取消）。同一天第一次出現才算來店一次
create or replace function public.pos_set_order_customer(p_order uuid, p_customer bigint)
returns void language plpgsql security definer set search_path = public as $$
declare o public.pos_orders;
begin
  if not public.is_pos_user() then raise exception '這個帳號沒有開收銀權限' using errcode = '42501'; end if;
  select * into o from public.pos_orders where id = p_order for update;
  if not found then raise exception '找不到這張單'; end if;
  if o.customer_id is not distinct from p_customer then return; end if;
  if p_customer is not null then
    if not exists (select 1 from public.pos_customers where id = p_customer) then raise exception '找不到這位客人'; end if;
    if not exists (select 1 from public.pos_orders where customer_id = p_customer and business_date = o.business_date and id <> p_order)
       and not exists (select 1 from public.pos_waitlist where customer_id = p_customer and day = o.business_date) then
      update public.pos_customers set visits = visits + 1, last_seen = greatest(last_seen, o.created_at) where id = p_customer;
    else
      update public.pos_customers set last_seen = greatest(last_seen, o.created_at) where id = p_customer;
    end if;
  end if;
  update public.pos_orders set customer_id = p_customer where id = p_order;
end $$;
revoke all on function public.pos_set_order_customer(uuid, bigint) from public, anon;
grant execute on function public.pos_set_order_customer(uuid, bigint) to authenticated;

-- 5) 客人清單（含點過幾次、最常點的一樣）
create or replace function public.pos_customer_list()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x order by x->>'last_seen' desc), '[]'::jsonb) from (
    select jsonb_build_object('id', c.id, 'name', c.name, 'phone', c.phone, 'note', c.note, 'visits', c.visits, 'last_seen', c.last_seen,
      'orders', (select count(*) from pos_orders o where o.customer_id = c.id and o.status <> 'void'),
      'spent',  (select coalesce(sum(total), 0) from pos_orders o where o.customer_id = c.id and o.status = 'paid'),
      'fav',    (select i.name from pos_order_items i join pos_orders o on o.id = i.order_id
                  where o.customer_id = c.id and o.status <> 'void' and not i.voided group by i.name order by sum(i.qty) desc, i.name limit 1)) x
      from pos_customers c where public.is_owner() or public.is_pos_user()) s;
$$;
revoke all on function public.pos_customer_list() from public, anon;
grant execute on function public.pos_customer_list() to authenticated;

-- 6) 單一客人輪廓：常點品項、星期幾、幾點、最近的單
create or replace function public.pos_customer_profile(p_id bigint)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r jsonb;
begin
  if not (public.is_owner() or public.is_pos_user()) then raise exception '沒有權限' using errcode = '42501'; end if;
  with o as (select *, (created_at at time zone 'Asia/Taipei') t from pos_orders where customer_id = p_id and status <> 'void'),
       it as (select i.* from pos_order_items i join o on o.id = i.order_id where not i.voided)
  select jsonb_build_object(
    'orders', (select count(*) from o),
    'spent',  (select coalesce(sum(total), 0) from o where status = 'paid'),
    'avg',    (select coalesce(round(avg(total)), 0) from o where status = 'paid'),
    'first',  (select min(created_at) from o),
    'last',   (select max(created_at) from o),
    'items',  (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'qty', q, 'mods', m) order by q desc, name), '[]') from (
                 select name, sum(qty) q,
                        (select string_agg(mn, '・') from (select mm->>'name' mn, count(*) from it i2, jsonb_array_elements(i2.mods) mm
                           where i2.name = it.name group by 1 order by 2 desc limit 2) z) m
                   from it group by name order by 2 desc limit 8) a),
    'dow',    (select jsonb_agg(coalesce((select count(*) from o where extract(isodow from t) = d), 0) order by d) from generate_series(1, 7) d),
    'hours',  (select jsonb_agg(coalesce((select count(*) from o where extract(hour from t) = h), 0) order by h) from generate_series(0, 23) h),
    'dine',   (select jsonb_object_agg(dine, n) from (select dine, count(*) n from o group by dine) d),
    'recent', (select coalesce(jsonb_agg(x order by x->>'at' desc), '[]') from (
                 select jsonb_build_object('at', o.created_at, 'ticket_no', o.ticket_no, 'total', o.total,
                   'items', (select string_agg(i.name || case when i.qty > 1 then ' ×' || i.qty else '' end, '、') from it i where i.order_id = o.id)) x
                   from o order by created_at desc limit 10) b)
  ) into r;
  return r;
end $$;
revoke all on function public.pos_customer_profile(bigint) from public, anon;
grant execute on function public.pos_customer_profile(bigint) to authenticated;
