-- 在 Supabase SQL Editor 執行（jibucoffee 專案 ntmvivvhdapbckljevck）
-- 候位客人電話簿（2026-12-06）：每次候位登記有留電話，就自動記進 pos_customers。
--   同一支電話只留一筆：更新成最新的稱呼、來訪次數 +1、記最近一次時間。
--   收銀 App 打電話時會跳出「以前來過的客人」可直接帶入姓名。
--   電話屬個資：只有收銀帳號（is_pos_user）與老闆讀得到。需先跑過 db/65。可重複執行。
create table if not exists public.pos_customers (
  phone       text primary key,                      -- 只存數字，例 0912345678
  name        text not null,                         -- 最近一次登記的稱呼，例 王小姐
  visits      int  not null default 1,               -- 候位登記過幾次
  first_seen  timestamptz not null default now(),
  last_seen   timestamptz not null default now(),
  note        text
);
create index if not exists pos_customers_last_idx on public.pos_customers (last_seen desc);

create or replace function public.pos_waitlist_customer() returns trigger
language plpgsql security definer set search_path = public as $$
declare p text := regexp_replace(coalesce(new.phone, ''), '\D', '', 'g');
begin
  if length(p) >= 8 then
    insert into public.pos_customers (phone, name, visits, first_seen, last_seen)
    values (p, new.name, 1, new.created_at, new.created_at)
    on conflict (phone) do update
      set name = excluded.name, visits = pos_customers.visits + 1, last_seen = excluded.last_seen;
  end if;
  return new;
end $$;
drop trigger if exists pos_waitlist_customer on public.pos_waitlist;
create trigger pos_waitlist_customer after insert on public.pos_waitlist for each row execute function public.pos_waitlist_customer();

-- 把之前已登記過的候位補進來（只在電話簿還沒有這支電話時）
insert into public.pos_customers (phone, name, visits, first_seen, last_seen)
select p, (array_agg(name order by created_at desc))[1], count(*), min(created_at), max(created_at)
  from (select regexp_replace(phone, '\D', '', 'g') p, name, created_at from public.pos_waitlist where phone is not null) s
 where length(p) >= 8
 group by p
on conflict (phone) do nothing;

alter table public.pos_customers enable row level security;
drop policy if exists pos_customers_all on public.pos_customers;
create policy pos_customers_all on public.pos_customers for all to authenticated
  using (public.is_owner() or public.is_pos_user()) with check (public.is_owner() or public.is_pos_user());
grant select, insert, update, delete on public.pos_customers to authenticated;
