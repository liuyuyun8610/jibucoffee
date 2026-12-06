// 一坨咖啡 — 收銀 LINE Pay 掃碼收款（2026-12-06）
// 收銀 App 掃客人 LINE Pay「付款碼」(oneTimeKey) → 這裡呼叫 LINE Pay Offline API v4 扣款 → 成功才記成已結帳。
// action=refund（2026-12-06）：老闆對 LINE Pay 收的單全額退款 → 成功才作廢（db/69）。
// 部署：supabase functions deploy linepay-pay --project-ref ntmvivvhdapbckljevck
// 需要的 secrets（使用者自己設定，不寫進 repo）：
//   LINEPAY_CHANNEL_ID、LINEPAY_CHANNEL_SECRET（LINE Pay 商家後台 → 管理付款連結 → 線下 API 的 Channel）
//   LINEPAY_SANDBOX＝1 時打測試環境 sandbox-api-pay.line.me；正式上線拿掉或設 0
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } });

// LINE Pay 常見錯誤碼 → 店員看得懂的話
const LP_MSG: Record<string, string> = {
  '1133': '付款碼無效或過期，請客人重新打開付款碼',
  '1145': '這筆付款還在處理中，請稍等再查',
  '1150': '找不到交易紀錄',
  '1155': '客人的付款碼已用過，請重新產生',
  '1172': '這張單已經送過 LINE Pay（重複單號）',
  '1198': '重複送出，請稍等再試',
  '1104': '商家尚未在 LINE Pay 註冊這個 Channel',
  '1106': 'LINE Pay 驗證失敗（Channel ID／Secret 不對）',
  '1124': '金額有問題',
  '1141': '客人 LINE Pay 餘額或卡片無法付款',
  '1999': 'LINE Pay 暫時無法處理，請再試一次',
  '1164': '退款金額超過原付款金額',
  '1165': '這筆已經退過款了',
  '1179': '這筆交易狀態不能退款',
};

async function sign(secret: string, msg: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(msg));
  return btoa(String.fromCharCode(...new Uint8Array(sig)));
}

// transactionId 是 19 位整數，JSON.parse 會失準 → 先把它改成字串再 parse
const parseLp = (txt: string) => JSON.parse(txt.replace(/"transactionId"\s*:\s*(\d+)/g, '"transactionId":"$1"').replace(/"refundTransactionId"\s*:\s*(\d+)/g, '"refundTransactionId":"$1"'));

async function lpCall(method: 'GET' | 'POST', path: string, body: unknown, timeoutMs: number) {
  const id = Deno.env.get('LINEPAY_CHANNEL_ID')!, secret = Deno.env.get('LINEPAY_CHANNEL_SECRET')!;
  const host = Deno.env.get('LINEPAY_SANDBOX') === '1' ? 'https://sandbox-api-pay.line.me' : 'https://api-pay.line.me';
  const nonce = crypto.randomUUID();
  const bodyStr = method === 'POST' ? JSON.stringify(body ?? {}) : '';
  const auth = await sign(secret, secret + path + bodyStr + nonce);
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(host + path, {
      method, signal: ctl.signal,
      headers: { 'Content-Type': 'application/json', 'X-LINE-ChannelId': id, 'X-LINE-Authorization-Nonce': nonce, 'X-LINE-Authorization': auth },
      body: method === 'POST' ? bodyStr : undefined,
    });
    return parseLp(await r.text());
  } finally { clearTimeout(t); }
}

