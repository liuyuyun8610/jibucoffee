/* 出單（2026-12-05）：吧台製作單、結帳明細。
   印法一：Epson ePOS-Print——XML 送到 http://<印表機>/cgi-bin/epos/service.cgi（TM-m30III 內建）。
          由 iPad 收銀 App 的原生外掛 EposPrinter 代送（2026-12-06 起），網頁本身不直連，所以不用信任憑證。
   印法二：沒設定印表機時，用瀏覽器列印 57mm 版面（AirPrint 或任何印表機）。
   依賴：無。用法：EPrint.send(host, EPrint.ticketXml(...)) / EPrint.browserPrint(EPrint.ticketHtml(...)) */
(function () {
  const COLS = 32;   // 57/58mm 紙一行約 32 個半形字（中文字算 2）
  const xe = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
  const he = xe;
  const w = s => [...String(s)].reduce((n, ch) => n + (/[\u0000-ÿ]/.test(ch) ? 1 : 2), 0);
  const padLR = (l, r, cols = COLS) => { const gap = cols - w(l) - w(r); return gap >= 1 ? l + ' '.repeat(gap) + r : l + '\n' + ' '.repeat(Math.max(0, cols - w(r))) + r; };
  const money = n => '$' + Number(n || 0).toLocaleString('en-US');
  const hm = d => new Date(d || Date.now()).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
  const modLine = i => [...(i.mods || []).map(m => m.name)].join('・');

  // ── XML 小工具 ──
  const T = (s, a = '') => `<text${a}>${xe(s)}</text>`;
  const NL = '&#10;';
  const wrap = body => `<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body>`
    + `<epos-print xmlns="http://www.epson-pos.com/schemas/2011/03/epos-print"><text lang="zh-hant" smooth="true"/>${body}<feed line="2"/><cut type="feed"/></epos-print></s:Body></s:Envelope>`;

  /* 製作單：取餐號最大、內用外帶、桌位，品項一行、規格一行、備註加粗；加點與補印要標出來 */
  function ticketXml(o, items, opt = {}) {
    let b = '<text align="center"/>';
    if (opt.reprint) b += `<text reverse="true" em="true"/>${T(' 補印 ')}<text reverse="false" em="false"/><feed/>`;
    b += `<text dw="true" dh="true" em="true"/>${T(o.ticket_no + ' 號')}${NL}<text dw="false" dh="false"/>`;
    b += `<text dw="true"/>${T([o.dine, o.table_label].filter(Boolean).join('・'))}<text dw="false" em="false"/>${NL}`;
    if (opt.batchNo > 1) b += `${T('（加點）')}${NL}`;
    b += `<text align="left"/>${T('-'.repeat(COLS))}${NL}`;
    items.forEach(i => {
      b += `<text dw="true" dh="true"/>${T(i.name + (i.qty > 1 ? ' ×' + i.qty : ''))}${NL}<text dw="false" dh="false"/>`;
      const m = modLine(i); if (m) b += `${T('  ' + m)}${NL}`;
      if (i.note) b += `<text em="true"/>${T('  ※ ' + i.note)}${NL}<text em="false"/>`;
    });
    b += `${T('-'.repeat(COLS))}${NL}${T(hm())}${NL}`;
    return wrap(b);
  }

  /* 結帳明細（不是發票）：店名、取餐號、品項金額、合計、付款方式 */
  function receiptXml(o, items, opt = {}) {
    const PAY = { cash: '現金', linepay: 'LINE Pay', ubereats: 'Uber Eats', transfer: '轉帳', mixed: 'AA 分開付' };
    let b = `<text align="center"/><text dw="true" dh="true" em="true"/>${T('一坨咖啡')}${NL}<text dw="false" dh="false" em="false"/>`;
    b += `${T('結帳明細（非發票）')}${NL}${T(o.ticket_no + ' 號　' + hm(o.paid_at))}${NL}<text align="left"/>${T('-'.repeat(COLS))}${NL}`;
    items.forEach(i => {
      b += `${T(padLR(i.name + (i.qty > 1 ? ' ×' + i.qty : ''), money(i.line_total)))}${NL}`;
      const m = modLine(i); if (m) b += `${T('  ' + m)}${NL}`;
    });
    b += `${T('-'.repeat(COLS))}${NL}`;
    if (o.discount) b += `${T(padLR('折扣', '-' + money(o.discount)))}${NL}`;
    b += `<text dw="true" em="true"/>${T(padLR('合計', money(o.total), COLS / 2))}${NL}<text dw="false" em="false"/>`;
    b += `${T(padLR(PAY[o.pay_method] || '', o.pay_method === 'cash' ? '收 ' + money(o.cash_received) + '  找 ' + money(o.change_due) : ''))}${NL}`;
    return wrap(b);
  }

  /* 電子發票證明聯（2026-12-06）：58mm 紙（寬 5.7cm），版面依財政部「電子發票證明聯一維及二維條碼規格」。
     inv = { store, no:'AB12345678', at: Date/ISO, random:'1234', total, seller:'統編', buyer:'統編或空',
             barcode:'11504AB123456781234'（可省略，自動組）, qrLeft, qrRight }（兩個 QR 字串由加值中心回傳）
     opt.reprint＝補印（證明聯只能印一次，補印要標「補印」） */
  const pad2 = n => String(n).padStart(2, '0');
  function invPeriod(d) {   // → { text:'115年01-02月', code:'11502' }（期別取偶數月）
    const y = d.getFullYear() - 1911, m2 = Math.ceil((d.getMonth() + 1) / 2) * 2;
    return { text: `${y}年${pad2(m2 - 1)}-${pad2(m2)}月`, code: `${y}${pad2(m2)}` };
  }
  function invoiceXml(inv, opt = {}) {
    const d = new Date(inv.at || Date.now()), per = invPeriod(d);
    const no = String(inv.no).replace('-', ''), noTxt = no.slice(0, 2) + '-' + no.slice(2);
    const when = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
    const code39 = inv.barcode || (per.code + no + inv.random);
    let b = '<text align="center"/>';
    if (opt.reprint) b += `<text reverse="true" em="true"/>${T(' 補印 ')}<text reverse="false" em="false"/>${NL}`;
    b += `<text dw="true" dh="true" em="true"/>${T(inv.store || '一坨咖啡')}${NL}${T('電子發票證明聯')}${NL}${T(per.text)}${NL}${T(noTxt)}${NL}<text dw="false" dh="false" em="false"/>`;
    b += `<text align="left"/>${T(when + (inv.buyer ? '  格式 25' : ''))}${NL}`;
    b += `${T(padLR('隨機碼 ' + inv.random, '總計 ' + inv.total))}${NL}`;
    b += `${T(padLR('賣方 ' + inv.seller, inv.buyer ? '買方 ' + inv.buyer : ''))}${NL}`;
    b += `<feed unit="8"/><text align="center"/><barcode type="code39" hri="none" width="1" height="48">${xe(code39)}</barcode>${NL}`;
    // 兩個 QR 並排（頁面模式）；每個至少 1.5cm，四周留白 0.2cm
    b += `<page><area x="0" y="0" width="360" height="190"/>`
      + `<position x="12" y="180"/><symbol type="qrcode_model_2" level="level_l" width="3">${xe(inv.qrLeft || '')}</symbol>`
      + `<position x="192" y="180"/><symbol type="qrcode_model_2" level="level_l" width="3">${xe(inv.qrRight || '**')}</symbol></page>`;
    return wrap(b);
  }

  /* 送到印表機：只在 iPad 收銀 App 內，由原生外掛 EposPrinter 用 http 直連印表機（不用信任憑證）。
     成功回 {ok:true}；失敗回 {ok:false, error} */
  async function send(host, xml, timeoutMs = 10000) {
    const P = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.EposPrinter;
    if (!P) return { ok: false, error: '列印要在 iPad 收銀 App 裡操作' };
    try {
      const r = await P.send({ host, xml, timeout: timeoutMs });
      const txt = r.body || '';
      if (/success="true"/.test(txt)) return { ok: true };
      const code = (txt.match(/code="([^"]*)"/) || [])[1] || ('HTTP ' + r.status);
      const MSG = { EPTR_COVER_OPEN: '上蓋沒蓋好', EPTR_REC_EMPTY: '沒紙了', EPTR_AUTOCUTTER: '裁刀卡住', EX_TIMEOUT: '印表機沒回應', EPTR_UNRECOVERABLE: '印表機故障' };
      return { ok: false, error: MSG[code] || code };
    } catch (e) {
      return { ok: false, error: /timed out|逾時/i.test(e.message || '') ? '印表機沒回應' : '連不到印表機（iPad 和印表機在同一個網路嗎？IP 對嗎？）' };
    }
  }

  // ── 瀏覽器列印（備援）──
  const css = `@page{size:58mm auto;margin:3mm}body{font-family:'Noto Sans TC',sans-serif;width:52mm;margin:0;color:#000}
    .c{text-align:center}.no{font-size:30px;font-weight:700;line-height:1.1}.big{font-size:16px;font-weight:700}.hr{border-top:1px dashed #000;margin:6px 0}
    .it{font-size:16px;font-weight:700;margin-top:4px}.md{font-size:12px;padding-left:8px}.nt{font-size:13px;font-weight:700;padding-left:8px}
    .rp{display:inline-block;border:2px solid #000;padding:1px 8px;font-weight:700;margin-bottom:4px}.row{display:flex;justify-content:space-between;font-size:13px}.sm{font-size:11px}`;
  function ticketHtml(o, items, opt = {}) {
    return `<div class="c">${opt.reprint ? '<div class="rp">補印</div>' : ''}<div class="no">${o.ticket_no} 號</div><div class="big">${he([o.dine, o.table_label].filter(Boolean).join('・'))}</div>${opt.batchNo > 1 ? '<div>（加點）</div>' : ''}</div><div class="hr"></div>`
      + items.map(i => `<div class="it">${he(i.name)}${i.qty > 1 ? ' ×' + i.qty : ''}</div>${modLine(i) ? `<div class="md">${he(modLine(i))}</div>` : ''}${i.note ? `<div class="nt">※ ${he(i.note)}</div>` : ''}`).join('')
      + `<div class="hr"></div><div class="sm">${hm()}</div>`;
  }
  function browserPrint(inner) {
    const f = document.createElement('iframe');
    Object.assign(f.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0' });
    document.body.appendChild(f);
    f.contentDocument.open();
    f.contentDocument.write(`<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body>${inner}</body></html>`);
    f.contentDocument.close();
    setTimeout(() => { f.contentWindow.focus(); f.contentWindow.print(); setTimeout(() => f.remove(), 1500); }, 250);
  }

  window.EPrint = { ticketXml, receiptXml, invoiceXml, invPeriod, send, ticketHtml, browserPrint, padLR, width: w };
})();
