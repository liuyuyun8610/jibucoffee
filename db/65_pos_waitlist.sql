-- 在 Supabase SQL Editor 執行（jibucoffee 專案 ntmvivvhdapbckljevck）
-- 候位登記（2026-12-06）：客滿時在收銀 App 登記聯繫人、電話、幾位，依序叫號入座。
-- 每天的候位號從 1 開始（台北時間）。電話屬個資：只有收銀帳號（is_pos_user）與老闆讀得到。
-- 需先跑過 db/58、db/60。可重複執行。
create table if not exists public.pos_waitlist (
  id          bigserial primary key,
  day         date not null default ((now() at time zone 'Asia/Taipei')::date),
  queue_no    int,                                   -- 當天第幾組（trigger 自動編）
  name        text not null,                         -- 聯繫人
  phone       text,                                  -- 電話
  party_size  int not null check (party_size between 1 and 50),
  note        text,
  status      text not null default 'waiting' check (status in ('waiting','seated','cancelled')),
  table_id    int references public.pos_tables(id) on delete set null,
  created_at  timestamptz not null default now(),
  created_by  uuid default auth.uid(),
  done_at     timestamptz                            -- 入座或取消的時間
);
create index if not exists pos_waitlist_day_idx on public.pos_waitlist (day, status);

create or replace function public.pos_waitlist_no() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.queue_no is null then
    perform pg_advisory_xact_lock(hashtext('pos_waitlist_' || new.day));
    select coalesce(max(queue_no), 0) + 1 into new.queue_no from public.pos_waitlist where day = new.day;
  end if;
  return new;
end $$;
drop trigger if exists pos_waitlist_no on public.pos_waitlist;
create trigger pos_waitlist_no before insert on public.pos_waitlist for each row execute function public.pos_waitlist_no();

alter table public.pos_waitlist enable row level security;
drop policy if exists pos_waitlist_all on public.pos_waitlist;
create policy pos_waitlist_all on public.pos_waitlist for all to authenticated
  using (public.is_owner() or public.is_pos_user()) with check (public.is_owner() or public.is_pos_user());
grant select, insert, update, delete on public.pos_waitlist to authenticated;
grant usage on sequence public.pos_waitlist_id_seq to authenticated;
