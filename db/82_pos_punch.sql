-- 在 Supabase SQL Editor 執行（jibucoffee 專案 ntmvivvhdapbckljevck）
-- 收銀 iPad 打卡（2026-12-06）：員工在收銀 App 點自己的名字＋輸入 4 位數打卡密碼 → 上班／下班。手機打卡照舊。
--   密碼由員工自己在手機「我的」設定（只存雜湊）；連錯 5 次鎖 10 分鐘。
--   寫進同一張 attendance，來源記 source='pos'。需先跑過 db/15。可重複執行。
create table if not exists public.staff_punch_pins (
  staff_id    uuid primary key references public.staff(id) on delete cascade,
  pin_hash    text not null,
  updated_at  timestamptz not null default now(),
  fails       int not null default 0,
  locked_until timestamptz
);
alter table public.staff_punch_pins enable row level security;   -- 不開任何 policy：只能透過下面的函式存取
revoke all on public.staff_punch_pins from anon, authenticated;

alter table public.attendance add column if not exists source text;   -- null＝手機、pos＝收銀 iPad

-- 員工自己設定／更改打卡密碼（4 位數字）
create or replace function public.set_my_punch_pin(p_pin text)
returns void language plpgsql security definer set search_path = public, extensions as $$
begin
  if not exists (select 1 from public.staff where id = auth.uid() and is_active) then raise exception '找不到你的員工資料'; end if;
  if p_pin !~ '^[0-9]{4}$' then raise exception '打卡密碼要 4 位數字'; end if;
  insert into public.staff_punch_pins (staff_id, pin_hash) values (auth.uid(), crypt(p_pin, gen_salt('bf')))
  on conflict (staff_id) do update set pin_hash = excluded.pin_hash, updated_at = now(), fails = 0, locked_until = null;
end $$;
revoke all on function public.set_my_punch_pin(text) from public, anon;
grant execute on function public.set_my_punch_pin(text) to authenticated;

create or replace function public.my_punch_pin_set()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.staff_punch_pins where staff_id = auth.uid());
$$;
grant execute on function public.my_punch_pin_set() to authenticated;

-- 收銀：今天可以打卡的員工（不含老闆）與狀態
create or replace function public.pos_punch_board()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare d date := (now() at time zone 'Asia/Taipei')::date;
begin
  if not public.is_pos_user() then raise exception '這個帳號沒有開收銀權限' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', s.id, 'name', s.name,
      'has_pin', exists (select 1 from public.staff_punch_pins p where p.staff_id = s.id),
      'clock_in',  a.clock_in, 'clock_out', a.clock_out) order by s.name)
    from public.staff s
    left join lateral (select clock_in, clock_out from public.attendance x where x.staff_id = s.id
                        and (x.work_date = d or (x.work_date = d - 1 and x.clock_out is null and x.clock_in > now() - interval '16 hours'))
                        order by x.work_date desc limit 1) a on true
   where s.is_active and s.role <> 'owner'), '[]'::jsonb);
end $$;
revoke all on function public.pos_punch_board() from public, anon;
grant execute on function public.pos_punch_board() to authenticated;

-- 收銀：打卡（p_kind＝in／out）
create or replace function public.pos_punch(p_staff uuid, p_pin text, p_kind text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare pp public.staff_punch_pins; s public.staff; a public.attendance; d date := (now() at time zone 'Asia/Taipei')::date;
begin
  if not public.is_pos_user() then raise exception '這個帳號沒有開收銀權限' using errcode = '42501'; end if;
  if p_kind not in ('in','out') then raise exception '打卡種類不對'; end if;
  select * into s from public.staff where id = p_staff and is_active and role <> 'owner';
  if not found then raise exception '找不到這位員工'; end if;
  select * into pp from public.staff_punch_pins where staff_id = p_staff for update;
  if not found then raise exception '%還沒設定打卡密碼：請先在手機「我的」設定', s.name; end if;
  if pp.locked_until is not null and pp.locked_until > now() then
    raise exception '密碼錯太多次，請 % 分鐘後再試，或用手機打卡', ceil(extract(epoch from pp.locked_until - now()) / 60);
  end if;
  if crypt(coalesce(p_pin, ''), pp.pin_hash) <> pp.pin_hash then
    -- 不能用 raise（會把失敗次數一起復原），改回傳錯誤
    update public.staff_punch_pins set fails = fails + 1,
           locked_until = case when fails + 1 >= 5 then now() + interval '10 minutes' end where staff_id = p_staff
    returning * into pp;
    return jsonb_build_object('error', case when pp.locked_until is not null then '密碼錯 5 次，鎖 10 分鐘；可以先用手機打卡' else '密碼不對（還可以試 ' || (5 - pp.fails) || ' 次）' end);
  end if;
  update public.staff_punch_pins set fails = 0, locked_until = null where staff_id = p_staff;

  if p_kind = 'in' then
    select * into a from public.attendance where staff_id = p_staff and work_date = d;
    if found and a.clock_in is not null then raise exception '%今天已經打過上班卡（%）', s.name, to_char(a.clock_in at time zone 'Asia/Taipei', 'HH24:MI'); end if;
    if found then update public.attendance set clock_in = now(), source = 'pos' where id = a.id returning * into a;
    else insert into public.attendance (staff_id, work_date, clock_in, source) values (p_staff, d, now(), 'pos') returning * into a; end if;
  else
    -- 下班：今天的，或昨天還沒下班的（跨夜）
    select * into a from public.attendance where staff_id = p_staff and clock_out is null and clock_in is not null
       and (work_date = d or (work_date = d - 1 and clock_in > now() - interval '16 hours'))
     order by work_date desc limit 1;
    if not found then
      if exists (select 1 from public.attendance where staff_id = p_staff and work_date = d and clock_out is not null) then raise exception '%今天已經打過下班卡', s.name; end if;
      raise exception '%今天還沒打上班卡', s.name;
    end if;
    update public.attendance set clock_out = now(), source = coalesce(source, 'pos') where id = a.id returning * into a;
  end if;
  return jsonb_build_object('name', s.name, 'kind', p_kind, 'at', case when p_kind = 'in' then a.clock_in else a.clock_out end);
end $$;
revoke all on function public.pos_punch(uuid, text, text) from public, anon;
grant execute on function public.pos_punch(uuid, text, text) to authenticated;
