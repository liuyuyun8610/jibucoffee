// 一坨咖啡 — 電子發票（光貿 Amego，2026-12-06）
// 收銀結帳後呼叫：action=issue 開立（同一張單只會開一次）、action=void 作廢（作廢單／LINE Pay 退款時）。
// action=tracks（只限老闆）：查光貿的字軌（財政部配給／給光貿／使用中），後台「電子發票」字軌對照頁用（db/88）。
// 部署：supabase functions deploy einvoice --project-ref ntmvivvhdapbckljevck
// secrets（使用者自己設定，不寫進 repo）：AMEGO_TAX_ID（店家統編）、AMEGO_APP_KEY（光貿給的 App Key）
//   沒設定時自動用光貿公開的「測試公司」開（不是真的發票，is_test=true），方便先測整套流程。
// API 文件：https://invoice.amego.tw/api_doc/ ；簽名＝md5(data JSON 字串 + time + App Key)，表單格式送出
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { crypto as stdCrypto } from 'https://deno.land/std@0.224.0/crypto/mod.ts';
import { encodeHex } from 'https://deno.land/std@0.224.0/encoding/hex.ts';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } });
const API = 'https://invoice-api.amego.tw';
const TEST = { ban: '12345678', key: 'sHeq7t8G1wiQvhAuIM27' };   // 光貿公開測試公司（文件上公開的）

