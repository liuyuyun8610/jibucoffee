-- 在 Supabase SQL Editor 執行（jibucoffee 專案 ntmvivvhdapbckljevck）
-- 營業報表 AI 分析（2026-12-06）：
--   sales_ai_digest()：把 iCHEF 匯入＋自建收銀的營業資料整理成一包摘要（每月、星期、時段、內用外帶、品項、短溢），
--                      給 /api/sales-analyze 餵 AI。只有老闆能呼叫（security invoker＋各表 RLS 只給 owner）。
--   ai_analyses 加 kind：'pnl'＝損益 AI 分析（原本的）、'sales'＝營業 AI 分析，兩邊紀錄分開列。
-- 需先跑過 db/47、db/62、db/93、db/94。可重複執行。
alter table public.ai_analyses add column if not exists kind text not null default 'pnl';

create or replace function public.sales_ai_digest()
returns jsonb language sql stable security invoker set search_path = public as $$
with d as (select * from ichef_daily),
pos_days as (   -- 自建收銀：iCHEF 沒有資料的日子才算（並行期以 iCHEF 為準）
  select o.business_date as day, sum(o.total)::int as revenue, count(*)::int as orders
  from pos_orders o where o.status = 'paid' and not exists (select 1 from ichef_daily x where x.day = o.business_date and x.revenue > 0)
  group by 1),
alld as (
  select day, revenue, discount, guests, pay_cash, pay_linepay, pay_other, short_amount, 'iCHEF' as src from d
  union all select day, revenue, 0, orders, null, null, null, null, '自建收銀' from pos_days),
ord as (select (at at time zone 'Asia/Taipei') as t, total, service, people, payments from ichef_orders where not cancelled)
select jsonb_build_object(
  '資料期間', (select jsonb_build_object('起', min(day), '迄', max(day)) from alld where revenue > 0),
  '每月', (select jsonb_agg(m order by m->>'月') from (
      select jsonb_build_object('月', to_char(day, 'YYYY-MM'), '營業額', sum(revenue), '折扣', sum(discount), '來客', sum(guests),
        '營業日', count(*) filter (where revenue > 0), '日均', round(sum(revenue)::numeric / nullif(count(*) filter (where revenue > 0), 0)),
        '客單價', round(sum(revenue)::numeric / nullif(sum(guests), 0)),
        '現金', sum(pay_cash), 'LINE Pay', sum(pay_linepay), '其他付款', sum(pay_other), '短溢合計', sum(short_amount)) m
      from alld group by to_char(day, 'YYYY-MM')) x),
  '星期平均', (select jsonb_agg(w order by w->>'年', (w->>'星期序')::int) from (
      select jsonb_build_object('年', extract(year from day)::int, '星期序', extract(isodow from day)::int,
        '星期', (array['一','二','三','四','五','六','日'])[extract(isodow from day)::int],
        '平均營業額', round(avg(revenue)), '平均來客', round(avg(guests), 1), '營業天數', count(*)) w
      from alld where revenue > 0 group by extract(year from day), extract(isodow from day)) x),
  '最近60天每日', (select jsonb_agg(jsonb_build_object('日', day, '星期', (array['一','二','三','四','五','六','日'])[extract(isodow from day)::int], '營業額', revenue, '來客', guests, '來源', src) order by day)
      from alld where day > (select max(day) from alld) - 60),
  '時段（每小時，iCHEF 結帳時間）', (select jsonb_agg(h order by h->>'年', (h->>'時')::int) from (
      select jsonb_build_object('年', extract(year from t)::int, '時', extract(hour from t)::int, '單數', count(*), '營業額', sum(total), '平均單價', round(avg(total))) h
      from ord group by extract(year from t), extract(hour from t)) x),
  '內用外帶（每月）', (select jsonb_agg(s order by s->>'月') from (
      select jsonb_build_object('月', to_char(t, 'YYYY-MM'), '內用單', count(*) filter (where service = '內用'), '外帶單', count(*) filter (where service = '外帶'),
        '內用營業額', sum(total) filter (where service = '內用'), '外帶營業額', sum(total) filter (where service = '外帶'),
        '內用平均人數', round(avg(people) filter (where service = '內用'), 2)) s
      from ord group by to_char(t, 'YYYY-MM')) x),
  '單筆金額分布', (select jsonb_agg(b order by (b->>'序')::int) from (
      select jsonb_build_object('序', k, '區間', lbl, '單數', count(*), '營業額', sum(total)) b from (
        select total, case when total < 150 then 1 when total < 300 then 2 when total < 500 then 3 when total < 1000 then 4 when total < 3000 then 5 else 6 end k,
          case when total < 150 then '<150' when total < 300 then '150–299' when total < 500 then '300–499' when total < 1000 then '500–999' when total < 3000 then '1000–2999' else '3000 以上' end lbl from ord) z
      group by k, lbl) x),
  '品項（每年前 40）', (select jsonb_agg(i order by i->>'年', (i->>'份數')::int desc) from (
      select jsonb_build_object('年', y, '品項', item, '分類', cat, '份數', q, '金額', a) i from (
        select extract(year from day)::int y, item, max(category) cat, sum(qty)::int q, sum(amount)::int a,
          row_number() over (partition by extract(year from day)::int order by sum(qty) desc) rn
        from ichef_item_daily where item not like '%服務費%' group by extract(year from day)::int, item) z where rn <= 40) x),
  '分類（每月）', (select jsonb_agg(c order by c->>'月', c->>'分類') from (
      select jsonb_build_object('月', to_char(day, 'YYYY-MM'), '分類', coalesce(category, '未分類'), '份數', sum(qty), '金額', sum(amount)) c
      from ichef_item_daily where item not like '%服務費%' group by to_char(day, 'YYYY-MM'), coalesce(category, '未分類')) x),
  '熱門品項每月份數（近 12 個月前 20 名）', (select jsonb_agg(p order by p->>'品項', p->>'月') from (
      select jsonb_build_object('品項', item, '月', to_char(day, 'YYYY-MM'), '份數', sum(qty)) p
      from ichef_item_daily where day > (select max(day) from ichef_item_daily) - 365 and item in (
        select item from ichef_item_daily where day > (select max(day) from ichef_item_daily) - 365 and item not like '%服務費%' group by item order by sum(qty) desc limit 20)
      group by item, to_char(day, 'YYYY-MM')) x),
  '關帳短溢', (select jsonb_build_object('關帳次數', count(*), '有短溢次數', count(*) filter (where short <> 0),
        '一般短溢合計（單次 ±3000 以內）', sum(short) filter (where abs(short) <= 3000),
        '大額短溢（單次超過 ±3000，多半是大額單記成現金實際走匯款）', (select jsonb_agg(jsonb_build_object('日', (at at time zone 'Asia/Taipei')::date, '關帳金額', total, '短溢', short) order by at)
           from ichef_closes where kind = 'daily' and abs(short) > 3000))
      from ichef_closes where kind = 'daily')
);
$$;
revoke all on function public.sales_ai_digest() from public, anon;
grant execute on function public.sales_ai_digest() to authenticated;