// 全額退款：只限老闆；單要是 LINE Pay 掃碼收的、還沒退過
async function refund(admin: any, uid: string, caller: any, b: any) {
  if (caller.role !== 'owner') return json({ error: '只有老闆可以退款' }, 403);
  const orderId = String(b.order_id || ''), reason = String(b.reason || '').trim().slice(0, 100);
  if (!/^[0-9a-f-]{36}$/i.test(orderId)) return json({ error: '參數不正確' }, 400);
  if (!reason) return json({ error: '請填退款原因' }, 400);
  const { data: o } = await admin.from('pos_orders').select('id,status,pay_method,total,linepay_order_id,linepay_txn,linepay_refund_txn').eq('id', orderId).maybeSingle();
  if (!o) return json({ error: '找不到這張單' }, 404);
  if (o.linepay_refund_txn) return json({ error: '這張單已經退過款了' }, 400);
  // AA／分次收款：把每一筆 LINE Pay 分次款各自退掉，再作廢（現金、轉帳的部分要店員自己退給客人）
  const { data: parts } = await admin.from('pos_payments').select('id,method,amount,linepay_order_id,refunded_at').eq('order_id', orderId);
  if ((parts || []).length) {
    const lps = parts.filter((p: any) => p.method === 'linepay' && !p.refunded_at);
    for (const p of lps) {
      let r: any = null;
      try { r = await lpCall('POST', `/v4/payments/orders/${encodeURIComponent(p.linepay_order_id)}/refund`, {}, 25000); } catch (_) { /* 逾時 */ }
      if (!r || r.returnCode === '1165') {
        const chk = await lpCall('GET', `/v4/payments/orders/${encodeURIComponent(p.linepay_order_id)}/check`, null, 25000).catch(() => null);
        if (chk?.returnCode === '0000' && (chk.info?.status === 'REFUND' || chk.info?.status === 'CANCEL')) r = { returnCode: '0000', info: { refundTransactionId: 'checked' } };
        else if (!r) return json({ error: `LINE Pay 沒有回應（$${p.amount} 那筆），請稍後再按一次退款（不會重複退）` }, 504);
      }
      if (r.returnCode !== '0000') return json({ error: `$${p.amount} 那筆退款失敗：${LP_MSG[String(r.returnCode)] || r.returnCode}` }, 400);
      await admin.rpc('pos_payment_refunded', { p_payment: p.id, p_refund_txn: String(r.info?.refundTransactionId || '') });
    }
    const cashBack = parts.filter((p: any) => p.method !== 'linepay' && !p.refunded_at).reduce((a: number, p: any) => a + p.amount, 0);
    const { data: done, error } = await admin.rpc('pos_linepay_refunded', { p_order: orderId, p_staff: uid, p_refund_txn: 'AA', p_reason: reason });
    if (error) return json({ error: `LINE Pay 已退款，但作廢失敗：${error.message}` }, 500);
    return json({ ...done, refunded_linepay: lps.reduce((a: number, p: any) => a + p.amount, 0), cash_back: cashBack });
  }
  if (o.status !== 'paid' || o.pay_method !== 'linepay' || !o.linepay_order_id || !o.linepay_txn) return json({ error: '這張不是 LINE Pay 掃碼收款的單，不能從這裡退' }, 400);
  const path = `/v4/payments/orders/${encodeURIComponent(o.linepay_order_id)}/refund`;
  let res: any = null;
  try { res = await lpCall('POST', path, {}, 25000); } catch (_) { /* 逾時：查狀態 */ }
  if (!res || res.returnCode === '1165') {
    // 不確定或已退過：查一次訂單狀態，確定已退款才作廢
    const chk = await lpCall('GET', `/v4/payments/orders/${encodeURIComponent(o.linepay_order_id)}/check`, null, 25000).catch(() => null);
    const st = chk?.info?.status;
    if (chk?.returnCode === '0000' && (st === 'REFUND' || st === 'CANCEL')) res = { returnCode: '0000', info: { refundTransactionId: 'checked-' + st } };
    else if (!res) return json({ error: 'LINE Pay 沒有回應，不確定有沒有退成功。請稍後再按一次退款（不會重複退）' }, 504);
  }
  if (res.returnCode !== '0000') {
    const c = String(res.returnCode || '');
    return json({ error: LP_MSG[c] || `LINE Pay 退款失敗（${c} ${res.returnMessage || ''}）`, code: c }, 400);
  }
  const txn = String(res.info?.refundTransactionId || '');
  const { data: done, error } = await admin.rpc('pos_linepay_refunded', { p_order: orderId, p_staff: uid, p_refund_txn: txn, p_reason: reason });
  if (error) return json({ error: `LINE Pay 已退款，但作廢失敗：${error.message}（退款交易 ${txn}）` }, 500);
  return json({ ...done, refund_txn: txn });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    if (!Deno.env.get('LINEPAY_CHANNEL_ID') || !Deno.env.get('LINEPAY_CHANNEL_SECRET')) return json({ error: 'LINE Pay 還沒設定好（缺 Channel ID／Secret）' }, 400);
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { autoRefreshToken: false, persistSession: false } });
    const token = (req.headers.get('Authorization') || '').replace('Bearer ', '');
    if (!token) return json({ error: '未授權' }, 401);
    const { data: { user } } = await admin.auth.getUser(token);
    if (!user) return json({ error: '未授權' }, 401);
    const { data: caller } = await admin.from('staff').select('is_active,can_pos,role').eq('id', user.id).maybeSingle();
    if (!caller || caller.is_active === false || !caller.can_pos) return json({ error: '這個帳號沒有收銀權限' }, 403);

    const b = await req.json();
    if (b.action === 'refund') return await refund(admin, user.id, caller, b);
    const orderId = String(b.order_id || ''), key = String(b.one_time_key || '').replace(/\D/g, ''), client = String(b.client_uuid || '');
    const carrier = b.carrier ? String(b.carrier).toUpperCase() : null;
    const buyerBan = /^[0-9]{8}$/.test(String(b.buyer_ban || '')) ? String(b.buyer_ban) : null;
    const npoban = /^[0-9]{3,7}$/.test(String(b.npoban || '')) ? String(b.npoban) : null;
    if (!/^[0-9a-f-]{36}$/i.test(orderId) || !/^[0-9a-f-]{36}$/i.test(client)) return json({ error: '參數不正確' }, 400);
    if (key.length < 12 || key.length > 20) return json({ error: '付款碼不對，請重新掃描客人的 LINE Pay 付款碼' }, 400);

    // 1) 重算金額、記下這次的 LINE Pay orderId（每次掃碼都換新的，避免重複單號）
    const lpOrder = `JIBU-${orderId.slice(0, 8)}-${Date.now()}`;
    // AA／分次收款（db/91）：有帶 part_amount 就只扣這個人的部分
    const part = b.part_amount != null ? Math.round(Number(b.part_amount)) : null;
    const { data: prep, error: pe } = part != null
      ? await admin.rpc('pos_linepay_prepare_part', { p_order: orderId, p_amount: part })
      : await admin.rpc('pos_linepay_prepare', { p_order: orderId, p_lp_order: lpOrder });
    if (pe) return json({ error: pe.message }, 400);
    const amount = part != null ? part : Number(prep.total);

    // 2) 扣款（官方建議讀取逾時至少 40 秒）；逾時就查狀態
    let res: any = null, timedOut = false;
    try {
      res = await lpCall('POST', '/v4/payments/oneTimeKeys/pay', {
        amount, currency: 'TWD', oneTimeKey: key, orderId: lpOrder,
        packages: [{ id: 'pkg-1', amount, name: '一坨咖啡', products: [{ name: `一坨咖啡 ${prep.ticket_no} 號`, quantity: 1, price: amount }] }],
        options: { extra: { branchName: '一坨咖啡' } },
      }, 45000);
    } catch (_) { timedOut = true; }
    if (timedOut || res?.returnCode === '1145') {
      const chk = await lpCall('GET', `/v4/payments/orders/${encodeURIComponent(lpOrder)}/check`, null, 25000).catch(() => null);
      if (chk?.returnCode === '0000' && chk.info?.status === 'COMPLETE') res = chk;
      else return json({ error: 'LINE Pay 沒有回應，不確定有沒有扣款。請客人看 LINE Pay 交易紀錄，有扣款請截圖給老闆處理', lp_order: lpOrder }, 504);
    }
    if (res?.returnCode !== '0000') {
      const c = String(res?.returnCode || '');
      return json({ error: LP_MSG[c] || `LINE Pay 付款失敗（${c} ${res?.returnMessage || ''}）`, code: c }, 400);
    }
    const info = res.info || {};
    const paid = (info.payInfo || []).reduce((a: number, p: any) => a + Number(p.amount || 0), 0);
    if (paid && paid !== amount) {
      // 金額對不上：官方要求退款
      await lpCall('POST', `/v4/payments/orders/${encodeURIComponent(lpOrder)}/refund`, {}, 25000).catch(() => null);
      return json({ error: `LINE Pay 扣款金額 ${paid} 與應收 ${amount} 不符，已自動退款` }, 400);
    }

    // 3) 記成已結帳
    const { data: done, error: se } = part != null
      ? await admin.rpc('pos_linepay_settle_part', { p_client: client, p_order: orderId, p_staff: user.id, p_txn: String(info.transactionId || ''), p_amount: amount, p_lp_order: lpOrder, p_carrier: carrier, p_buyer_ban: buyerBan, p_npoban: npoban })
      : await admin.rpc('pos_linepay_settle', { p_client: client, p_order: orderId, p_staff: user.id, p_txn: String(info.transactionId || ''), p_amount: amount, p_carrier: carrier, p_buyer_ban: buyerBan, p_npoban: npoban });
    if (se) return json({ error: `LINE Pay 已扣款，但記帳失敗：${se.message}。請截圖給老闆（交易 ${info.transactionId}）`, txn: String(info.transactionId || '') }, 500);
    return json({ ...done, txn: String(info.transactionId || '') });
  } catch (e) {
    return json({ error: (e as Error).message || '發生錯誤' }, 500);
  }
});
