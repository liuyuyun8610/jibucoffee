-- 在 Supabase SQL Editor 執行（jibucoffee 專案 ntmvivvhdapbckljevck）
-- 臨時排班（2026-12-06）：突然請人來上班時，在收銀 iPad「打卡」頁直接幫他排今天的班，班表上標「臨時排班」。
--   只能排今天、一人一天一班；排好就能用 iPad 打卡。需先跑過 db/20、db/84。可重複執行。
create or replace function public.pos_staff_options()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_pos_user() then raise exception '這個帳號沒有開收銀權限' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name) order by s.name)
    from public.staff s where s.is_active and s.role <> 'owner'
     and not exists (select 1 from public.shifts x where x.staff_id = s.id and x.work_date = (now() at time zone 'Asia/Taipei')::date)), '[]'::jsonb);
end $$;
revoke all on function public.pos_staff_options() from public, anon;
grant execute on function public.pos_staff_options() to authenticated;

create or replace function public.pos_temp_shift(p_staff uuid, p_start text, p_end text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; d date := (now() at time zone 'Asia/Taipei')::date;
begin
  if not public.is_pos_user() then raise exception '這個帳號沒有開收銀權限' using errcode = '42501'; end if;
  if p_start !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or p_end !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception '時間格式不對'; end if;
  if p_start = p_end then raise exception '上班和下班時間一樣'; end if;
  select * into s from public.staff where id = p_staff and is_active and role <> 'owner';
  if not found then raise exception '找不到這位員工'; end if;
  if exists (select 1 from public.shifts where staff_id = p_staff and work_date = d) then raise exception '%今天已經有排班了', s.name; end if;
  insert into public.shifts (staff_id, work_date, start_time, end_time, note) values (p_staff, d, p_start, p_end, '臨時排班（iPad）');
  return jsonb_build_object('name', s.name, 'shift', p_start || '–' || p_end);
end $$;
revoke all on function public.pos_temp_shift(uuid, text, text) from public, anon;
grant execute on function public.pos_temp_shift(uuid, text, text) to authenticated;