function creds() {
  const ban = Deno.env.get('AMEGO_TAX_ID'), key = Deno.env.get('AMEGO_APP_KEY');
  return ban && key ? { ban, key, test: false } : { ...TEST, test: true };
}
async function md5(s: string) { return encodeHex(await stdCrypto.subtle.digest('MD5', new TextEncoder().encode(s))); }
async function amego(path: string, payload: unknown, timeoutMs = 20000) {
  const c = creds(), data = JSON.stringify(payload), time = Math.floor(Date.now() / 1000);
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(API + path, { method: 'POST', signal: ctl.signal, headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ invoice: c.ban, data, time: String(time), sign: await md5(data + time + c.key) }) });
    return await r.json();
  } finally { clearTimeout(t); }
}
const PAD = (n: number) => String(n);

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { autoRefreshToken: false, persistSession: false } });
    const token = (req.headers.get('Authorization') || '').replace('Bearer ', '');
    const { data: { user } } = token ? await admin.auth.getUser(token) : { data: { user: null } };
    if (!user) return json({ error: '未授權' }, 401);
    const { data: caller } = await admin.from('staff').select('is_active,can_pos,role').eq('id', user.id).maybeSingle();
    if (!caller || caller.is_active === false || !caller.can_pos) return json({ error: '這個帳號沒有收銀權限' }, 403);

    const b = await req.json(), orderId = String(b.order_id || '');
    if (b.action === 'tracks') {
      if (caller.role !== 'owner') return json({ error: '只有老闆可以看' }, 403);
      const y = Number(b.year), p = Number(b.period);
      if (!(y >= 2020 && y <= 2100) || !(p >= 0 && p <= 5)) return json({ error: '年份或期別不對' }, 400);
      const r = await amego('/json/track_all', { Year: y, Period: p });
      if (r?.code !== 0) return json({ error: `光貿查詢失敗：${r?.msg || r?.code}` }, 400);
      return json({ data: r.data || [], is_test: creds().test, seller_ban: creds().ban });
    }
    if (!/^[0-9a-f-]{36}$/i.test(orderId)) return json({ error: '參數不正確' }, 400);
    const c = creds();
    const { data: inv } = await admin.from('pos_invoices').select('*').eq('order_id', orderId).maybeSingle();

    // ── 作廢 ──
    if (b.action === 'void') {
      if (!inv || inv.status !== 'issued') return json({ ok: true, skipped: true });
      const reason = String(b.reason || '作廢').slice(0, 20);
      const r = await amego('/json/f0501', [{ CancelInvoiceNumber: inv.invoice_number, CancelReason: reason }]);
      if (r?.code !== 0) return json({ error: `發票作廢失敗：${r?.msg || r?.code}（發票 ${inv.invoice_number}）` }, 400);
      await admin.from('pos_invoices').update({ status: 'void', void_reason: reason, void_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('order_id', orderId);
      return json({ ok: true, invoice_number: inv.invoice_number });
    }

    // ── 這張不開發票（結帳時手動關掉，後台有開「結帳時可手動開關」才用得到）──
    if (b.action === 'skip') {
      if (inv && inv.status === 'issued') return json({ error: '這張已經開過發票了' }, 400);
      await admin.from('pos_orders').update({ no_invoice: true }).eq('id', orderId);
      return json({ ok: true, skipped: true });
    }

    // ── 開立（已開過就直接回傳）──
    if (inv && inv.status === 'issued') return json({ ...inv, dup: true });
    const { data: cfg } = await admin.from('einvoice_settings').select('enabled').eq('id', 1).maybeSingle();
    if (cfg && cfg.enabled === false) return json({ ok: true, skipped: true, reason: '後台已停用電子發票' });
    const { data: o } = await admin.from('pos_orders').select('id,status,total,discount,ticket_no,carrier,buyer_ban,npoban,no_invoice').eq('id', orderId).maybeSingle();
    if (!o) return json({ error: '找不到這張單' }, 404);
    if (o.no_invoice && !b.force) return json({ ok: true, skipped: true, reason: '這張結帳時選了不開發票' });
    if (o.status !== 'paid') return json({ error: '這張單還沒結帳，不能開發票' }, 400);
    if (!(o.total > 0)) return json({ error: '金額是 0，不用開發票' }, 400);
    const { data: items } = await admin.from('pos_order_items').select('product_id,name,mods,qty,unit_price,mods_price,line_total').eq('order_id', orderId).eq('voided', false).order('id');
    // 稅別（db/89，照 iCHEF「商品預設稅別與稅率」）：1 應稅、2 零稅、3 免稅；商品可各別設定時用商品自己的
    const { data: st } = await admin.from('einvoice_settings').select('tax_type,tax_rate,per_product').eq('id', 1).maybeSingle();
    const defType = st?.tax_type || 1, rate = Number(st?.tax_rate ?? 0.05);
    const pids = [...new Set((items || []).map((i: any) => i.product_id).filter(Boolean))];
    const { data: prods } = pids.length && st?.per_product ? await admin.from('pos_products').select('id,tax_type').in('id', pids) : { data: [] };
    const typeOf = (pid: number) => (st?.per_product && (prods || []).find((p: any) => p.id === pid)?.tax_type) || defType;
    const lines = (items || []).map((i: any) => ({
      Description: (i.name + ((i.mods || []).length ? '（' + i.mods.map((m: any) => m.name).join('、') + '）' : '')).slice(0, 256),
      Quantity: PAD(i.qty), UnitPrice: PAD(i.unit_price + i.mods_price), Amount: PAD(i.line_total), TaxType: String(typeOf(i.product_id)),
    }));
    if (o.discount) lines.push({ Description: '折扣', Quantity: '1', UnitPrice: PAD(-o.discount), Amount: PAD(-o.discount), TaxType: String(defType) });
    const sum = (t: number) => lines.filter(l => l.TaxType === String(t)).reduce((a, l) => a + Number(l.Amount), 0);
    const s1 = sum(1), s2 = sum(2), s3 = sum(3);
    if (s2) return json({ error: '這張單有「零稅率」商品，零稅率發票要填通關資料，收銀不支援；請到後台把稅別改回應稅或免稅' }, 400);
    const types = [s1 && 1, s3 && 3].filter(Boolean) as number[];
    const ban = o.buyer_ban || '';
    const sales = ban ? Math.round(s1 / (1 + rate)) : s1, tax = ban ? s1 - sales : 0;   // 打統編才把應稅的部分分出稅額（含稅價）
    const payload: Record<string, unknown> = {
      OrderId: orderId, BuyerIdentifier: ban || '0000000000', BuyerName: ban || '客人',
      BuyerAddress: '', BuyerTelephoneNumber: '', BuyerEmailAddress: '', MainRemark: '',
      CarrierType: o.carrier ? '3J0002' : '', CarrierId1: o.carrier || '', CarrierId2: o.carrier || '', NPOBAN: o.npoban || '',
      ProductItem: lines, SalesAmount: PAD(sales), FreeTaxSalesAmount: PAD(s3), ZeroTaxSalesAmount: '0',
      TaxType: types.length > 1 ? '9' : String(types[0] || defType), TaxRate: String(types.includes(1) ? rate : 0), TaxAmount: PAD(tax), TotalAmount: PAD(o.total), DetailVat: 1,
    };
    let r: any = null;
    try { r = await amego('/json/f0401', payload); }
    catch (_) {
      // 逾時：查一次看有沒有開成功
      const q = await amego('/json/invoice_query', { type: 'order', order_id: orderId }).catch(() => null);
      if (q?.code === 0 && q.data?.invoice_number) r = { code: 0, invoice_number: q.data.invoice_number, invoice_time: q.data.invoice_date ? undefined : undefined, random_number: q.data.random_number, recovered: true };
    }
    const base = { order_id: orderId, seller_ban: c.ban, buyer_ban: ban || null, carrier: o.carrier, npoban: o.npoban, amount: o.total, is_test: c.test, updated_at: new Date().toISOString() };
    if (r?.code !== 0) {
      const msg = r ? `${r.msg || '開立失敗'}（${r.code}）` : '光貿沒有回應';
      await admin.from('pos_invoices').upsert({ ...base, status: 'error', error: msg });
      return json({ error: '發票沒有開成功：' + msg }, 400);
    }
    const row = { ...base, status: 'issued', error: null, invoice_number: r.invoice_number,
      invoice_time: r.invoice_time ? new Date(r.invoice_time * 1000).toISOString() : new Date().toISOString(),
      random_number: r.random_number, barcode: r.barcode || null, qrcode_left: r.qrcode_left ?? null, qrcode_right: r.qrcode_right ?? null };
    // 字軌對照：號碼落在 iCHEF（或其他系統）那段 → 標警告，收銀會跳紅字
    const no = String(r.invoice_number || ''), code = no.slice(0, 2), num = no.slice(2);
    const td = new Date(Date.now() + 8 * 3600e3), yy = td.getUTCFullYear(), pp = Math.floor(td.getUTCMonth() / 2);
    const { data: others } = await admin.from('einvoice_track_others').select('code,start_no,end_no,who').eq('year', yy).eq('period', pp).eq('code', code);
    const hit = (others || []).find((t: any) => num >= t.start_no && num <= t.end_no);
    (row as any).warn = hit ? `發票號碼 ${no} 落在 ${hit.who} 的字軌範圍（${hit.code}${hit.start_no}–${hit.end_no}），可能重號！請立刻檢查字軌設定` : null;
    await admin.from('pos_invoices').upsert(row);
    return json({ ...row, dup: false });
  } catch (e) {
    return json({ error: (e as Error).message || '發生錯誤' }, 500);
  }
});
