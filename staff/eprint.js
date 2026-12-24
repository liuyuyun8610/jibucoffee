/* 出單（2026-12-05）：吧台製作單、結帳明細。
   印法一：Epson ePOS-Print——XML 送到 http://<印表機>/cgi-bin/epos/service.cgi（TM-m30III 內建）。
          由 iPad 收銀 App 的原生外掛 EposPrinter 代送（2026-12-06 起），網頁本身不直連，所以不用信任憑證。
   印法二：沒設定印表機時，用瀏覽器列印 57mm 版面（AirPrint 或任何印表機）。
   依賴：無。用法：EPrint.send(host, EPrint.ticketXml(...)) / EPrint.browserPrint(EPrint.ticketHtml(...)) */
(function () {
  const COLS = 32;   // 57/58mm 紙一行約 32 個半形字（中文字算 2）
  const xe = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
  const he = xe;
  // 字寬：只有 ASCII 算 1 格，其餘（中文、×、・、全形符號）實機都印成 2 格（2026-12-25 實機：把 × 算 1 格會讓金額被擠到下一行）
  const w = s => [...String(s)].reduce((n, ch) => n + (/[\u0020-\u007e]/.test(ch) ? 1 : 2), 0);
  const padLR = (l, r, cols = COLS) => { const gap = cols - w(l) - w(r); return gap >= 1 ? l + ' '.repeat(gap) + r : l + '\n' + ' '.repeat(Math.max(0, cols - w(r))) + r; };
  const money = n => '$' + Number(n || 0).toLocaleString('en-US');
  // 自己組「12/25 01:12」：toLocaleString 在 iPad 上日期與時間之間是特殊空白，實機印不出來，兩段會黏在一起
  const hm = d => { const t = new Date(d || Date.now()), z = n => String(n).padStart(2, '0'); return `${t.getMonth() + 1}/${t.getDate()} ${z(t.getHours())}:${z(t.getMinutes())}`; };
  const modLine = i => [...(i.mods || []).map(m => m.name)].join('・');

  // ── XML 小工具 ──
  const T = (s, a = '') => `<text${a}>${xe(s)}</text>`;
  /* 換行要放在 <text> 裡面：實機（TM-m30III）會忽略標籤外面的換行字元，整張單擠成一行（2026-12-25 實機測到） */
  const NL = '<text>&#10;</text>';
  /* 57mm 紙可印寬 420 點（35 字），紙兩側有藍色 Einvoice 字樣；左邊留 18 點、印寬 384 點（32 字）置中，字才不會壓到藍邊。
     指令＝GS L（左邊界）＋ GS W（列印寬度） */
  const MARGIN = '<command>1d4c12001d578001</command>';
  /* 店 logo（logo.png 轉成單色點陣）：大的給結帳明細，小的給發票（證明聯長度有限） */
  const LOGO = `<image width="240" height="142" color="color_1" mode="mono">AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP4AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD//gAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAf//wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA///4AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD///8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAH///+AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAf////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAB/////gAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD/////gAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD/////gAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAH/////gAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP/////gAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAf/////+AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAH+A///////4AAAAAAAAAAAAAAAAAAAAAAAAAAAAA//4////////wAAAAAAAAAAAAAAAAAAAAAAAAAAAB///////////+AAAAAAAAAAAAAAAAAAAAAAAAAAAB////////////gAAAAAAAAAAAAAAAAAAAAAAAAAAD////////////4AAAAAAAAAAAAAAAAAAAAAAAAAAB///////gf///+AAAAAAAAAAAAAAAAAAAAAAAAAAA//////4AAH///gAAAAAAAAAAAAAAAAAAAAAAAAAAf/////AAAAf//wAAAAAAAAAAAAAAAAAAAAAAAAAAA///gAAAAAB//8AAAAAAAAAAAAAAAAAAAAAAAAAAAB/4AAAAAAAP/+AAAAAAAAAAAAAAAAAAAAAAAAAAAD/AAAAAAAAB//AAAAAAAAAAAAAAAAAAAAAAAAAAAH+AAAAAAAAAf/gAAAAAAAAAAAAAAAAAAAAAAAAAAP4AAAAAAAAAH/wAAAAAA8AAAAAAAAAAAAAAAAAAAfwAAAAAAAAAB/wAAAAAB/AAAAAAAAAAAAAAAAAAA/gAAAAAAAAAA/4AAAAAA/wAAAADgAAAAAAAAAAAB/AAAAD8AAAAAf4AAAAAA/8AAAAHwAAAAAAAAAAAD/AAB+P+AAAAAP8AAAAAAf+AAAAf4AAAAAAAAAAAH+AAD///AAAAAP8AAAAAAP/AAAAf4AAAAAAAAAAAP8AAH///AAAAAP8AAAAAAH/AAAA/8AAAAAAAAAAAf4AAP/3/gAAAAH8AAAAAAB/AAAB/8AAAAAAAAAAA/wAAPz3ngAAAAP8AAAAAAA+AAAB/+AAAAAAAAAAB/gAAPngHgAAAAP8AAAAAAAEAAAD/+AAAAAAAAAAD/AAAeHwPAAAAAf8AAAAAAAAAAAD98AAAAAAAAAAH8AAAOP4/AAAAB/4AAAAAAAAAAAH98AAAAA+AAAAP4AAAP//+AAAAH/4AAAAAAAAAAAH78AAAAA/AAAAP4AAAP+/8AAAAP/wAAAAAAAAAAAP74AAAAB/AAAAfwAAAH4PgAAAAP/gAAAAAAAAAAAPz4AADwB/AAAAfgAAABgAAAAAAP+AAAAAAAAAA+APz8AAH4B/AAAAfgAAAAAAAAAAAf8AAAAAAAAAB+Af34AAH4B/AAAAfAAAAAAAOAAAAf8AAAAAAAAAD/Afn4AAP4D/AAAA/AAAAGAAPgAAAf4AAAAAAAAAH/Afv4AAP4D/AAAA/AAAAOAAfwAAAP4AAAAAAAAAP/AfvwAAP4D/AAAA/AAAAPgD/4AAAP4AAAAAAAAAP/A//wAQP4H/gAAA/AAAAf//+QMAAP8AAAAAAAAAf+A//wB4f4H/gAAA/AAAAf//8AMAAP8AAAAAAAAA/8A//gB4f4P/wAAA/AAAAcf/4AAAAP8AAAAAAAAB/4A//gD8f4P/wAAA/AAAAIP/gAAAAP8AAAAAAAAD/wA//AH8f8f/4AAAfAAAAAAAAAAAAH8AAAAAAAAP/wA//AH8/8/v4AAAfgAAAAAAAAAAAH8AAAAAAAAf/gA//AH8///P8AAAfgAAAAAAAAAAAH+AAAAAAAA//gA/+AP8///H8AAAfgAAAAAAAAAAAP+AAAAAAAD//gA/+Af99/+H+AAAPwAAAAAAAAAAAf8AAAAAAAH//AA/8Af/8/8H/AAAPwAAAAAAAAAAA/8AAAAAAf///AA/4A//8/4D/gAAP+AAAAAAAAAAB/8AAAA/x////AAf4A//8fwD/4AAH////+AAAAAAD/8AAAA/////+AAfwB9/4HAB/+AAD/////wAAAAAP/4AAAA////3+AA/wB8/wAAA/+AAD/////+AAAAA//wAAAAP///H+AA/gD4/wAAAf+AAB//////gAAAD//gAAAAH//4H+AB/wH4fgAAAP+AAAf/////4AAAP//AAAAAA//AH8AB/wPwOAAAAH+H8AH//////AAD//+AAAAAAA/AH8AD/4fwAAAAAB4f/AAAAAP//4A///4AAAAAAAfAH8AH/5/gAAAAAAA//gAAAAA///////wAAAAAAA/AH8AP///AAAAAAAB//wAAAAAP//////AAAAAAAA/AH8Af//+AAAAAAAD//wAAAAAD/////4AAAAOAAA/AH+A/7/8AAAAAAAD+D4AAAAAB/////gAAAAfAAA/AD+B/x/4AAAAAAAH8B4AAAAAA////8AAAAA/gAA/AD/D/g/wAAAAAAAH8A4AAAAAAH///gAAAAB/gAA/AD///gGAAAAAAAAP4AYAAAAAAAf/4AAAAAB/gAB/AB///AAAAAAAAAAPwAAAAAAAAAAAAAAAAAD/AAB/AB//+AAAAAAAAAAfwAAAAAAAAAAAAAAAAAD/AAB/AA//8AAAAAAAAAAfgAAAAAAAAAAAAAAAAAD/AAB/AAf/4AAAAAAAAAAfgAAD+AAAAAAAAAAAAAH+AAB/AAP/gAAAAAAAAAA/gAAP/gAAAAAAAAAAAAH+AAD+AAD+AAAAAAAAAAA/gAAf/wAAAAAAAAAAAAH+AAD+AAAAAAAAAAAAAAA/gAA//wAAAAAAAAAAAAH8AAD+AAAAAAAAAAAAAAB/BwB//wAAAAAAAAAAAAP8AAH+AAAAAAAAAAAAAAB//4D/vwAAAAAAAAAAAAP4AAH8AAAAAAAAAAAAAAB//4H+HwAAAAAAAAAAAAP4AAH8AAAAAAA/4AAAAAB//wP8PwAAAAAAAAAAAAP4AAH8AAAAAAH/8AAAAAD//gP4PgAAAAAAAAAfgAP4AAP8AAAAAAf/8AAAAAf/+Af4PgAAAAAAAAB/wAP4AAP4AAAAAB/4AAAHgD//wAfwfAAAAAAAAAP/wAP4AAP4AAAAAD/AAAA/8H/+AA/g/AAAAAAAAB//wAP4AAf4AAAAAP+AAAB/+P/+AA/g+AAAAAAAAP//wAP4AAf4AAAAAf4AAAB/+AH8AA/B8AAAAAAAB///gAP4AAfwAAAAA/gAAAAA/AH8AA/D8AAAAAAAf///AAP4AA/wAAAAB/AAAAAAfAH8AA/H4AAAAAAD///8AAP8AA/wAAAAD+AAAAAAPAH8AA/PwAAAAAAf///wAAP8AB/gAAAAH8AAAAP4PgH8AA/fgAAAAAD////AAAP8AB/gAAAAH4AAAB/+PgP4AA//AAAAAAf///4AAAP+AD/gAAAAPwAAAH/+PoP4AA/+AAAAAH////AAAAH+AH/AAAAAfgAAAP//P8P4AB/4AAAAA////wAAAAH/gP/AAAAA/gAAAf//v8P4AD/4AAAAH///+AAAAAD/wf+AAAAA/AAAA///v4P4AA/4AAAA////wAAAAAB///+AAAAB+AAAB////4f4AAf+AAAH///8AAAAAAB///8AAAAD+AAAB/g//wf4AAP/8AA////AAAAAAAA///4AAAAD8AAAD/Af/gfwAAP///////4AAAAAAAAf//wAAAAD8AAAD+AP/gfwAAH//////+AAAAAAAAAP//gAAAAH4AAAD8Af/gfwAAD//////wAAAAAAAAAH//AAAAAH4AAAD8B//gfwAAA/////+AAAAAAAAAAB/+AAAAAHwAAAD+f//gfwAAAP////gAAAAAAAAAAAH4AAAAAPwAAAD////gfwAAAD///4AAAAAAAAAAAAAAAAAAAPwAAAD////gfwAAAAf/8AAAAAAAAAAAAAAAAAAAAfgAAAB////gfwAAAAAAAAAAAAAAAAAAAAAAAAAAAfgAAAB//3/gfwAAAAAAAAAAAAAAAAAAAAAAAAAAAfgAAAA//H/AfwAAAAAAAAAAAAAAAAAAAAAAAAAAAfgAAAB/AH/AfwAAAAAAAAAAAAAAAAAAAAAAAAAAAfgAAAD+AH/AfwAAAAAAAAAAAAAAAAAAAAAAAAAAAfgAAAH8AH/AfwAAAAAAAAAAAAAAAAAAAAAAAAAAAfgAAAP4AH/AfwAAAAAAAAAAAAAAAAAAAAAAAAAAAfgAAA/wAH+AfwAAAAAAAAAAAAAAAAAAAAAAAAAAAfgAAB/gAH+AfwAAAAAAAAAAAAAAAAAAAAAAAAAAAfwAAD/AAH+AfgAAAAAAAAAAAAAAAAAAAAAAAAAAAfwAAP+AAH8APgAAAAAAAAAAAAAAAAAAAAAAAAAAAP4AA/8AAH8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP4AD/4AAD8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP+AP/wAAB4AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAH////gAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD////AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD///8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAB///4AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA///gAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP/+AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD/gAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA</image>`;
  const LOGO_S = `<image width="160" height="95" color="color_1" mode="mono">AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAP/gAAAAAAAAAAAAAAAAAAAAAAAD//AAAAAAAAAAAAAAAAAAAAAAAA//+AAAAAAAAAAAAAAAAAAAAAAAH//8AAAAAAAAAAAAAAAAAAAAAAA///wAAAAAAAAAAAAAAAAAAAAAAH///gAAAAAAAAAAAAAAAAAAAAAA///+AAAAAAAAAAAAAAAAAAAAAAH///4AAAAAAAAAAAAAAAAAAAAAAf///8AAAAAAAAAAAAAAAAAAAB/j/////AAAAAAAAAAAAAAAAAAAf///////wAAAAAAAAAAAAAAAAAB////////wAAAAAAAAAAAAAAAAAH////wP//wAAAAAAAAAAAAAAAAAP///4AA//gAAAAAAAAAAAAAAAAAB/8AAAAP/gAAAAAAAAAAAAAAAAAB+AAAAAH/AAAAAAAAAAAAAAAAAAPgAAAAAH+AAAAIAAAAAAAAAAAAB8AAAAAAH4AAAA8AAAAAAAAAAAAPgAAAAAAPwAAAD8AAA4AAAAAAAB8ADj4AAAfAAAAH8AAHwAAAAAAAPgA//wAAB+AAAAPwAA/AAAAAAAB8AD//AAAD4AAAAfAAH+AAAAAAAPgAe7OAAAPgAAAAYAAf4AAAAAAB8ABjgwAAB+AAAAAAAD/gAAAAAAPgAGfPAAAfwAAAAAAAPcAAAPAAB8AAf/4AAD/AAAAAAAA9wAAA8AAHgAA8eAAAfwAAAAAAYHvAA8HwAAeAAAAAAAB+AAAAAAHwe8ADwfAADwAAAAYAAHwAAAAAA/B7wAfB8AAPAAAwB4AAfAAAAAAD8P/AB8PwAA8AAHgfwAB8AAAAAAfg/4DHw/gADwAAf/4GAH4AAAAAD+D/gcfH+AAPAABv/AAAfgAAAAAfwP8Dz8f8AA8AAAGAAAA+AAAAAD+A/wPP7/wADwAAAAAAAD4AAAAA/4D/A8//PgAHgAAAAAAAPgAAAAH/AP4H7/4+AAeAAAAAAAB+AAAAZ/8A/A/+/D8AB8AAAAAAAP4AAP3//wD8D/x8H8AD///gAAAD/AAA///+APge/AAP4AH///4AAAf8AAB//z4A+Dz4AA/wAP///4AAH/gAAB/4PgH4PHAAA+HAf///4AD/8AAAAPA+Afx4AAABx/AAAH/8D//AAAAA8D4D//AAAAAP+AAAB////wAAAADwPgf/8AAAAB/8AAAB///8AABwAPA+D9/gAAAAPhwAAAD///AAAPAA8B8/j4AAAAA8DAAAAD//gAAB8ADwH/8AAAAAAHwAAAAAA/gAAAHwAfAP/gAAAAAAeAAAAAAAAAAAAfAB8A/8AAAAAAD4ABwAAAAAAAAD8AHwB/gAAAAAAPgAfwAAAAAAAAPgAfAAwAAAAAAA+AD/gAAAAAAAA+AD4AAAAAAAAAHwgf/AAAAAAAADwAPgAAAAAAAAAf/D84AAAAAAAAfAA+AAAAD8AAAB/8fjgAAAAAAAB8AD4AAAB/4AAAP/B8eAAAAAAPgHwAfAAAAPwAA4H/gPhwAAAAAH+AfAB8AAAD8AAP5/4A+PAAAAAD/4B8AHwAAAfAAB/iPgDx4AAAAB//gHwA+AAAD4AAAPA+APHAAAAA//8AfAD4AAAeAAAAcD4A84AAAAf//AB+AfgAADwAAPx4PAD/AAAAP//gAD4B8AAAeAAD/3h8AP4AAAP//wAAPwPwAAB4AAf/fnwB/AAAH//4AAAfx/AAAPAAD//8fAD8AAD//4AAAB//4AAB4AAfz/x8AH8AB//8AAAAD//AAAHgAB8H+HwAP////8AAAAAH/4AAA8AAHgf4fAA////+AAAAAAP/AAADwAA+H/h8AA////AAAAAAAP4AAAOAAD//+HwAB///AAAAAAAAAAAAB4AAH//4fAAA//AAAAAAAAAAAAAHgAAf//B8AAAAAAAAAAAAAAAAAAeAAA/z8HwAAAAAAAAAAAAAAAAAB4AAHwPwfAAAAAAAAAAAAAAAAAAPgAA+A/B8AAAAAAAAAAAAAAAAAAeAAHwD8HgAAAAAAAAAAAAAAAAAB4AA+APgeAAAAAAAAAAAAAAAAAAHgAPwA+B4AAAAAAAAAAAAAAAAAAfAD+AD4DAAAAAAAAAAAAAAAAAAB8A/wAHAAAAAAAAAAAAAAAAAAAAD+f+AAAAAAAAAAAAAAAAAAAAAAAH//wAAAAAAAAAAAAAAAAAAAAAAAf/8AAAAAAAAAAAAAAAAAAAAAAAAf/AAAAAAAAAAAAAAAAAAAAAAAAA/gAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==</image>`;
  const wrap = body => `<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body>`
    + `<epos-print xmlns="http://www.epson-pos.com/schemas/2011/03/epos-print">${MARGIN}<text lang="zh-hant" smooth="true"/>${body}<feed line="2"/><cut type="feed"/></epos-print></s:Body></s:Envelope>`;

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

  /* 單子底部的文字（2026-12-25 店主指定）：結帳明細印「謝謝光臨」＋IG；點餐明細（還沒結帳）只印 IG。發票、製作單不印。 */
  const IG_LINE = 'Instagram @jibucoffee';
  const footer = thanks => `<feed unit="12"/><text align="center"/>${thanks ? `<text em="true"/>${T('謝謝光臨')}${NL}<text em="false"/>` : ''}${T(IG_LINE)}${NL}`;

  /* 結帳明細（不是發票）：店名、取餐號、品項金額、合計、付款方式。
     opt.unpaid＝點餐明細（送單後給客人的，還沒結帳）：標題不同、只有小計、不印付款方式 */
  function receiptXml(o, items, opt = {}) {
    const PAY = { cash: '現金', linepay: 'LINE Pay', ubereats: 'Uber Eats', transfer: '轉帳', mixed: 'AA 分開付' };
    let b = `<text align="center"/>${LOGO}<text em="true"/>${T('一坨咖啡')}${NL}<text em="false"/>`;
    b += `${T(opt.unpaid ? '點餐明細（未結帳）' : '結帳明細（非發票）')}${NL}${T(o.ticket_no + ' 號　' + (opt.unpaid ? [o.dine, o.table_label].filter(Boolean).join('・') + '　' + hm() : hm(o.paid_at)))}${NL}<text align="left"/>${T('-'.repeat(COLS))}${NL}`;
    items.forEach(i => {
      b += `${T(padLR(i.name + (i.qty > 1 ? ' ×' + i.qty : ''), money(i.line_total)))}${NL}`;
      const m = modLine(i); if (m) b += `${T('  ' + m)}${NL}`;
    });
    b += `${T('-'.repeat(COLS))}${NL}`;
    if (opt.unpaid) {
      const sum = items.reduce((t, i) => t + Number(i.line_total || 0), 0);
      b += `<text dw="true" em="true"/>${T(padLR('小計', money(sum), COLS / 2))}${NL}<text dw="false" em="false"/>`;
      b += `<text align="center"/>${T('尚未結帳，用餐後請至櫃檯結帳')}${NL}`;
      return wrap(b + footer(false));
    }
    if (o.discount) b += `${T(padLR('折扣', '-' + money(o.discount)))}${NL}`;
    b += `<text dw="true" em="true"/>${T(padLR('合計', money(o.total), COLS / 2))}${NL}<text dw="false" em="false"/>`;
    b += `${T(padLR(PAY[o.pay_method] || '', o.pay_method === 'cash' ? '收 ' + money(o.cash_received) + '  找 ' + money(o.change_due) : ''))}${NL}`;
    return wrap(b + footer(true));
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
    b += `${LOGO_S}<text dw="true" dh="true" em="true"/>${T(inv.store || '一坨咖啡')}${NL}${T('電子發票證明聯')}${NL}${T(per.text)}${NL}${T(noTxt)}${NL}<text dw="false" dh="false" em="false"/>`;
    b += `<text align="left"/>${T(when + (inv.buyer ? '  格式 25' : ''))}${NL}`;
    b += `${T(padLR('隨機碼 ' + inv.random, '總計 ' + inv.total))}${NL}`;
    b += `${T(padLR('賣方 ' + inv.seller, inv.buyer ? '買方 ' + inv.buyer : ''))}${NL}`;
    b += `<feed unit="8"/><text align="center"/><barcode type="code39" hri="none" width="1" height="48">${xe(code39)}</barcode>`;
    /* 兩個 QR 並排（頁面模式）。2026-12-25 實機校正：
       - <position> 是 QR 的「左上角」，往下畫；原本 y=180 等於畫到區域外，整塊空白。
       - 頁面模式不吃左邊界指令，area 要自己從 x=18 開始，才不會壓到紙邊藍字。
       - 右邊補空白到跟左邊一樣長（UTF-8 位元組），兩個 QR 才會同版本、同大小。
       每格 3 點：41 格的 V6 約 1.5cm。 */
    const bytes = t => new TextEncoder().encode(String(t)).length;
    const qrL = String(inv.qrLeft || '');
    let qrR = String(inv.qrRight || '**');
    if (bytes(qrR) < bytes(qrL)) qrR += ' '.repeat(bytes(qrL) - bytes(qrR));
    b += `<feed unit="12"/><page><area x="18" y="0" width="384" height="150"/>`
      + `<position x="34" y="0"/><symbol type="qrcode_model_2" level="level_l" width="3">${xe(qrL)}</symbol>`
      + `<position x="214" y="0"/><symbol type="qrcode_model_2" level="level_l" width="3">${xe(qrR)}</symbol></page>`;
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
