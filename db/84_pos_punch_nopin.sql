-- 在 Supabase SQL Editor 執行（jibucoffee 專案 ntmvivvhdapbckljevck）
-- iPad 打卡不用密碼（2026-12-06，使用者要求）：今天有排班的人點自己的名字、按確認就打卡。
--   拿掉 db/82 的密碼版 pos_punch(uuid,text,text)；密碼表留著不用。需先跑過 db/83。可重複執行。
drop function if exists public.pos_punch(uuid, text, text);
create or replace function public.pos_punch(p_staff uuid, p_kind text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare s public.staff; a public.attendance; d date := (now() at time zone 'Asia/Taipei')::date;
begin
  if not public.is_pos_user() then raise exception '這個帳號沒有開收銀權限' using errcode = '42501'; end if;
  if p_kind not in ('in','out') then raise exception '打卡種類不對'; end if;
  select * into s from public.staff where id = p_staff and is_active and role <> 'owner';
  if not found then raise exception '找不到這位員工'; end if;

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
revoke all on function public.pos_punch(uuid, text) from public, anon;
grant execute on function public.pos_punch(uuid, text) to authenticated;
