-- 在 Supabase SQL Editor 執行（jibucoffee 專案 ntmvivvhdapbckljevck）
-- iPad 臨時排班可以自己填名字（2026-12-06）：偶爾來的人不用建員工帳號，直接寫進原本的「臨時PT」（temp_pt_shifts，db/41），
--   薪資、班表照原本臨時PT的算法。iPad 打卡頁也列出今天的臨時PT，可在 iPad 打卡。需先跑過 db/41、db/83、db/85。可重複執行。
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
     and (sh.staff_id is not null or (a.clock_in is not null and a.clock_out is null))), '[]'::jsonb)
  || coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'temp', true,
       'shift', case when t.start_time is not null then t.start_time || '–' || coalesce(t.end_time, '') end,
       'clock_in', t.clock_in, 'clock_out', t.clock_out) order by t.start_time nulls last, t.name)
     from public.temp_pt_shifts t where t.work_date = d), '[]'::jsonb);
end $$;


-- iPad 幫臨時PT排今天的班（自己填名字）
create or replace function public.pos_temp_pt(p_name text, p_start text, p_end text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_name text := trim(coalesce(p_name, '')); d date := (now() at time zone 'Asia/Taipei')::date; v_id uuid;
begin
  if not public.is_pos_user() then raise exception '這個帳號沒有開收銀權限' using errcode = '42501'; end if;
  if v_name = '' or length(v_name) > 20 then raise exception '請填名字（20 字以內）'; end if;
  if p_start !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or p_end !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception '時間格式不對'; end if;
  if exists (select 1 from public.temp_pt_shifts where work_date = d and name = v_name) then raise exception '%今天已經有排班了', v_name; end if;
  insert into public.temp_pt_shifts (work_date, name, start_time, end_time, note) values (d, v_name, p_start, p_end, '臨時排班（iPad）') returning id into v_id;
  return jsonb_build_object('id', v_id, 'name', v_name, 'shift', p_start || '–' || p_end);
end $$;
revoke all on function public.pos_temp_pt(text, text, text) from public, anon;
grant execute on function public.pos_temp_pt(text, text, text) to authenticated;

-- iPad 幫臨時PT打卡
create or replace function public.pos_punch_pt(p_id uuid, p_kind text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t public.temp_pt_shifts;
begin
  if not public.is_pos_user() then raise exception '這個帳號沒有開收銀權限' using errcode = '42501'; end if;
  select * into t from public.temp_pt_shifts where id = p_id and work_date = (now() at time zone 'Asia/Taipei')::date for update;
  if not found then raise exception '找不到今天這筆臨時排班'; end if;
  if p_kind = 'in' then
    if t.clock_in is not null then raise exception '%已經打過上班卡', t.name; end if;
    update public.temp_pt_shifts set clock_in = now() where id = p_id returning * into t;
  elsif p_kind = 'out' then
    if t.clock_in is null then raise exception '%還沒打上班卡', t.name; end if;
    if t.clock_out is not null then raise exception '%已經打過下班卡', t.name; end if;
    update public.temp_pt_shifts set clock_out = now() where id = p_id returning * into t;
  else raise exception '打卡種類不對'; end if;
  return jsonb_build_object('name', t.name, 'kind', p_kind, 'at', case when p_kind = 'in' then t.clock_in else t.clock_out end);
end $$;
revoke all on function public.pos_punch_pt(uuid, text) from public, anon;
grant execute on function public.pos_punch_pt(uuid, text) to authenticated;
