/* 桌位平面圖（2026-12-05）：後台 tables.html 編輯、收銀 pos.html 選桌共用。
   以格為單位：寬 48 × 高 40；形狀 square 方桌／wide 寬桌／long 長桌／round 圓桌。
   依賴：無（純 SVG）。用法：Floor.draw(svgEl, tables, { selected, state: {tableId: {busy, sub}}, plus })；plus＝收銀模式（空桌中間大「＋」、點整張桌子）、fit＝放大到桌子範圍、plain＝不畫格線 */
(function () {
  const W = 48, H = 40;
  const SIZE = { square: [5, 5], wide: [8, 4], long: [4, 8], round: [5, 5] };
  const NAMES = { square: '方桌', wide: '寬桌', long: '長桌', round: '圓桌' };
  const NS = 'http://www.w3.org/2000/svg';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // 一張桌子的 SVG（座標原點＝左上角格）
  function shape(t, cls, sub, plus) {
    const [w, h] = SIZE[t.shape] || SIZE.round;
    // 收銀模式（plus）：空桌中間一個大「＋」，桌名在上；有單的桌改顯示金額與時間
    const mx = t.x + w / 2, my = t.y + h / 2 + (h < 5 ? .55 : .6);
    const plusSvg = plus && !sub ? `<path class="tb-plus" data-plus="${t.id}" d="M${mx - .6} ${my}h1.2M${mx} ${my - .6}v1.2"/>` : '';
    const body = t.shape === 'round'
      ? `<ellipse class="tb-body" cx="${t.x + w / 2}" cy="${t.y + h / 2}" rx="${w / 2 - .15}" ry="${h / 2 - .15}"/>`
      : `<rect class="tb-body" x="${t.x + .15}" y="${t.y + .15}" width="${w - .3}" height="${h - .3}" rx=".7"/>`;
    const subs = sub ? String(sub).split('\n') : [];
    const cy = plus ? t.y + h / 2 - (subs.length ? .95 : h < 5 ? .35 : .55) : t.y + h / 2 + (subs.length === 2 ? -1 : subs.length ? -.55 : .5);
    return `<g class="tb ${cls || ''}" data-t="${t.id}">${body}
      <text class="tb-lbl" x="${t.x + w / 2}" y="${cy}" text-anchor="middle">${esc(t.label)}</text>
      ${subs.map((x, i) => `<text class="tb-sub" x="${t.x + w / 2}" y="${cy + 1.45 + i * 1.25}" text-anchor="middle">${esc(x)}</text>`).join('')}${plusSvg}</g>`;
  }

  function draw(svg, tables, opts) {
    opts = opts || {};
    const st = opts.state || {};
    // fit：只框住有桌子的範圍，桌子放大填滿畫面（收銀用）
    let vb = [0, 0, W, H];
    if (opts.fit && tables.length) {
      const xs = tables.map(t => [t.x, t.x + (SIZE[t.shape] || SIZE.round)[0]]).flat(), ys = tables.map(t => [t.y, t.y + (SIZE[t.shape] || SIZE.round)[1]]).flat();
      const x0 = Math.max(0, Math.min(...xs) - 1), y0 = Math.max(0, Math.min(...ys) - 1), x1 = Math.min(W, Math.max(...xs) + 1), y1 = Math.min(H, Math.max(...ys) + 1);
      vb = [x0, y0, x1 - x0, y1 - y0];
    }
    svg.setAttribute('viewBox', vb.join(' '));
    svg.classList.toggle('pos-floor', !!opts.plus);
    // 收銀模式：桌子不畫框，用兩層暖色陰影（貼地的短影＋柔和的環境影）和上亮下暗的填色做出立體感
    const posDefs = opts.plus ? `
      <filter id="tb-sh" x="-30%" y="-30%" width="160%" height="170%" color-interpolation-filters="sRGB">
        <feDropShadow dx="0" dy=".12" stdDeviation=".1" flood-color="#5c4830" flood-opacity=".22"/>
        <feDropShadow dx="0" dy=".55" stdDeviation=".6" flood-color="#5c4830" flood-opacity=".16"/></filter>
      <filter id="tb-sh-busy" x="-30%" y="-30%" width="160%" height="170%" color-interpolation-filters="sRGB">
        <feDropShadow dx="0" dy=".14" stdDeviation=".12" flood-color="#2e2216" flood-opacity=".35"/>
        <feDropShadow dx="0" dy=".7" stdDeviation=".75" flood-color="#2e2216" flood-opacity=".22"/></filter>
      <filter id="tb-sh-press" x="-30%" y="-30%" width="160%" height="170%" color-interpolation-filters="sRGB">
        <feDropShadow dx="0" dy=".06" stdDeviation=".08" flood-color="#5c4830" flood-opacity=".25"/></filter>
      <linearGradient id="tb-g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fffdf9"/><stop offset="1" stop-color="#f1e9dd"/></linearGradient>
      <linearGradient id="tb-g-busy" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#735c44"/><stop offset="1" stop-color="#4e3c2a"/></linearGradient>` : '';
    svg.innerHTML = `<defs>${posDefs}<pattern id="fl-grid" width="1" height="1" patternUnits="userSpaceOnUse"><path d="M1 0H0V1" fill="none" stroke="#efe9de" stroke-width=".05"/></pattern>
        <pattern id="fl-grid5" width="5" height="5" patternUnits="userSpaceOnUse"><path d="M5 0H0V5" fill="none" stroke="#e4dccd" stroke-width=".07"/></pattern></defs>
      <rect width="${W}" height="${H}" fill="${opts.plus ? '#f7f3ed' : '#fff'}"/>${opts.plain ? '' : `<rect width="${W}" height="${H}" fill="url(#fl-grid)"/><rect width="${W}" height="${H}" fill="url(#fl-grid5)"/>
      <rect width="${W}" height="${H}" fill="none" stroke="#e8e3d8" stroke-width=".12"/>`}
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
      .floor.pos-floor .tb-body { fill: url(#tb-g); stroke: none; filter: url(#tb-sh); transition: filter .15s ease-out, transform .15s cubic-bezier(.2,.8,.2,1); transform-box: fill-box; transform-origin: center; }
      .floor.pos-floor .tb:hover .tb-body { fill: url(#tb-g); }
      .floor.pos-floor .tb:active .tb-body { filter: url(#tb-sh-press); transform: scale(.97); }
      .floor.pos-floor .tb.busy .tb-body { fill: url(#tb-g-busy); filter: url(#tb-sh-busy); }
      .floor.pos-floor .tb.busy:active .tb-body { filter: url(#tb-sh-press); }
      .floor.pos-floor .tb { -webkit-tap-highlight-color: transparent; }
      @media (prefers-reduced-motion: reduce) { .floor.pos-floor .tb-body { transition: none; } .floor.pos-floor .tb:active .tb-body { transform: none; } }
      .floor .tb-plus { stroke: #a8916f; stroke-width: .12; stroke-linecap: round; pointer-events: none; }
      .floor .tb.dragging .tb-body { stroke-dasharray: .4 .3; }`;
    document.head.appendChild(css);
  }

  window.Floor = { W, H, SIZE, NAMES, draw, shape, toGrid, clampPos };
})();
