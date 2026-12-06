// 一坨咖啡 · 營業報表 AI 分析（Vercel Serverless Function，2026-12-06）
// 前端（營業報表頁）POST { token } 進來：
//   token = Supabase access token（驗證是 owner 本人，也用它呼叫 sales_ai_digest()，RLS 只給 owner）
// 資料在伺服器端用 sales_ai_digest() 整理（db/95），前端不用送數字。
// 模型：Claude Fable 5.2（目前最強的模型），effort high（官方對這個模型建議的起點；xhigh/max 可能超過 Vercel 免費方案 5 分鐘上限）。
// 回應用串流（一行一個 JSON）：{t:'think'} 思考中心跳、{t:'text',d} 文字、{t:'done',saved_id,usage}、{t:'error',error}
// 分析完自動存到 ai_analyses（kind='sales'），關掉視窗也不會丟。
// ANTHROPIC_API_KEY 只存在 Vercel 環境變數，永遠不落地前端。

import Anthropic from '@anthropic-ai/sdk';

const SB_URL = 'https://ntmvivvhdapbckljevck.supabase.co';
const SB_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im50bXZpdnZoZGFwYmNrbGpldmNrIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzk0MjQxMzQsImV4cCI6MjA5NTAwMDEzNH0._gbJVonrWzePykEsVZIQ0tyvqNQAFpQhA24JZXYBrHo';
const MODEL = 'claude-fable-5-2';

export const SYSTEM = `你是一位很懂台灣獨立咖啡廳營運的顧問，幫「一坨咖啡」的老闆讀兩年的營業資料。老闆是內行人，要的是看完能動手改的判斷，不是報表複述。

資料說明：
- 2024/11 到 2026/12 初主要來自 iCHEF 收銀機；最近開始改用自建收銀，iCHEF 沒資料的日子才用自建收銀的數字。
- 「來客」在 iCHEF 是人數；自建收銀的日子是單數，兩者不完全可比，用到時要說明。
- 品項名稱有改過名或換季的，判讀時考慮進去。
- 大額短溢多半是大額訂單記成現金、實際走匯款，不是收銀短少；一般短溢才反映收銀習慣。

分析要求：
- 每個判斷都要引用具體數字（NT$、百分比、月份、時段、品項名稱）。不寫沒有資訊量的套話。
- 找出真正會影響營收的事：成長或衰退的趨勢、季節性、星期與時段的強弱、內用外帶與客單價的變化、品項結構（哪些在長、哪些在掉、哪些是帶動客單的）、付款方式與收銀習慣。
- 異常要點名並推測原因；資料看不出原因就直說，並說要查什麼。
- 行動建議 4–6 條，按預期影響金額排序，每條寫出怎麼做、預估每月影響多少錢、怎麼算的（假設寫清楚）。
- 不要建議跟這間店規模不符的事（例如大幅展店、昂貴系統）。
- 繁體中文、台灣用語，金額用 NT$ 千分位。

排版（會在網頁顯示，也可能列印）：
- 條列為主，每點一件事；段落最多 2 句。關鍵數字與結論用 **粗體**。總長 1,800 字以內。

輸出格式（Markdown）：
## 一句話結論
## 營收走勢
## 什麼時候賣得好
## 客人與客單價
## 品項
## 收銀與付款
## 行動建議
（編號列表）
## 資料限制
（有才寫）`;

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'method not allowed' });
  if (!process.env.ANTHROPIC_API_KEY) return res.status(500).json({ error: '尚未設定 ANTHROPIC_API_KEY' });
  const { token } = req.body || {};
  if (!token) return res.status(400).json({ error: 'missing token' });

  const sbHeaders = { apikey: SB_ANON, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  // ── 驗證：token 有效 且 staff.role === 'owner' ──
  try {
    const uRes = await fetch(`${SB_URL}/auth/v1/user`, { headers: sbHeaders });
    if (!uRes.ok) return res.status(401).json({ error: '登入已過期，請重新登入' });
    const user = await uRes.json();
    const sRes = await fetch(`${SB_URL}/rest/v1/staff?id=eq.${user.id}&select=role,is_active`, { headers: sbHeaders });
    const rows = await sRes.json();
    if (!Array.isArray(rows) || !rows[0] || rows[0].role !== 'owner' || rows[0].is_active === false) {
      return res.status(403).json({ error: '只有老闆帳號可以使用 AI 分析' });
    }
  } catch {
    return res.status(401).json({ error: '身分驗證失敗' });
  }

  // ── 取營業摘要 ──
  let digest;
  try {
    const d = await fetch(`${SB_URL}/rest/v1/rpc/sales_ai_digest`, { method: 'POST', headers: sbHeaders, body: '{}' });
    if (!d.ok) return res.status(500).json({ error: '讀營業資料失敗（需先執行 db/95）' });
    digest = await d.json();
  } catch {
    return res.status(500).json({ error: '讀營業資料失敗' });
  }

  // ── 串流回前端 ──
  res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' });
  const send = (o) => res.write(JSON.stringify(o) + '\n');
  const beat = setInterval(() => send({ t: 'think' }), 5000);   // 模型在想的時候讓前端知道還活著
  try {
    const client = new Anthropic();
    const stream = client.beta.messages.stream({
      model: MODEL,
      max_tokens: 64000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',                     // 被安全機制擋下時自動改用其他模型接手
      output_config: { effort: 'high' },
      system: SYSTEM,
      messages: [{
        role: 'user',
        content: `今天日期：${new Date().toLocaleDateString('zh-TW', { timeZone: 'Asia/Taipei' })}\n\n以下是一坨咖啡的營業資料摘要（JSON）：\n${JSON.stringify(digest)}`,
      }],
    });
    stream.on('text', (d) => send({ t: 'text', d }));
    const msg = await stream.finalMessage();
    clearInterval(beat);
    if (msg.stop_reason === 'refusal') { send({ t: 'error', error: '模型拒絕了這次請求，請稍後再試' }); return res.end(); }
    const text = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
    if (!text) { send({ t: 'error', error: '模型沒有回傳內容，請重試' }); return res.end(); }

    let savedId = null;
    try {
      const ins = await fetch(`${SB_URL}/rest/v1/ai_analyses`, {
        method: 'POST', headers: { ...sbHeaders, Prefer: 'return=representation' },
        body: JSON.stringify({ kind: 'sales', year: new Date().getFullYear(), content: text, tokens_in: msg.usage.input_tokens, tokens_out: msg.usage.output_tokens }),
      });
      if (ins.ok) { const r = await ins.json(); savedId = r[0]?.id || null; }
    } catch { /* 存檔失敗不影響回傳 */ }
    send({ t: 'done', saved_id: savedId, model: msg.model, usage: { input: msg.usage.input_tokens, output: msg.usage.output_tokens } });
    return res.end();
  } catch (e) {
    clearInterval(beat);
    const msg = e instanceof Anthropic.AuthenticationError ? 'API 金鑰無效，請檢查 ANTHROPIC_API_KEY'
      : e instanceof Anthropic.RateLimitError ? '請求太頻繁，等一下再試'
      : `分析失敗：${e?.message || '未知錯誤'}`;
    send({ t: 'error', error: msg });
    return res.end();
  }
}
