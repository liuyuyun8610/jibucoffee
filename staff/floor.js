/* 桌位平面圖（2026-12-05）：後台 tables.html 編輯、收銀 pos.html 選桌共用。
   以格為單位：寬 48 × 高 40；形狀 square 方桌／wide 寬桌／long 長桌／round 圓桌。
   依賴：無（純 SVG）。用法：Floor.draw(svgEl, tables, { selected, state: {tableId: {busy, sub}}, plus })；plus＝每桌右上角加「＋」（收銀首頁快速點餐） */
(function () {
  const W = 48, H = 40;
  const SIZE = { square: [5, 5], wide: [8, 4], long: [4, 8], round: [5, 5] };
  const NAMES = { square: '方桌', wide: '寬桌', long: '長桌', round: '圓桌' };
  const NS = 'http://www.w3.org/2000/svg';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // 一張桌子的 SVG（座標原點＝左上角格）
  function shape(t, cls, sub, plus) {
    const [w, h] = SIZE[t.shape] || SIZE.round;
    const px = t.x + w - (t.shape === 'round' ? .7 : .75), py = t.y + (t.shape === 'round' ? .7 : .75);
    const plusSvg = plus ? `<g class="tb-plus" data-plus="${t.id}"><circle cx="${px}" cy="${py}" r=".8"/><path d="M${px - .38} ${py}h.76M${px} ${py - .38}v.76"/></g>` : '';
    const body = t.shape === 'round'
      ? `<ellipse class="tb-body" cx="${t.x + w / 2}" cy="${t.y + h / 2}" rx="${w / 2 - .15}" ry="${h / 2 - .15}"/>`
      : `<rect class="tb-body" x="${t.x + .15}" y="${t.y + .15}" width="${w - .3}" height="${h - .3}" rx=".7"/>`;
    const subs = sub ? String(sub).split('\n') : [];
    const cy = t.y + h / 2 + (subs.length === 2 ? -1 : subs.length ? -.55 : .5);
    return `<g class="tb ${cls || ''}" data-t="${t.id}">${body}
      <text class="tb-lbl" x="${t.x + w / 2}" y="${cy}" text-anchor="middle">${esc(t.label)}</text>
      ${subs.map((x, i) => `<text class="tb-sub" x="${t.x + w / 2}" y="${cy + 1.45 + i * 1.25}" text-anchor="middle">${esc(x)}</text>`).join('')}${plusSvg}</g>`;
  }

  function draw(svg, tables, opts) {
    opts = opts || {};
    const st = opts.state || {};
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.innerHTML = `<defs><pattern id="fl-grid" width="1" height="1" patternUnits="userSpaceOnUse"><path d="M1 0H0V1" fill="none" stroke="#efe9de" stroke-width=".05"/></pattern>
        <pattern id="fl-grid5" width="5" height="5" patternUnits="userSpaceOnUse"><path d="M5 0H0V5" fill="none" stroke="#e4dccd" stroke-width=".07"/></pattern></defs>
      <rect width="${W}" height="${H}" fill="#fff"/><rect width="${W}" height="${H}" fill="url(#fl-grid)"/><rect width="${W}" height="${H}" fill="url(#fl-grid5)"/>
      <rect width="${W}" height="${H}" fill="none" stroke="#e8e3d8" stroke-width=".12"/>
      ${tables.map(t => shape(t, [opts.selected === t.id ? 'sel' : '', st[t.id] && st[t.id].busy ? 'busy' : ''].join(' '), st[t.id] && st[t.id].sub, opts.plus)).join('')}`;
  }

  // 螢幕座標 → 格座標
  function toGrid(svg, clientX, clientY) {
    const pt = svg.createSVGPoint(); pt.x = clientX; pt.y = clientY;
    const p = pt.matrixTransform(svg.getScreenCTM().inverse());
    return { x: p.x, y: p.y };
  }
  const clampPos = (shapeKey, x, y) => {
    const [w, h] = SIZE[shapeKey] || SIZE.round;
    return { x: Math.max(0, Math.min(W - w, Math.round(x))), y: Math.max(0, Math.min(H - h, Math.round(y))) };
  };

  // 共用樣式（插一次）
  if (!document.getElementById('floor-css')) {
    const css = document.createElement('style'); css.id = 'floor-css';
    css.textContent = `
      .floor { width: 100%; height: auto; display: block; border-radius: 12px; touch-action: none; user-select: none; -webkit-user-select: none; }
      .floor .tb { cursor: pointer; }
      .floor .tb-body { fill: #f3ece1; stroke: #8b6f47; stroke-width: .14; transition: fill .12s; }
      .floor .tb:hover .tb-body { fill: #ebe0cf; }
      .floor .tb-lbl { font: 600 1.35px 'Noto Sans TC', sans-serif; fill: #5c4830; pointer-events: none; }
      .floor .tb-sub { font: 400 1.05px 'Noto Sans TC', sans-serif; fill: #6b665e; pointer-events: none; }
      .floor .tb.busy .tb-body { fill: #5c4830; stroke: #5c4830; }
      .floor .tb.busy .tb-lbl, .floor .tb.busy .tb-sub { fill: #fff; }
      .floor .tb.sel .tb-body { fill: #8b6f47; stroke: #5c4830; stroke-width: .22; }
      .floor .tb.sel .tb-lbl, .floor .tb.sel .tb-sub { fill: #fff; }
      .floor .tb.dragging { opacity: .75; }
      .floor .tb-plus circle { fill: #fff; stroke: #8b6f47; stroke-width: .1; }
      .floor .tb-plus path { stroke: #5c4830; stroke-width: .16; stroke-linecap: round; pointer-events: none; }
      .floor .tb.busy .tb-plus circle { fill: #C7C0BB; stroke: #fff; }
      .floor .tb.dragging .tb-body { stroke-dasharray: .4 .3; }`;
    document.head.appendChild(css);
  }

  window.Floor = { W, H, SIZE, NAMES, draw, shape, toGrid, clampPos };
})();
