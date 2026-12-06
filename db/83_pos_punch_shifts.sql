-- 在 Supabase SQL Editor 執行（jibucoffee 專案 ntmvivvhdapbckljevck）
-- 收銀打卡跟班表走（2026-12-06）：iPad 打卡只列今天有排班的人（顯示班別時間）；
--   已經上班還沒下班的（含跨夜）也會列出來讓他下班。iPad 上班打卡限今天有排班的人，沒排班請用手機。
-- 需先跑過 db/20、db/82。可重複執行。
create or replace function public.pos_punch_board()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare d date := (now() at time zone 'Asia/Taipei')::date;
begin
  if not public.is_pos_user() then raise exception '這個帳號沒有開收銀權限' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', s.id, 'name', s.name,
      'has_pin', exists (select 1 from public.staff_punch_pins p where p.staff_id = s.id),
      'shift', case when sh.staff_id is not null then sh.start_time || '–' || sh.end_time end,
      'clock_in', a.clock_in, 'clock_out', a.clock_out) order by sh.start_time nulls last, s.name)
    from public.staff s
    left join lateral (select staff_id, min(start_time) start_time, max(end_time) end_time from public.shifts x
                        where x.staff_id = s.id and x.work_date = d group by staff_id) sh on true
    left join lateral (select clock_in, clock_out from public.attendance x where x.staff_id = s.id
                        and (x.work_date = d or (x.work_date = d - 1 and x.clock_out is null and x.clock_in > now() - interval '16 hours'))
                        order by x.work_date desc limit 1) a on true
   where s.is_active and s.role <> 'owner'
     and (sh.staff_id is not null or (a.clock_in is not null and a.clock_out is null))), '[]'::jsonb);
end $$;

-- 上班打卡前檢查今天有沒有排班（其餘同 db/82）
create or replace function public.pos_punch_shift_guard(p_staff uuid)
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from public.shifts where staff_id = p_staff and work_date = (now() at time zone 'Asia/Taipei')::date) then
    raise exception '今天班表上沒有排你的班，iPad 不能打上班卡；臨時代班請用手機打卡，或請老闆先排班';
  end if;
end $$;
revoke all on function public.pos_punch_shift_guard(uuid) from public, anon, authenticated;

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
    perform public.pos_punch_shift_guard(p_staff);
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
