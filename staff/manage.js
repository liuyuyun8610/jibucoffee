/* 一坨咖啡 後台 manage.html 邏輯（人事 / 薪資 / 營收）*/
(function () {
  'use strict';
  const { sb, requireAuth, signOut, formatCurrency, fmtDate, todayStr, calcOtPay, recalcTotal, toast, escapeHtml, icons, eventIcons } = JB;
  const F = id => document.getElementById(id);

  let ME = null;
  const START_HASH = location.hash.slice(1);   // 一開始的分頁位置（初始化過程會改到 hash，先記下來）
  let staffList = [];
  let categories = [];

  document.getElementById('logout').addEventListener('click', signOut);

  // 分頁切換
  function writeHash(tab, sub) {
    let h = tab;
    if (tab === 'people') h = `people${sub && sub !== 'hr' ? ':' + sub : ''}`;
    else if (tab === 'finance') h = `finance${sub && sub !== 'ledger' ? ':' + sub : ''}`;
    if (location.hash.slice(1) !== h) history.replaceState(null, '', '#' + h);
    renderNav();
  }

  /* 後台導覽（2026-12-05）：主分類 → 功能。type: pane＝本頁分頁、sub＝人事子分頁、fsub＝財務子分頁、link＝另開頁面 */
  const NAV = {
    people: [['sub', 'hr', '員工資料'], ['sub', 'payroll', '薪資'], ['sub', 'attend', '出勤'], ['sub', 'shifts', '班表'], ['sub', 'reviews', '打卡審核'], ['sub', 'announce', '公告']],
    finance: [['fsub', 'ledger', '帳本'], ['fsub', 'handover', '大交班'], ['fsub', 'reports', '財務報表'], ['pane', 'pnl', '損益預測'], ['fsub', 'finset', '財務設定'], ['link', 'sales.html', '營業報表', 'pos']],
    stock: [['pane', 'inventory', '叫貨管理'], ['link', 'stock.html', '庫存量', 'pos']],
    store: [['pane', 'journal', '工作日誌'], ['pane', 'maintenance', '維運紀錄'], ['pane', 'insights', '智慧分析'], ['link', 'recipes.html', '菜單'], ['link', 'pos-admin.html', '收銀設定', 'pos'], ['link', 'tables.html', '桌位管理', 'pos'], ['link', 'customers.html', '客人資料', 'pos'], ['link', 'einvoice.html', '電子發票']],
  };
  const GROUP_OF = { people: 'people', finance: 'finance', pnl: 'finance', inventory: 'stock', journal: 'store', maintenance: 'store', insights: 'store' };
  let navGroup = null, revCount = 0;
  let curPage = null;   // 目前內嵌的頁面（tables.html 等）
  const groupOfPage = url => Object.keys(NAV).find(g => NAV[g].some(it => it[0] === 'link' && it[1] === url)) || 'store';
  function navState() {
    const pane = (document.querySelector('[data-pane]:not(.hidden)') || {}).dataset?.pane || 'people';
    const sub = pane === 'people' ? currentSub() : pane === 'finance' ? curFsub : pane === 'page' ? curPage : pane;
    return { pane, sub, group: pane === 'page' ? groupOfPage(curPage) : (GROUP_OF[pane] || 'people') };
  }
  // 打開內嵌頁面：在第二層分頁下方直接顯示（iframe），高度跟著內容走
  // 有子頁的功能頁（電子發票）：在左側選單多一層，直接切到子頁
  const SUBPAGES = { 'einvoice.html': [['setup', '發票開立設定'], ['match', '字軌對照'], ['books', '字軌管理'], ['list', '開立紀錄']] };
  let curSub = null;
  function openPage(url, sub) {
    curPage = url;
    if (SUBPAGES[url]) curSub = sub || curSub || SUBPAGES[url][1][0]; else curSub = null;
    document.querySelectorAll('[data-pane]').forEach(p => p.classList.toggle('hidden', p.dataset.pane !== 'page'));
    const fr = F('pageFrame'), want = url + '?embed=1';
    if (!fr.src.split('#')[0].endsWith(want)) { fr.style.height = '70vh'; fr.src = want + (curSub ? '#' + curSub : ''); }
    else if (curSub) { try { fr.contentWindow.location.hash = curSub; } catch (_) {} }
    const h = '#page:' + url.replace('.html', '') + (curSub ? ':' + curSub : '');
    if (location.hash !== h) history.replaceState(null, '', h);
    navGroup = null; renderNav();
  }
  F('pageFrame').addEventListener('load', () => {
    const fr = F('pageFrame'); let doc; try { doc = fr.contentDocument; } catch (_) { return; }
    if (!doc) return;
    // 內嵌時讓功能頁吃滿內容寬度、和上面的標題對齊（只在後台內嵌時，收銀 App 的設定內嵌不受影響）
    if (!doc.getElementById('fullEmbed')) { const st = doc.createElement('style'); st.id = 'fullEmbed';
      st.textContent = '@media (min-width:1024px){.wrap{max-width:none!important;padding-left:0!important;padding-right:0!important;padding-top:0!important}.ev{grid-template-columns:1fr!important}.ev-nav{display:none!important}}';   // 電子發票的子選單已經在左側選單，內嵌時藏起來
      doc.head.appendChild(st); }
    const fit = () => { fr.style.height = Math.max(doc.documentElement.scrollHeight, window.innerHeight * .7) + 'px'; };
    fit(); if (window.ResizeObserver) new ResizeObserver(fit).observe(doc.body);
  });
  function renderNav() {
    const st = navState(), g = navGroup || st.group, canPos = !!(ME && ME.can_pos);
    document.querySelectorAll('.ng').forEach(b => { const on = b.dataset.g === g; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
    const items = NAV[g].filter(it => it[3] !== 'pos' || canPos);
    const inPage = items.filter(it => it[0] !== 'link'), links = items.filter(it => it[0] === 'link');
    const isOn = it => g === st.group && ((it[0] === 'pane' && st.pane === it[1]) || (it[0] === 'sub' && st.pane === 'people' && st.sub === it[1]) || (it[0] === 'fsub' && st.pane === 'finance' && st.sub === it[1]) || (it[0] === 'link' && st.pane === 'page' && curPage === it[1]));
    // 全部都是同一排分頁：本頁的、和內嵌的功能頁（不再跳頁、不用按返回）
    F('navItems').innerHTML = items.map(it => `<button class="ni ${isOn(it) ? 'on' : ''}" data-k="${it[0]}" data-v="${it[1]}"${isOn(it) ? ' aria-current="page"' : ''}>${it[2]}${it[1] === 'reviews' && revCount ? `<span class="ni-badge">${revCount}</span>` : ''}</button>`).join('');
    F('navTools').innerHTML = '';
    renderSide(st, canPos);
  }
  // ── 桌機版側邊選單：四個分類可展開，裡面是該分類的功能（和上方分頁同一套資料、同一套點擊邏輯）──
  const GROUPS = [['people', '人事', '<circle cx="9" cy="8.5" r="3"/><path d="M3.5 19c.5-3.4 2.6-5.3 5.5-5.3s5 1.9 5.5 5.3"/><path d="M16 5.8a3 3 0 0 1 0 5.4M18 14c1.6.6 2.6 2.4 2.9 5"/>'],
    ['finance', '財務', '<path d="M12 3.5v17M16.5 7.5c-.5-1.6-2.2-2.5-4.5-2.5-2.6 0-4.5 1.3-4.5 3.4 0 4.6 9.3 2.3 9.3 7.2 0 2.1-2 3.4-4.8 3.4-2.5 0-4.4-1-4.9-2.9"/>'],
    ['stock', '庫存', '<path d="M4 8l8-4 8 4-8 4z"/><path d="M4 8v8l8 4 8-4V8M12 12v8"/>'],
    ['store', '店務', '<path d="M4.5 9.5V19.5h15V9.5"/><path d="M3.5 9.5l2-5h13l2 5c0 1.4-1.1 2.5-2.5 2.5s-2.5-1.1-2.5-2.5c0 1.4-1.1 2.5-2.5 2.5s-2.5-1.1-2.5-2.5c0 1.4-1.1 2.5-2.5 2.5s-2.5-1.1-2.5-2.5z"/><path d="M10 19.5v-4.5h4v4.5"/>']];
  const snOpen = new Set(); let snLast = null;
  function renderSide(st, canPos) {
    if (!F('snGroups')) return;
    if (st.group !== snLast) { snOpen.clear(); snOpen.add(st.group); snLast = st.group; }   // 換到新分類時只展開那一類（之後可以自己展開別的）
    const isOnIn = (g, it) => g === st.group && ((it[0] === 'pane' && st.pane === it[1]) || (it[0] === 'sub' && st.pane === 'people' && st.sub === it[1]) || (it[0] === 'fsub' && st.pane === 'finance' && st.sub === it[1]) || (it[0] === 'link' && st.pane === 'page' && curPage === it[1]));
    const gName = (GROUPS.find(x => x[0] === st.group) || [])[1] || '', cur = NAV[st.group].find(it => isOnIn(st.group, it));
    const subName = cur && SUBPAGES[cur[1]] && (SUBPAGES[cur[1]].find(x => x[0] === curSub) || [])[1], CH = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 4l4 4-4 4"/></svg>';
    if (F('deskTitle')) F('deskTitle').innerHTML = `<span>${gName}</span>${CH}` + (subName ? `<span>${cur[2]}</span>${CH}<b>${subName}</b>` : `<b>${cur ? cur[2] : ''}</b>`);
    F('snGroups').innerHTML = GROUPS.map(([g, name, ic]) => {
      const open = snOpen.has(g), items = NAV[g].filter(it => it[3] !== 'pos' || canPos);
      return `<button class="sn-g ${g === st.group ? 'cur' : ''}" data-g="${g}" aria-expanded="${open}"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${ic}</svg>${name}<svg class="chev" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4"/></svg></button>
        <div class="sn-items ${open ? 'open' : ''}">${items.map(it => { const on = isOnIn(g, it), subs = SUBPAGES[it[1]];
          return `<button class="sn-i ni ${on && !subs ? 'on' : ''} ${on && subs ? 'par' : ''}" data-k="${it[0]}" data-v="${it[1]}"${on && !subs ? ' aria-current="page"' : ''}>${it[2]}${it[1] === 'reviews' && revCount ? `<span class="ni-badge">${revCount}</span>` : ''}</button>`
            + (subs && on ? subs.map(([k, n]) => `<button class="sn-i sn-sub ${curSub === k ? 'on' : ''}" data-k="link" data-v="${it[1]}" data-sub="${k}"${curSub === k ? ' aria-current="page"' : ''}>${n}</button>`).join('') : ''); }).join('')}</div>`;
    }).join('');
  }
  F('snGroups') && F('snGroups').addEventListener('click', e => {
    const gb = e.target.closest('.sn-g');
    if (gb) { const g = gb.dataset.g; snOpen.has(g) ? snOpen.delete(g) : snOpen.add(g); return renderNav(); }
    const b = e.target.closest('.sn-i'); if (!b) return;
    if (b.dataset.k === 'link') return openPage(b.dataset.v, b.dataset.sub);
    if (b.dataset.k === 'sub') activateTab('people', b.dataset.v);
    else if (b.dataset.k === 'fsub') activateTab('finance', b.dataset.v);
    else activateTab(b.dataset.v);
  });
  F('snOut') && F('snOut').addEventListener('click', () => F('logout').click());
  document.querySelectorAll('.ng').forEach(b => b.addEventListener('click', () => {
    const g = b.dataset.g, st = navState();
    if (g === st.group) { navGroup = null; return renderNav(); }
    navGroup = null;
    const first = NAV[g].find(it => it[0] !== 'link');
    if (first[0] === 'sub') activateTab('people', first[1]);
    else if (first[0] === 'fsub') activateTab('finance', first[1]);
    else activateTab(first[1]);
  }));
  document.getElementById('navItems').addEventListener('click', e => {
    const b = e.target.closest('button.ni'); if (!b) return;
    if (b.dataset.k === 'link') return openPage(b.dataset.v);
    if (b.dataset.k === 'sub') activateTab('people', b.dataset.v);
    else if (b.dataset.k === 'fsub') activateTab('finance', b.dataset.v);
    else activateTab(b.dataset.v);
  });
  function currentSub() {
    const a = document.querySelector('.subtab.active');
    return a ? a.dataset.sub : 'hr';
  }
  function activateSub(name) {
    if (!document.querySelector(`.subtab[data-sub="${name}"]`)) name = 'hr';
    document.querySelectorAll('.subtab').forEach(x => x.classList.toggle('active', x.dataset.sub === name));
    document.querySelectorAll('[data-subpane]').forEach(p => p.classList.toggle('hidden', p.dataset.subpane !== name));
    if (name === 'payroll') loadPayrollMonth();
    if (name === 'reviews') loadReviews();
    if (name === 'attend') loadAttendanceSummary();
    if (name === 'shifts') loadShifts();
    if (name === 'announce') loadAnnounce();
    writeHash('people', name);
  }
  // 財務分頁的子分頁（帳本 / 財務報表 / 財務設定）
  let curFsub = 'ledger';
  function activateFsub(name) {
    if (!document.querySelector(`.fsubtab[data-fsub="${name}"]`)) name = 'ledger';
    curFsub = name;
    document.querySelectorAll('.fsubtab').forEach(x => x.classList.toggle('active', x.dataset.fsub === name));
    document.querySelectorAll('[data-fsubpane]').forEach(p => p.classList.toggle('hidden', p.dataset.fsubpane !== name));
    if (name === 'ledger' || name === 'finset') loadLedger(); // 兩者都要帳戶清單（歸戶下拉）
    if (name === 'handover') loadHandover();
    if (name === 'reports') loadReports();
    writeHash('finance', name);
  }
  function activateTab(name, sub) {
    if (!document.querySelector(`.tab[data-tab="${name}"]`)) name = 'people';
    document.querySelectorAll('.tab').forEach(x => x.classList.toggle('active', x.dataset.tab === name));
    document.querySelectorAll('[data-pane]').forEach(p => p.classList.toggle('hidden', p.dataset.pane !== name));
    if (name === 'pnl') loadPnl();
    if (name === 'inventory') loadInventory();
    if (name === 'maintenance') loadMaintenance();
    if (name === 'journal') loadJournal();
    if (name === 'insights') loadInsights();
    if (name === 'people') activateSub(sub || currentSub());
    else if (name === 'finance') activateFsub(sub || curFsub);
    else writeHash(name);
  }

  document.querySelectorAll('.tab[data-tab]').forEach(t => t.addEventListener('click', () => activateTab(t.dataset.tab)));
  document.querySelectorAll('.subtab').forEach(t => t.addEventListener('click', () => activateSub(t.dataset.sub)));
  document.querySelectorAll('.fsubtab').forEach(t => t.addEventListener('click', () => activateFsub(t.dataset.fsub)));

  (async () => {
    const auth = await requireAuth({ role: 'owner' });
    if (!auth) return;
    ME = auth.staff;
    // 收銀設定、桌位管理：測試期只給 can_pos 帳號（db/58）
    renderNav();
    F('who').textContent = ME.name; F('snWho').textContent = ME.name; F('snAv').textContent = (ME.name || '').slice(-1);
    F('app').style.opacity = 1;
    const { data: cats } = await sb.from('payroll_categories').select('*').order('created_at');
    categories = cats || [];
    await loadStaff();
    initPayrollNav();
    initAttendNav();
    initShiftNav();
    refreshReviewBadge();
    // 還原重整前所在的分頁（網址 hash）
    const hp = START_HASH.split(':');
    if (hp[0] === 'page' && hp[1]) openPage(hp[1] + '.html', hp[2]); else activateTab(hp[0] || 'people', hp[1]);
  })();

  async function loadStaff() {
    const { data } = await sb.from('staff').select('*').order('created_at');
    staffList = data || [];
    renderEmpList();
    renderPayEmpList();
  }

  /* ============================================================
   * 1) 人事管理
   * ========================================================== */
  function renderEmpList() {
    F('hrCount').textContent = staffList.length;
    F('empList').innerHTML = staffList.map(s => `
      <div class="list-row" data-id="${s.id}">
        <div class="flex">
          <div class="avatar">${escapeHtml((s.name || '?').slice(0,1))}</div>
          <div>
            <div style="font-weight:500">${escapeHtml(s.name)} ${s.role === 'owner' ? '<span class="badge badge-ok">管理者</span>' : ''} ${s.is_active === false ? '<span class="badge badge-wait">停用</span>' : ''}</div>
            <div class="faint">${escapeHtml(s.position || s.department || s.email || '')}</div>
          </div>
        </div>
        <span class="faint">${s.base_salary ? formatCurrency(s.base_salary) : ''} ›</span>
      </div>`).join('') || '<div class="list-row muted faint">尚無員工，點右上「新增員工」</div>';
    F('empList').querySelectorAll('.list-row[data-id]').forEach(row =>
      row.addEventListener('click', () => openEmpModal(row.dataset.id)));
  }

  const EMP_FIELDS = ['name','employee_no','role','department','position','hire_date','phone','employ_type','base_salary','hourly_rate','insured_salary','labor_insurance','health_insurance','pension','birthday','id_number','address','emergency_contact','emergency_phone','emergency_relation','bank_name','bank_account','bank_account_name'];
  let editingId = null;

  let origEmail = '';
  F('addEmp').addEventListener('click', () => openEmpModal(null));
  F('empCancel').addEventListener('click', () => F('empModal').classList.remove('show'));
  F('genPw').addEventListener('click', () => { F('e_password').value = randPw(); });

  function randPw() {
    const c = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
    let s = ''; const a = crypto.getRandomValues(new Uint32Array(8));
    for (let i = 0; i < 8; i++) s += c[a[i] % c.length];
    return s;
  }

  function openEmpModal(id) {
    editingId = id;
    const s = id ? staffList.find(x => x.id === id) : null;
    F('empModalTitle').textContent = s ? '編輯員工' : '新增員工';
    F('e_err').textContent = '';
    // 密碼欄只在新增時出現；email 兩種模式都可填／改
    F('pwField').style.display = s ? 'none' : 'block';
    F('e_email').value = s ? (s.email || '') : '';
    F('e_password').value = s ? '' : randPw();
    origEmail = s ? (s.email || '') : '';
    EMP_FIELDS.forEach(k => { if (F('e_' + k)) F('e_' + k).value = (s && s[k] != null) ? s[k] : (k === 'role' ? 'employee' : k === 'employ_type' ? 'FT' : ''); });
    F('e_can_daily_close').checked = !!(s && s.can_daily_close);

    // 編輯模式的額外動作（重設密碼 / 停用）
    const extra = F('editExtra'); extra.innerHTML = '';
    if (s) {
      const rp = document.createElement('button');
      rp.className = 'btn btn-ghost btn-sm'; rp.textContent = '重設密碼';
      rp.onclick = () => resetPassword(s);
      extra.appendChild(rp);
      const tg = document.createElement('button');
      tg.className = 'btn btn-ghost btn-sm';
      tg.textContent = s.is_active === false ? '重新啟用' : '停用';
      tg.onclick = () => toggleActive(s);
      extra.appendChild(tg);
    }
    F('empModal').classList.add('show');
  }

  function collectEmp() {
    const p = {};
    EMP_FIELDS.forEach(k => {
      let v = F('e_' + k) ? F('e_' + k).value.trim() : '';
      if (k === 'base_salary' || k === 'hourly_rate') v = v === '' ? 0 : Number(v);
      else if (k === 'insured_salary') v = v === '' ? null : Number(v);
      else if (k === 'employ_type') v = v || 'FT';
      else if (v === '') v = null;
      p[k] = v;
    });
    return p;
  }

  F('empSave').addEventListener('click', async () => {
    const btn = F('empSave'); F('e_err').textContent = '';
    const profile = collectEmp();
    profile.can_daily_close = F('e_can_daily_close').checked;
    if (!profile.name) { F('e_err').textContent = '請填姓名'; return; }
    btn.disabled = true; btn.textContent = '儲存中…';

    if (editingId) {
      const newEmail = F('e_email').value.trim();
      if (!newEmail) { btn.disabled = false; btn.textContent = '儲存'; F('e_err').textContent = '請填登入 Email'; return; }
      // email 有變更 → 走後端同步改 auth 帳號 + staff
      if (newEmail !== origEmail) {
        const { data, error: fErr } = await sb.functions.invoke('staff-admin', { body: { action: 'update_email', user_id: editingId, email: newEmail } });
        if (fErr || (data && data.error)) { btn.disabled = false; btn.textContent = '儲存'; F('e_err').textContent = '修改 Email 失敗：' + (data?.error || fErr.message); return; }
        origEmail = newEmail;
      }
      const { error } = await sb.from('staff').update(profile).eq('id', editingId);
      btn.disabled = false; btn.textContent = '儲存';
      if (error) { F('e_err').textContent = '儲存失敗：' + error.message; return; }
      toast('✅ 已更新'); F('empModal').classList.remove('show'); await loadStaff();
    } else {
      const email = F('e_email').value.trim();
      const password = F('e_password').value.trim();
      if (!email || !password) { btn.disabled = false; btn.textContent = '儲存'; F('e_err').textContent = '請填登入 Email 與臨時密碼'; return; }
      profile.email = email;
      const { data, error } = await sb.functions.invoke('staff-admin', { body: { action: 'create', email, password, profile } });
      btn.disabled = false; btn.textContent = '儲存';
      if (error || (data && data.error)) {
        F('e_err').textContent = '建立失敗：' + (data?.error || error.message);
        return;
      }
      F('empModal').classList.remove('show');
      toast('✅ 已建立帳號');
      alert(`已建立員工帳號：\n\nEmail：${email}\n臨時密碼：${password}\n\n請把這組帳密交給員工，並提醒他登入後到「個人資料」確認資料。`);
      await loadStaff();
    }
  });

  async function resetPassword(s) {
    const pw = prompt(`為「${s.name}」設定新密碼（直接交給員工）：`, randPw());
    if (!pw) return;
    const { data, error } = await sb.functions.invoke('staff-admin', { body: { action: 'reset_password', user_id: s.id, password: pw } });
    if (error || (data && data.error)) { toast('重設失敗：' + (data?.error || error.message), 'error'); return; }
    alert(`已重設「${s.name}」的密碼為：\n\n${pw}\n\n請交給員工。`);
  }

  async function toggleActive(s) {
    const next = !(s.is_active === false) ? false : true;
    const { error } = await sb.from('staff').update({ is_active: next }).eq('id', s.id);
    if (error) { toast('操作失敗：' + error.message, 'error'); return; }
    toast(next ? '已重新啟用' : '已停用');
    F('empModal').classList.remove('show'); await loadStaff();
  }

  /* ============================================================
   * 2) 薪資計算
   * ========================================================== */
  let pYear, pMonth, monthRecords = [], selectedEmpId = null, editRec = null, editItems = [], editEmp = null;
  let tempMonthRows = [], tempLedgerMap = {};   // 臨時PT：本月班次 + 已記帳的發放（source_id -> ledger entry）
  function ymRange(y, m) {
    const endD = new Date(y, m, 0);
    return [`${y}-${String(m).padStart(2, '0')}-01`, `${endD.getFullYear()}-${String(endD.getMonth() + 1).padStart(2, '0')}-${String(endD.getDate()).padStart(2, '0')}`];
  }

  function initPayrollNav() {
    const d = new Date();
    // 預設為上個月（本月發上個月薪資）
    pYear = d.getMonth() === 0 ? d.getFullYear() - 1 : d.getFullYear();
    pMonth = d.getMonth() === 0 ? 12 : d.getMonth();
    F('pm-prev').addEventListener('click', () => { shiftMonth(-1); });
    F('pm-next').addEventListener('click', () => { shiftMonth(1); });
  }
  function shiftMonth(dir) {
    let m = pMonth + dir, y = pYear;
    if (m < 1) { m = 12; y--; } if (m > 12) { m = 1; y++; }
    pYear = y; pMonth = m; selectedEmpId = null;
    loadPayrollMonth();
  }
  function renderPayEmpList() {
    const tCount = tempMonthRows.length, tTotal = tempMonthRows.reduce((sum, r) => sum + tempPtPay(r), 0);
    F('payEmpList').innerHTML = staffList.filter(s => s.is_active !== false).map(s => {
      const rec = monthRecords.find(r => r.staff_id === s.id);
      return `<div class="list-row ${selectedEmpId === s.id ? 'active' : ''}" data-id="${s.id}">
        <div><div style="font-weight:500">${escapeHtml(s.name)}</div><div class="faint">${escapeHtml(s.position || '')}</div></div>
        ${rec ? `<span class="badge badge-ok">${formatCurrency(rec.total_pay)}</span>` : '<span class="badge badge-wait">未計算</span>'}
      </div>`;
    }).join('') + `<div class="list-row ${selectedEmpId === '__temp__' ? 'active' : ''}" data-id="__temp__" style="border-top:2px solid var(--line)">
        <div><div style="font-weight:500">臨時PT</div><div class="faint">${tCount ? tCount + ' 班次・打卡自動計薪' : '本月沒排臨時PT'}</div></div>
        ${tCount ? `<span class="badge badge-ok">${formatCurrency(tTotal)}</span>` : '<span class="badge badge-wait">—</span>'}
      </div>`;
    F('payEmpList').querySelectorAll('.list-row[data-id]').forEach(row =>
      row.addEventListener('click', () => selectEmp(row.dataset.id)));
  }

  async function loadPayrollMonth() {
    F('pm-label').textContent = `薪資所屬 ${pYear}年${pMonth}月`;
    F('pm-paylabel').textContent = `${pMonth === 12 ? pYear + 1 : pYear}年${pMonth === 12 ? 1 : pMonth + 1}月發放`;
    const [start, endStr] = ymRange(pYear, pMonth);
    const [{ data }, { data: tp }] = await Promise.all([
      sb.from('payroll_records').select('*').eq('year', pYear).eq('month', pMonth),
      sb.from('temp_pt_shifts').select('*').gte('work_date', start).lte('work_date', endStr).order('work_date').order('start_time'),
    ]);
    monthRecords = data || []; tempMonthRows = tp || [];
    renderPayEmpList();
    if (selectedEmpId) selectEmp(selectedEmpId); else F('payDetail').innerHTML = '<div class="card center-screen muted faint">← 選擇左側員工開始計算</div>';
  }

  // ── 打卡工時規則：以班表排定上/下班時間為基準，整點/半點為單位，15 分寬限 ──
  // 早到不算(從排定上班算)；晚到 ≤15 分仍從排定算，>15 分以最近半點計。
  // 下班準時 ±15 分算到排定；早退或加班 >15 分以最近半點計。無排班時間則打卡四捨五入到最近半點。
  const _roundHalf = m => Math.round(m / 30) * 30;
  const _clockMin = ts => { const d = new Date(ts); return d.getHours() * 60 + d.getMinutes(); };
  const _hhmmMin = s => { if (!s) return null; const m = String(s).match(/(\d{1,2}):(\d{2})/); return m ? (+m[1] * 60 + +m[2]) : null; };
  function workedMinutes(clockIn, clockOut, ss, se) {
    if (!(clockIn && clockOut)) return 0;
    const inM = _clockMin(clockIn); let outM = _clockMin(clockOut); if (outM < inM) outM += 1440;
    if (ss != null && se != null && se < ss) se += 1440;
    const GR = 15;
    const effStart = (ss == null) ? _roundHalf(inM) : (inM <= ss + GR ? ss : _roundHalf(inM));
    const effEnd = (se == null) ? _roundHalf(outM) : ((outM >= se - GR && outM <= se + GR) ? se : _roundHalf(outM));
    let w = effEnd - effStart; if (w < 0) w += 1440;
    return Math.max(0, w);
  }
  // 把某月 shifts 整理成 { work_date: {ss, se} }（取當天最早上班、最晚下班）
  function schByDateOf(shifts) {
    const map = {};
    (shifts || []).forEach(s => {
      const ss = _hhmmMin(s.start_time), se = _hhmmMin(s.end_time);
      const cur = map[s.work_date] || { ss: null, se: null };
      if (ss != null) cur.ss = cur.ss == null ? ss : Math.min(cur.ss, ss);
      if (se != null) cur.se = cur.se == null ? se : Math.max(cur.se, se);
      map[s.work_date] = cur;
    });
    return map;
  }

  // 加總某員工某月打卡時數，依班表排定時間套工時規則，並依當天是否「雙倍薪資」分流。
  // 規則：某天只要有任一雙倍班 → 該天打卡工時全算雙倍。回傳 {normal, double, total}（小時，一位小數）
  async function attendanceHours(staffId, year, month) {
    const start = `${year}-${String(month).padStart(2, '0')}-01`;
    const endD = new Date(year, month, 0);
    const endStr = `${endD.getFullYear()}-${String(endD.getMonth() + 1).padStart(2, '0')}-${String(endD.getDate()).padStart(2, '0')}`;
    const [{ data: att }, { data: sh }, { data: adj }] = await Promise.all([
      sb.from('attendance').select('work_date,clock_in,clock_out').eq('staff_id', staffId).gte('work_date', start).lte('work_date', endStr),
      sb.from('shifts').select('work_date,is_double_pay,start_time,end_time').eq('staff_id', staffId).gte('work_date', start).lte('work_date', endStr),
      sb.from('attendance_adjustments').select('work_date,minutes').eq('staff_id', staffId).gte('work_date', start).lte('work_date', endStr),
    ]);
    const doubleDays = new Set((sh || []).filter(s => s.is_double_pay).map(s => s.work_date));
    const sch = schByDateOf(sh);
    const adjByDate = {}; (adj || []).forEach(x => { adjByDate[x.work_date] = Number(x.minutes); });
    let nMin = 0, dMin = 0;
    (att || []).forEach(a => {
      const sc = sch[a.work_date] || { ss: null, se: null };
      const auto = workedMinutes(a.clock_in, a.clock_out, sc.ss, sc.se);
      const m = (adjByDate[a.work_date] != null) ? adjByDate[a.work_date] : auto;  // 審核修正覆蓋自動計算
      if (doubleDays.has(a.work_date)) dMin += m; else nMin += m;
    });
    const r = x => Math.round(x / 60 * 10) / 10;
    return { normal: r(nMin), double: r(dMin), total: r(nMin + dMin) };
  }

  // ── 臨時PT：工時 = 審核修正優先，否則依打卡＋該班排定時間套同一套工時規則；薪資 = 時薪 × 小時 ──
  function tempPtMinutes(s) {
    if (s.adj_minutes != null && s.adj_minutes !== '') return Number(s.adj_minutes) || 0;
    return workedMinutes(s.clock_in, s.clock_out, _hhmmMin(s.start_time), _hhmmMin(s.end_time));
  }
  function tempPtPay(s) { return Math.round(Number(s.hourly_rate || 0) * tempPtMinutes(s) / 60); }

  async function selectEmp(empId) {
    selectedEmpId = empId;
    renderPayEmpList();
    if (empId === '__temp__') { editEmp = null; editRec = null; editItems = []; await ensureAccounts(); await renderTempPayDetail(); return; }
    const emp = staffList.find(s => s.id === empId);
    editEmp = emp;
    await ensureAccounts();
    const isPT = emp.employ_type === 'PT';
    const existing = monthRecords.find(r => r.staff_id === empId);
    if (existing) {
      const { data: items } = await sb.from('payroll_items').select('*').eq('payroll_id', existing.id);
      editRec = { ...existing };
      if (isPT && !editRec.hourly_rate) editRec.hourly_rate = emp.hourly_rate || 0;
      editItems = items || [];
    } else if (isPT) {
      const h = await attendanceHours(empId, pYear, pMonth);   // 自動帶入打卡時數（一般/雙倍分流）
      editRec = {
        staff_id: empId, year: pYear, month: pMonth, base_salary: 0, work_days: 0,
        work_hours: h.normal, double_hours: h.double, makeup_hours: 0, makeup_double_hours: 0,
        hourly_rate: emp.hourly_rate || 0, ot_weekday_minutes: 0, ot_restday_minutes: 0, ot_pay: 0, total_pay: 0, note: '',
      };
      editItems = [];
    } else {
      editRec = {
        staff_id: empId, year: pYear, month: pMonth,
        base_salary: emp.base_salary || 0, work_days: 0,
        ot_weekday_minutes: 0, ot_restday_minutes: 0, ot_pay: 0, total_pay: emp.base_salary || 0, note: '',
      };
      editItems = [];
    }
    recalcPay();
    renderPayDetail(emp);
  }

  // 依雇用類型計算：PT=時薪×時數；FT=月薪+加班費。結果寫回 editRec。
  function recalcPay() {
    const add = editItems.filter(i => i.type === 'addition').reduce((s, i) => s + num(i.amount), 0);
    const ded = editItems.filter(i => i.type === 'deduction').reduce((s, i) => s + num(i.amount), 0);
    if (editEmp && editEmp.employ_type === 'PT') {
      const rate = editRec.hourly_rate || 0;
      const nH = (editRec.work_hours || 0) + (editRec.makeup_hours || 0);
      const dH = (editRec.double_hours || 0) + (editRec.makeup_double_hours || 0);
      const base = Math.round(rate * nH + rate * 2 * dH);
      editRec.base_salary = base; editRec.ot_pay = 0;
      editRec.total_pay = Math.round(base + add - ded);
    } else {
      const { otPay, total } = recalcTotal(editRec, editItems);
      editRec.ot_pay = otPay; editRec.total_pay = total;
    }
  }

  function renderPayDetail(emp) {
    const r = editRec;
    const isPT = emp.employ_type === 'PT';
    const hr = (r.base_salary || 0) / 240;
    const basicCard = isPT ? `
      <div class="card">
        <h2 class="card-h">${escapeHtml(emp.name)} <span class="badge badge-wait">PT 時薪制</span> — ${pYear}/${String(pMonth).padStart(2,'0')} 薪資</h2>
        <div class="grid3">
          <div class="field"><label class="label">時薪</label><input class="input" type="number" id="f_hourly" value="${r.hourly_rate || ''}"></div>
          <div class="field"><label class="label">一般時數 <button type="button" id="f_pullhours" class="btn btn-ghost btn-sm" style="padding:1px 8px;font-size:11px;margin-left:4px">↻ 帶入打卡</button></label><input class="input" type="number" id="f_hours" value="${r.work_hours || ''}"></div>
          <div class="field"><label class="label">🌟 雙倍時數（×2）</label><input class="input" type="number" id="f_double" value="${r.double_hours || ''}"></div>
        </div>
        <div class="grid3 mt8">
          <div class="field"><label class="label" style="color:var(--muted)">時薪</label><input class="input" readonly value="${r.hourly_rate || 0}"></div>
          <div class="field"><label class="label">需補時數 <span class="faint" style="font-size:10px">無打卡手動補</span></label><input class="input" type="number" id="f_makeup" value="${r.makeup_hours || ''}"></div>
          <div class="field"><label class="label">🌟 雙倍需補時數</label><input class="input" type="number" id="f_makeup_double" value="${r.makeup_double_hours || ''}"></div>
        </div>
        <div class="field mt8"><label class="label">薪資小計（(一般+需補)×時薪 ＋ (雙倍+雙倍需補)×時薪×2）</label><input class="input" readonly id="f_basepay" value="${formatCurrency(r.base_salary || 0)}"></div>
      </div>` : `
      <div class="card">
        <h2 class="card-h">${escapeHtml(emp.name)} — ${pYear}/${String(pMonth).padStart(2,'0')} 薪資</h2>
        <div class="grid3">
          <div class="field"><label class="label">月薪（底薪）</label><input class="input" type="number" id="f_base" value="${r.base_salary || ''}"></div>
          <div class="field"><label class="label">出勤天數</label><input class="input" type="number" id="f_days" value="${r.work_days || ''}"></div>
          <div class="field"><label class="label">時薪（底薪÷240）</label><input class="input" readonly value="${hr.toFixed(2)}"></div>
          <div class="field"><label class="label">平日加班（分鐘）</label><input class="input" type="number" id="f_wd" value="${r.ot_weekday_minutes || ''}"></div>
          <div class="field"><label class="label">休息日加班（分鐘）</label><input class="input" type="number" id="f_rd" value="${r.ot_restday_minutes || ''}"></div>
          <div class="field"><label class="label">加班費小計</label><input class="input" readonly id="f_otpay" value="${formatCurrency(r.ot_pay || 0)}"></div>
        </div>
        <div id="otDetail"></div>
      </div>`;
    F('payDetail').innerHTML = basicCard + `
      <div class="card">
        <div class="row-between" style="margin-bottom:10px">
          <h2 class="card-h" style="margin:0">自訂項目（獎金/扣款）</h2>
          <div class="flex">
            <button class="btn btn-ghost btn-sm" id="addAdd">＋ 加項</button>
            <button class="btn btn-ghost btn-sm" id="addDed">＋ 減項</button>
          </div>
        </div>
        <div id="itemList"></div>
      </div>
      <div class="card">
        <div class="row-between">
          <h2 class="card-h" style="margin:0">本月薪資合計</h2>
          <div style="font-family:var(--f-serif);font-size:24px;font-weight:700;color:var(--accent-deep)" id="f_total">${formatCurrency(r.total_pay || 0)}</div>
        </div>
        <div class="field mt8"><label class="label">備註 <span class="faint" style="font-size:10px">會顯示在薪資單上</span></label><textarea class="input" id="f_note" rows="2">${escapeHtml(r.note || '')}</textarea></div>
        <button class="btn btn-primary btn-block" id="saveRec">儲存薪資記錄</button>
        <button class="btn btn-block" id="genPayslip" style="margin-top:8px">🧾 生成薪資單（檢視 / 下載 / 員工可看）</button>
      </div>
      <div class="card">
        <h2 class="card-h">薪資發放紀錄</h2>
        <div id="payBox"></div>
      </div>
      <div class="card">
        <h2 class="card-h">本月打卡明細 <span class="faint" id="payAttSum"></span></h2>
        <div style="overflow-x:auto">
          <table class="tbl" id="payAttTable">
            <thead><tr><th>日期</th><th>上班</th><th>下班</th><th class="num">工時(自動)</th><th class="num">審核修正（小時）</th></tr></thead>
            <tbody><tr><td colspan="4" class="muted faint">載入中…</td></tr></tbody>
          </table>
        </div>
      </div>`;

    if (emp.employ_type === 'PT') {
      F('f_hourly').addEventListener('input', () => updateField('hourly_rate', num(F('f_hourly').value)));
      F('f_hours').addEventListener('input', () => updateField('work_hours', num(F('f_hours').value)));
      F('f_double').addEventListener('input', () => updateField('double_hours', num(F('f_double').value)));
      F('f_makeup').addEventListener('input', () => updateField('makeup_hours', num(F('f_makeup').value)));
      F('f_makeup_double').addEventListener('input', () => updateField('makeup_double_hours', num(F('f_makeup_double').value)));
      F('f_pullhours').addEventListener('click', async () => {
        const h = await attendanceHours(editRec.staff_id, pYear, pMonth);
        F('f_hours').value = h.normal; F('f_double').value = h.double;
        editRec.work_hours = h.normal; editRec.double_hours = h.double;
        refreshTotals();
        toast(`已帶入打卡：一般 ${h.normal}h${h.double ? `、雙倍 ${h.double}h` : ''}`);
      });
    } else {
      F('f_base').addEventListener('input', () => updateField('base_salary', num(F('f_base').value)));
      F('f_days').addEventListener('input', () => { editRec.work_days = num(F('f_days').value); });
      F('f_wd').addEventListener('input', () => updateField('ot_weekday_minutes', num(F('f_wd').value)));
      F('f_rd').addEventListener('input', () => updateField('ot_restday_minutes', num(F('f_rd').value)));
    }
    F('f_note').addEventListener('input', () => { editRec.note = F('f_note').value; });
    F('addAdd').addEventListener('click', () => { editItems.push({ name: '', amount: 0, type: 'addition' }); renderItems(); refreshTotals(); });
    F('addDed').addEventListener('click', () => { editItems.push({ name: '', amount: 0, type: 'deduction' }); renderItems(); refreshTotals(); });
    F('saveRec').addEventListener('click', saveRecord);
    F('genPayslip').addEventListener('click', () => {
      if (!editRec.id) { toast('請先「儲存薪資記錄」，再生成薪資單', 'error'); return; }
      window.open('payslip.html?id=' + editRec.id, '_blank');
    });
    renderItems(); renderOtDetail(); renderPayBox();
    loadPayAttendance(editRec.staff_id);
  }

  async function loadPayAttendance(staffId) {
    const start = `${pYear}-${String(pMonth).padStart(2, '0')}-01`;
    const endD = new Date(pYear, pMonth, 0);
    const endStr = `${endD.getFullYear()}-${String(endD.getMonth() + 1).padStart(2, '0')}-${String(endD.getDate()).padStart(2, '0')}`;
    const [{ data }, { data: sh }, { data: adj }] = await Promise.all([
      sb.from('attendance').select('*').eq('staff_id', staffId).gte('work_date', start).lte('work_date', endStr).order('work_date'),
      sb.from('shifts').select('work_date,start_time,end_time').eq('staff_id', staffId).gte('work_date', start).lte('work_date', endStr),
      sb.from('attendance_adjustments').select('work_date,minutes,note').eq('staff_id', staffId).gte('work_date', start).lte('work_date', endStr),
    ]);
    if (!F('payAttTable')) return;
    const recs = data || [];
    const sch = schByDateOf(sh);
    const adjMap = {}; (adj || []).forEach(x => { adjMap[x.work_date] = { m: Number(x.minutes), note: x.note || '' }; });
    const WEEK = ['日', '一', '二', '三', '四', '五', '六'];
    const hhmm = t => t ? new Date(t).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' }) : '—';
    const fmtHM = m => `${Math.floor(m / 60)}h${m % 60}m`;
    let totalMin = 0;
    const body = recs.map(a => {
      const hasPunch = a.clock_in && a.clock_out;
      const sc = sch[a.work_date] || {};
      const auto = hasPunch ? workedMinutes(a.clock_in, a.clock_out, sc.ss, sc.se) : 0;
      const ov = adjMap[a.work_date];
      totalMin += ov ? ov.m : auto;
      return `<tr>
        <td style="white-space:nowrap">${a.work_date.replace(/-/g,'/').slice(5)} (${WEEK[new Date(a.work_date).getDay()]})</td>
        <td>${hhmm(a.clock_in)}</td><td>${hhmm(a.clock_out)}</td>
        <td class="num"${ov ? ' style="text-decoration:line-through;color:#aaa"' : ''}>${hasPunch ? fmtHM(auto) : '—'}</td>
        <td class="num" style="white-space:nowrap">
          <input class="input" type="number" step="0.5" min="0" style="width:60px;display:inline-block;padding:5px 6px" data-adj="${a.work_date}" placeholder="${hasPunch ? (auto/60) : '0'}" value="${ov ? (ov.m/60) : ''}">
          <input class="input" style="width:96px;display:inline-block;padding:5px 6px;margin-left:4px" data-adjnote="${a.work_date}" placeholder="原因" value="${escapeHtml(ov ? ov.note : '')}">
        </td>
      </tr>`;
    }).join('');
    F('payAttTable').querySelector('tbody').innerHTML = recs.length ? body : '<tr><td colspan="5" class="muted faint">本月無打卡紀錄</td></tr>';
    if (F('payAttSum')) F('payAttSum').textContent = recs.length ? `— 合計 ${Math.round(totalMin / 60 * 10) / 10} 小時` : '';
    F('payAttTable').querySelectorAll('input[data-adj]').forEach(inp => inp.addEventListener('change', () => saveAdj(staffId, inp.dataset.adj)));
    F('payAttTable').querySelectorAll('input[data-adjnote]').forEach(inp => inp.addEventListener('change', () => saveAdj(staffId, inp.dataset.adjnote)));
  }

  // 審核修正：老闆手動改某天工時（清空=回自動計算），存後自動重帶薪資時數
  async function saveAdj(staffId, date) {
    const hInp = document.querySelector(`#payAttTable input[data-adj="${date}"]`);
    const nInp = document.querySelector(`#payAttTable input[data-adjnote="${date}"]`);
    const hv = hInp ? hInp.value.trim() : '';
    const note = nInp ? nInp.value.trim() : '';
    if (hv === '') {
      await sb.from('attendance_adjustments').delete().eq('staff_id', staffId).eq('work_date', date);
      toast('已移除審核修正（回自動計算）');
    } else {
      const { error } = await sb.from('attendance_adjustments')
        .upsert({ staff_id: staffId, work_date: date, minutes: Math.round(Number(hv) * 60), note: note || null }, { onConflict: 'staff_id,work_date' });
      if (error) { toast('儲存失敗：' + error.message, 'error'); return; }
      toast('已存審核修正');
    }
    const h = await attendanceHours(staffId, pYear, pMonth);
    editRec.work_hours = h.normal; editRec.double_hours = h.double;
    if (F('f_hours')) F('f_hours').value = h.normal;
    if (F('f_double')) F('f_double').value = h.double;
    refreshTotals();
    loadPayAttendance(staffId);
  }

  const num = v => Number(v) || 0;
  function updateField(k, v) { editRec[k] = v; refreshTotals(); renderOtDetail(); }
  function refreshTotals() {
    recalcPay();
    if (F('f_otpay')) F('f_otpay').value = formatCurrency(editRec.ot_pay || 0);
    if (F('f_basepay')) F('f_basepay').value = formatCurrency(editRec.base_salary || 0);
    if (F('f_total')) F('f_total').textContent = formatCurrency(editRec.total_pay || 0);
  }
  function renderOtDetail() {
    if (!F('otDetail')) return;   // PT 沒有加班明細區
    const r = editRec, hr = (r.base_salary || 0) / 240;
    const wdH = (r.ot_weekday_minutes || 0) / 60, rdH = (r.ot_restday_minutes || 0) / 60;
    if (!(wdH > 0 || rdH > 0)) { F('otDetail').innerHTML = ''; return; }
    let h = '<div class="ot-detail"><div style="font-weight:600;color:var(--accent-deep);margin-bottom:4px">加班費明細（勞基法§24）</div>';
    if (wdH > 0) {
      h += `<div>平日前2h：${Math.min(wdH,2).toFixed(2)}h × ${hr.toFixed(2)} × 4/3 = <b>${formatCurrency(Math.min(wdH,2)*hr*4/3)}</b></div>`;
      if (wdH > 2) h += `<div>平日2h後：${(wdH-2).toFixed(2)}h × ${hr.toFixed(2)} × 5/3 = <b>${formatCurrency((wdH-2)*hr*5/3)}</b></div>`;
    }
    if (rdH > 0) {
      h += `<div>休息日前2h：${Math.min(rdH,2).toFixed(2)}h × ${hr.toFixed(2)} × (1+4/3) = <b>${formatCurrency(Math.min(rdH,2)*hr*(1+4/3))}</b></div>`;
      if (rdH > 2) h += `<div>休息日2~8h：${(Math.min(rdH,8)-2).toFixed(2)}h × ${hr.toFixed(2)} × (1+5/3) = <b>${formatCurrency((Math.min(rdH,8)-2)*hr*(1+5/3))}</b></div>`;
      if (rdH > 8) h += `<div>休息日>8h：${(rdH-8).toFixed(2)}h × ${hr.toFixed(2)} × (1+8/3) = <b>${formatCurrency((rdH-8)*hr*(1+8/3))}</b></div>`;
    }
    F('otDetail').innerHTML = h + '</div>';
  }
  function renderItems() {
    if (!editItems.length) { F('itemList').innerHTML = '<p class="faint">點右上角新增獎金、全勤或扣項</p>'; return; }
    F('itemList').innerHTML = editItems.map((it, i) => `
      <div class="item-row">
        <span class="badge ${it.type === 'addition' ? 'badge-add' : 'badge-ded'}">${it.type === 'addition' ? '加' : '減'}</span>
        <select class="input" data-i="${i}" data-f="name" style="flex:1">
          <option value="">選擇項目…</option>
          ${categories.filter(c => c.type === it.type).map(c => `<option ${c.name === it.name ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
          ${it.name && !categories.some(c => c.type === it.type && c.name === it.name) ? `<option selected>${escapeHtml(it.name)}</option>` : ''}
          <option value="__add__">＋ 新增類別…</option>
        </select>
        <input class="input" style="width:110px" type="number" placeholder="金額" data-i="${i}" data-f="amount" value="${it.amount || ''}">
        <button class="btn btn-danger btn-sm" data-del="${i}">✕</button>
      </div>`).join('');
    F('itemList').querySelectorAll('select[data-f="name"]').forEach(sel =>
      sel.addEventListener('change', async () => {
        const i = +sel.dataset.i;
        if (sel.value === '__add__') {
          const name = prompt('新增類別名稱：');
          if (name && name.trim()) {
            const type = editItems[i].type;
            const { data } = await sb.from('payroll_categories').insert({ name: name.trim(), type }).select().single();
            if (data) categories.push(data);
            editItems[i].name = name.trim();
          }
          renderItems();
        } else { editItems[i].name = sel.value; }
      }));
    F('itemList').querySelectorAll('input[data-f="amount"]').forEach(inp =>
      inp.addEventListener('input', () => { editItems[+inp.dataset.i].amount = num(inp.value); refreshTotals(); }));
    F('itemList').querySelectorAll('button[data-del]').forEach(b =>
      b.addEventListener('click', () => { editItems.splice(+b.dataset.del, 1); renderItems(); refreshTotals(); }));
  }

  async function saveRecord() {
    const btn = F('saveRec'); btn.disabled = true; btn.textContent = '儲存中…';
    const payload = {
      staff_id: editRec.staff_id, year: pYear, month: pMonth,
      base_salary: editRec.base_salary || 0, work_days: editRec.work_days || 0,
      work_hours: editRec.work_hours || 0, double_hours: editRec.double_hours || 0,
      makeup_hours: editRec.makeup_hours || 0, makeup_double_hours: editRec.makeup_double_hours || 0, hourly_rate: editRec.hourly_rate || 0,
      ot_weekday_minutes: editRec.ot_weekday_minutes || 0, ot_restday_minutes: editRec.ot_restday_minutes || 0,
      ot_pay: editRec.ot_pay || 0, total_pay: editRec.total_pay || 0, note: editRec.note || null,
    };
    const { data: saved, error } = await sb.from('payroll_records')
      .upsert(payload, { onConflict: 'staff_id,year,month' }).select().single();
    if (error) { btn.disabled = false; btn.textContent = '儲存薪資記錄'; toast('儲存失敗：' + error.message, 'error'); return; }
    // 重寫明細
    await sb.from('payroll_items').delete().eq('payroll_id', saved.id);
    const items = editItems.filter(i => i.name && i.amount).map(i => ({ payroll_id: saved.id, name: i.name, amount: i.amount, type: i.type }));
    if (items.length) await sb.from('payroll_items').insert(items);
    editRec = { ...saved };
    const idx = monthRecords.findIndex(r => r.staff_id === saved.staff_id);
    if (idx >= 0) monthRecords[idx] = saved; else monthRecords.push(saved);
    btn.disabled = false; btn.textContent = '儲存薪資記錄';
    toast('✅ 已存入薪資紀錄');
    renderPayEmpList(); renderPayBox();
  }

  /* ── 臨時PT 薪資明細：每班一列，可改審核工時/原因/時薪，選帳戶＝記發放 ── */
  async function renderTempPayDetail() {
    const [start, endStr] = ymRange(pYear, pMonth);
    const { data: tp, error } = await sb.from('temp_pt_shifts').select('*').gte('work_date', start).lte('work_date', endStr).order('work_date').order('start_time');
    if (error) { toast('讀取臨時PT 失敗：' + error.message, 'error'); return; }
    tempMonthRows = tp || [];
    tempLedgerMap = {};
    if (tempMonthRows.length) {
      const { data: le } = await sb.from('ledger_entries').select('source_id,account_id,entry_date').eq('source', 'temp_pt').in('source_id', tempMonthRows.map(r => r.id));
      (le || []).forEach(e => { tempLedgerMap[e.source_id] = e; });
    }
    if (selectedEmpId !== '__temp__') return;
    const WEEK = ['日', '一', '二', '三', '四', '五', '六'];
    const hhmm = t => t ? new Date(t).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' }) : '—';
    const fmtHM = m => `${Math.floor(m / 60)}h${m % 60}m`;
    const rows = tempMonthRows.map(s => {
      const hasPunch = s.clock_in && s.clock_out;
      const auto = hasPunch ? workedMinutes(s.clock_in, s.clock_out, _hhmmMin(s.start_time), _hhmmMin(s.end_time)) : 0;
      const ov = s.adj_minutes != null;
      const le = tempLedgerMap[s.id];
      return `<tr>
        <td style="white-space:nowrap">${s.work_date.replace(/-/g, '/').slice(5)} (${WEEK[new Date(s.work_date).getDay()]})</td>
        <td style="font-weight:500;white-space:nowrap">${escapeHtml(s.name)}${s.note ? `<div class="faint" style="font-size:10px">${escapeHtml(s.note)}</div>` : ''}</td>
        <td class="faint" style="white-space:nowrap">${s.start_time || ''}${s.end_time ? '~' + s.end_time : ''}</td>
        <td>${hhmm(s.clock_in)}</td><td>${hhmm(s.clock_out)}</td>
        <td class="num" data-tauto="${s.id}"${ov ? ' style="text-decoration:line-through;color:#aaa"' : ''}>${hasPunch ? fmtHM(auto) : '—'}</td>
        <td class="num" style="white-space:nowrap">
          <input class="input" type="number" step="0.5" min="0" style="width:60px;display:inline-block;padding:5px 6px" data-tadj="${s.id}" placeholder="${hasPunch ? (auto / 60) : '0'}" value="${ov ? (Number(s.adj_minutes) / 60) : ''}">
          <input class="input" style="width:96px;display:inline-block;padding:5px 6px;margin-left:4px" data-tadjnote="${s.id}" placeholder="原因" value="${escapeHtml(s.adj_note || '')}">
        </td>
        <td class="num"><input class="input" type="number" min="0" style="width:72px;display:inline-block;padding:5px 6px" data-trate="${s.id}" value="${s.hourly_rate || ''}" placeholder="時薪"></td>
        <td class="num" style="font-weight:600;white-space:nowrap" data-tpay="${s.id}">${formatCurrency(tempPtPay(s))}</td>
        <td style="white-space:nowrap">
          <select class="input" style="width:130px;display:inline-block;padding:5px 6px" data-tacc="${s.id}">${accountOptions(le ? le.account_id : '', '未發放')}</select>
          <div class="faint" style="font-size:10px;margin-top:2px" data-tpaid="${s.id}">${le ? fmtDate(le.entry_date) + ' 已記帳' : ''}</div>
        </td>
      </tr>`;
    }).join('');
    F('payDetail').innerHTML = `
      <div class="card">
        <div class="row-between">
          <h2 class="card-h" style="margin:0">臨時PT — ${pYear}/${String(pMonth).padStart(2, '0')} 薪資</h2>
          <div style="font-family:var(--f-serif);font-size:24px;font-weight:700;color:var(--accent-deep)" id="tempPayTotal"></div>
        </div>
        <p class="faint mt8" id="tempPaySub"></p>
        <p class="faint">工時依打卡＋該班排定時間自動算（和員工同一套規則）。填「審核修正」可覆蓋並寫原因，清空＝回自動；沒打卡的班也可直接補時數。每班薪資會自動進損益的「薪資津貼」；「發放帳戶」選了帳戶就同步記一筆帳本「支出・薪資」，改回未發放則刪掉那筆。</p>
      </div>
      <div class="card">
        <h2 class="card-h">本月臨時PT 明細</h2>
        <div style="overflow-x:auto">
          <table class="tbl" id="tempPayTable">
            <thead><tr><th>日期</th><th>姓名</th><th>班表</th><th>上班</th><th>下班</th><th class="num">工時(自動)</th><th class="num">審核修正（小時）</th><th class="num">時薪</th><th class="num">薪資</th><th>發放帳戶</th></tr></thead>
            <tbody>${rows || '<tr><td colspan="10" class="muted faint">本月沒有臨時PT 班次（到「班表」頁新增，員工選「臨時PT」）</td></tr>'}</tbody>
          </table>
        </div>
      </div>`;
    renderTempSummary();
    const tbl = F('tempPayTable');
    tbl.querySelectorAll('input[data-tadj]').forEach(inp => inp.addEventListener('change', () => saveTempAdj(inp.dataset.tadj)));
    tbl.querySelectorAll('input[data-tadjnote]').forEach(inp => inp.addEventListener('change', () => saveTempAdj(inp.dataset.tadjnote)));
    tbl.querySelectorAll('input[data-trate]').forEach(inp => inp.addEventListener('change', () => saveTempField(inp.dataset.trate, { hourly_rate: Number(inp.value) || 0 }, '已更新時薪')));
    tbl.querySelectorAll('select[data-tacc]').forEach(sel => sel.addEventListener('change', () => saveTempPay(sel.dataset.tacc)));
  }
  function renderTempSummary() {
    if (!F('tempPayTotal')) return;
    const total = tempMonthRows.reduce((sum, r) => sum + tempPtPay(r), 0);
    const mins = tempMonthRows.reduce((sum, r) => sum + tempPtMinutes(r), 0);
    const paid = tempMonthRows.filter(r => tempLedgerMap[r.id]).reduce((sum, r) => sum + tempPtPay(r), 0);
    F('tempPayTotal').textContent = formatCurrency(total);
    F('tempPaySub').textContent = tempMonthRows.length
      ? `共 ${tempMonthRows.length} 班次・合計 ${Math.round(mins / 60 * 10) / 10} 小時・已發放 ${formatCurrency(paid)}${total - paid > 0 ? `・未發放 ${formatCurrency(total - paid)}` : ''}`
      : '';
  }
  async function saveTempAdj(id) {
    const hInp = document.querySelector(`#tempPayTable input[data-tadj="${id}"]`);
    const nInp = document.querySelector(`#tempPayTable input[data-tadjnote="${id}"]`);
    const hv = hInp ? hInp.value.trim() : '';
    const note = nInp ? nInp.value.trim() : '';
    const patch = { adj_minutes: hv === '' ? null : Math.round(Number(hv) * 60), adj_note: note || null };
    await saveTempField(id, patch, hv === '' ? '已移除審核修正（回自動計算）' : '已存審核修正');
  }
  // 存單一欄位並就地更新該列薪資／合計／左側徽章；若這班已記帳，帳本金額一併同步
  async function saveTempField(id, patch, msg) {
    const { error } = await sb.from('temp_pt_shifts').update(patch).eq('id', id);
    if (error) { toast('儲存失敗：' + error.message, 'error'); return; }
    const s = tempMonthRows.find(x => x.id === id); if (!s) return;
    Object.assign(s, patch);
    const pay = tempPtPay(s);
    const payCell = document.querySelector(`#tempPayTable [data-tpay="${id}"]`); if (payCell) payCell.textContent = formatCurrency(pay);
    const autoCell = document.querySelector(`#tempPayTable [data-tauto="${id}"]`);
    if (autoCell) { const ov = s.adj_minutes != null; autoCell.style.textDecoration = ov ? 'line-through' : ''; autoCell.style.color = ov ? '#aaa' : ''; }
    if (tempLedgerMap[id]) await sb.from('ledger_entries').update({ amount: pay }).eq('source', 'temp_pt').eq('source_id', id);
    if (msg) toast(msg);
    renderTempSummary(); renderPayEmpList();
  }
  async function saveTempPay(id) {
    const sel = document.querySelector(`#tempPayTable select[data-tacc="${id}"]`); if (!sel) return;
    const s = tempMonthRows.find(x => x.id === id); if (!s) return;
    const accId = sel.value, pay = tempPtPay(s);
    if (accId && !pay) { toast('這班薪資是 0，先填時薪／工時再記發放', 'error'); sel.value = tempLedgerMap[id] ? tempLedgerMap[id].account_id : ''; return; }
    await sb.from('ledger_entries').delete().eq('source', 'temp_pt').eq('source_id', id);
    delete tempLedgerMap[id];
    if (accId) {
      const entry = { account_id: accId, type: '支出', category: '薪資', amount: pay, description: `臨時PT 薪資：${s.name} ${s.work_date.replace(/-/g, '/')}`, entry_date: todayStr(), source: 'temp_pt', source_id: id };
      const { data, error } = await sb.from('ledger_entries').insert(entry).select('source_id,account_id,entry_date').single();
      if (error) { toast('記帳失敗：' + error.message, 'error'); sel.value = ''; return; }
      tempLedgerMap[id] = data;
      toast('✅ 已記錄發放（帳本 支出・薪資）');
    } else toast('已取消發放紀錄');
    const info = document.querySelector(`#tempPayTable [data-tpaid="${id}"]`);
    if (info) info.textContent = tempLedgerMap[id] ? fmtDate(tempLedgerMap[id].entry_date) + ' 已記帳' : '';
    renderTempSummary();
  }

  /* 發放紀錄 + 憑證 */
  function renderPayBox() {
    const box = F('payBox');
    if (!editRec.id) { box.innerHTML = '<p class="faint">請先「儲存薪資記錄」，即可在此記錄發放與上傳轉帳憑證。</p>'; return; }
    if (editRec.paid_at) {
      box.innerHTML = `
        <div class="flex" style="color:var(--ok);font-weight:500"><span>✓ 已於 ${fmtDate(editRec.paid_at)} 發放</span></div>
        ${editRec.paid_note ? `<p class="faint mt8">備註：${escapeHtml(editRec.paid_note)}</p>` : ''}
        <div class="flex mt8">
          ${editRec.paid_proof_path ? '<button class="btn btn-ghost btn-sm" id="viewProof">看轉帳憑證</button>' : ''}
          <button class="btn btn-ghost btn-sm" id="editPay">修改</button>
          <button class="btn btn-danger btn-sm" id="clearPay">取消發放</button>
        </div>`;
      if (F('viewProof')) F('viewProof').addEventListener('click', viewProof);
      F('editPay').addEventListener('click', () => renderPayForm());
      F('clearPay').addEventListener('click', clearPayment);
    } else { renderPayForm(); }
  }
  function renderPayForm() {
    F('payBox').innerHTML = `
      <div class="grid2">
        <div class="field"><label class="label">入帳日期</label><input class="input" type="date" id="pay_date" value="${editRec.paid_at ? editRec.paid_at.slice(0,10) : todayStr()}"></div>
        <div class="field"><label class="label">備註（選填）</label><input class="input" id="pay_note" value="${escapeHtml(editRec.paid_note || '')}"></div>
      </div>
      <div class="grid2">
        <div class="field"><label class="label">出款帳戶（帳本扣款）</label><select class="input" id="pay_account">${accountOptions('')}</select></div>
        <div class="field"><label class="label">跨行手續費（無則留空／0）</label><input class="input" type="number" id="pay_fee" value="${editRec.transfer_fee || ''}" placeholder="例：30，有優惠就 0"></div>
      </div>
      <div class="field"><label class="label">轉帳憑證圖片（選填）</label><input type="file" accept="image/*" id="pay_file"></div>
      <button class="btn btn-primary btn-sm" id="savePay">記錄發放</button>`;
    F('savePay').addEventListener('click', savePayment);
    if (editRec.id) (async () => {
      const { data: le } = await sb.from('ledger_entries').select('account_id').eq('source', 'payroll').eq('source_id', editRec.id).maybeSingle();
      if (le && F('pay_account')) F('pay_account').value = le.account_id;
    })();
  }
  async function savePayment() {
    const btn = F('savePay'); const date = F('pay_date').value;
    if (!date) { toast('請選擇入帳日期', 'error'); return; }
    btn.disabled = true; btn.textContent = '儲存中…';
    const transferFee = Number(F('pay_fee') ? F('pay_fee').value : 0) || 0;
    const patch = { paid_at: date, paid_note: F('pay_note').value.trim() || null, transfer_fee: transferFee };
    const file = F('pay_file').files[0];
    if (file) {
      const ext = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
      const path = `${editRec.staff_id}/${editRec.id}/${crypto.randomUUID()}.${ext}`;
      const { error: upErr } = await sb.storage.from('payroll-proofs').upload(path, file, { upsert: true });
      if (upErr) { btn.disabled = false; btn.textContent = '記錄發放'; toast('憑證上傳失敗：' + upErr.message, 'error'); return; }
      patch.paid_proof_path = path;
    }
    const { error } = await sb.from('payroll_records').update(patch).eq('id', editRec.id);
    btn.disabled = false; btn.textContent = '記錄發放';
    if (error) { toast('儲存失敗：' + error.message, 'error'); return; }
    Object.assign(editRec, patch);
    // 連動帳本：選了出款帳戶就記一筆「支出・薪資」
    const accId = F('pay_account') ? F('pay_account').value : '';
    await sb.from('ledger_entries').delete().eq('source', 'payroll').eq('source_id', editRec.id);
    if (accId) await sb.from('ledger_entries').insert({ account_id: accId, type: '支出', category: '薪資', amount: editRec.total_pay || 0, fee: transferFee, description: `薪資發放：${editEmp ? editEmp.name : ''} ${pYear}/${pMonth}${transferFee ? `（跨行手續費 ${transferFee}）` : ''}`, entry_date: F('pay_date').value, source: 'payroll', source_id: editRec.id });
    toast('✅ 已記錄發放');
    renderPayBox();
  }
  async function clearPayment() {
    if (!confirm('確定取消此筆發放紀錄？憑證也會一併刪除。')) return;
    if (editRec.paid_proof_path) await sb.storage.from('payroll-proofs').remove([editRec.paid_proof_path]);
    const { error } = await sb.from('payroll_records').update({ paid_at: null, paid_note: null, paid_proof_path: null }).eq('id', editRec.id);
    if (error) { toast('操作失敗：' + error.message, 'error'); return; }
    await sb.from('ledger_entries').delete().eq('source', 'payroll').eq('source_id', editRec.id);
    editRec.paid_at = null; editRec.paid_note = null; editRec.paid_proof_path = null;
    renderPayBox();
  }
  async function viewProof() {
    const { data, error } = await sb.storage.from('payroll-proofs').createSignedUrl(editRec.paid_proof_path, 3600);
    if (error) { toast('讀取憑證失敗', 'error'); return; }
    window.open(data.signedUrl, '_blank');
  }


  /* ============================================================
   * 3.5) 損益預測（每月損益 + 年度預測 + 預測vs實際差異）
   * ========================================================== */
  const PNL_INPUTS = ['revenue_gross','discount','cost_beans','cost_food','cost_packaging','cost_other_cogs','salary','misc_purchase','water_gas','electric','other_ctrl','equip_repair','equip_maintain','rent','parking','amort_decor','amort_equip','system_fee'];
  const PNL_TAX_RATE = 5; // 營業稅 5%（收入為含稅）
  const PNL_FIXED = ['rent','parking','amort_decor','amort_equip','system_fee'];
  const PNL_LINES = [
    { group: '收入' },
    { key: 'revenue_gross', label: '內用 / 外帶收入' },
    { key: 'discount', label: '折扣（僅紀錄，不計入淨額）' },
    { calc: 'tax', label: '稅額（自動 5%）' },
    { calc: 'net_sales', label: '銷貨收入淨額（扣稅）', strong: true },
    { group: '銷貨成本' },
    { key: 'cost_beans', label: '咖啡豆成本' },
    { key: 'cost_food', label: '食材成本' },
    { key: 'cost_packaging', label: '耗材（杯子包裝紙巾等）' },
    { key: 'cost_other_cogs', label: '其他' },
    { calc: 'cogs', label: '銷貨成本合計' },
    { calc: 'gross', label: '毛利', strong: true },
    { group: '可控費用' },
    { key: 'salary', label: '薪資津貼（含勞健保）' },
    { key: 'misc_purchase', label: '雜項購置' },
    { key: 'water_gas', label: '水費、瓦斯' },
    { key: 'electric', label: '電費' },
    { key: 'other_ctrl', label: '其他' },
    { key: 'equip_repair', label: '設備維修費' },
    { key: 'equip_maintain', label: '設備保養費' },
    { calc: 'ctrl', label: '可控費用合計' },
    { group: '不可控費用（多為固定）' },
    { key: 'rent', label: '租金' },
    { key: 'parking', label: '車位' },
    { key: 'amort_decor', label: '裝修攤提（7年）' },
    { key: 'amort_equip', label: '設備折舊攤提（5年）' },
    { key: 'system_fee', label: '系統費用' },
    { calc: 'unctrl', label: '不可控費用合計' },
    { calc: 'opnet', label: '營業淨利', strong: true },
  ];
  const PNL_LABEL_BY_KEY = Object.fromEntries(PNL_LINES.filter(l => l.key).map(l => [l.key, l.label]));
  const PNL_FIXED_SEED = { rent: 28444, parking: 2500, amort_decor: 13773, amort_equip: 8333, system_fee: 4183 };
  // 從用戶截圖讀到的 1–5 月（需逐格核對，尤其 1 月薪資與空白格）
  const PNL_SEED = {
    1: { revenue_gross: 219704, discount: 1559, tax: 10462, cost_beans: 24230, cost_food: 10476, cost_other_cogs: 2962, salary: 12333, other_ctrl: 12570 },
    2: { revenue_gross: 203472, discount: 2156, tax: 9689, cost_beans: 4280, cost_food: 15716, cost_other_cogs: 1328, salary: 52971, other_ctrl: 511 },
    3: { revenue_gross: 212682, discount: 1255, tax: 10128, cost_beans: 28322, cost_food: 20828, cost_other_cogs: 1276, salary: 55582, misc_purchase: 6990, electric: 2648, other_ctrl: 1175, equip_repair: 1500, equip_maintain: 9500 },
    4: { revenue_gross: 215910, discount: 1253, tax: 10281, cost_beans: 15691, cost_food: 13880, salary: 52370 },
    5: { revenue_gross: 196898, discount: 1225, tax: 9376, cost_beans: 12758, cost_food: 12256, cost_packaging: 9215, salary: 47934, electric: 6951 },
  };

  let pnlYear = new Date().getFullYear();
  let pnlData = {};       // month -> DB row（手填）
  let pnlGrowth = 0;
  let pnlInited = false;
  // 自動連動來源
  let pnlAuto = {};                          // month -> { 損益key: 加總金額 }
  let pnlAutoSrc = {};                        // month -> { 損益key: [{date,desc,amount}] } 明細來源
  let pnlAutoSalary = {};                     // month -> 薪資總額（來自 payroll）
  let pnlMonPurchase = new Set();             // 有叫貨資料的月份
  let pnlMonPayroll = new Set();              // 有薪資資料的月份
  let pnlMonLedger = new Set();               // 有帳本(非進貨/薪資)支出的月份
  let pnlOwnLines = [];                        // 自訂科目 [{cat, grp:'ctrl'|'unctrl'}]（帳本分類設「自己一行」）
  let pnlAccounts = [], pnlLedRows = [];       // 財務健康指數：帳戶＋全部分錄（算現金水位）
  let pnlAutoFee = {};                         // month -> 手續費總額（來自帳本 fee）
  let pnlMonFee = new Set();
  const PNL_COGS_KEYS = ['cost_beans','cost_food','cost_packaging','cost_other_cogs'];                       // 來自庫存叫貨
  const PNL_LEDGER_KEYS = ['rent','water_gas','electric','equip_repair','equip_maintain','misc_purchase','other_ctrl']; // 來自帳本
  const PNL_PRESET = { parking: 2500, amort_decor: 13773, amort_equip: 8333, system_fee: 4183 };            // 不可控固定成本：每月預設
  function pnlIsAutoKey(key) { return key === 'salary' || PNL_COGS_KEYS.includes(key) || PNL_LEDGER_KEYS.includes(key); }
  // 自訂科目（own-line）當月金額
  function pnlOwnValue(m, cat) { return pnlAutoActive(m) ? ((pnlAuto[m] && pnlAuto[m]['own:' + cat]) || 0) : 0; }
  function pnlCustomSum(m, grp) { return pnlOwnLines.filter(l => l.grp === grp).reduce((s, l) => s + pnlOwnValue(m, l.cat), 0); }
  function pnlFeeValue(m) { return pnlAutoActive(m) ? (pnlAutoFee[m] || 0) : 0; } // 手續費（可控）
  // 整月小計（含自訂科目 + 手續費）
  function pnlMonthCalc(m) {
    const c = pnlCalc(pnlMonthValues(m));
    c.ctrl += pnlCustomSum(m, 'ctrl') + pnlFeeValue(m);
    c.unctrl += pnlCustomSum(m, 'unctrl');
    c.opnet = c.gross - c.ctrl - c.unctrl;
    return c;
  }

  // 自動連動的啟用月份（2026 年 6 月才正式啟用；之前是歷史資料、用手填值不自動覆蓋）
  function pnlAutoActive(m) { return !(pnlYear === 2026 && m < 6); }
  // 該月該科目的「自動值」：只有該科目當月真的有來源資料才回數字，否則 null（沿用手填/截圖值）
  function pnlAutoValue(m, key) {
    if (!pnlAutoActive(m)) return null;
    if (key === 'salary') return pnlMonPayroll.has(m) ? (pnlAutoSalary[m] || 0) : null;
    if (PNL_COGS_KEYS.includes(key) || PNL_LEDGER_KEYS.includes(key)) {
      return (pnlAuto[m] && pnlAuto[m][key] !== undefined) ? pnlAuto[m][key] : null;
    }
    return null;
  }

  function pnlCalc(v) {
    const tax = Math.round((v.revenue_gross || 0) * PNL_TAX_RATE / (100 + PNL_TAX_RATE)); // 含稅收入 → 稅額
    const net = (v.revenue_gross || 0) - tax; // 淨額＝收入−稅（折扣不計入）
    const cogs = (v.cost_beans || 0) + (v.cost_food || 0) + (v.cost_packaging || 0) + (v.cost_other_cogs || 0);
    const gross = net - cogs;
    const ctrl = (v.salary || 0) + (v.misc_purchase || 0) + (v.water_gas || 0) + (v.electric || 0) + (v.other_ctrl || 0) + (v.equip_repair || 0) + (v.equip_maintain || 0);
    const unctrl = (v.rent || 0) + (v.parking || 0) + (v.amort_decor || 0) + (v.amort_equip || 0) + (v.system_fee || 0);
    return { tax, net_sales: net, cogs, gross, ctrl, unctrl, opnet: gross - ctrl - unctrl };
  }
  function pnlIsActualMonth(m) { return !!pnlData[m] || pnlMonPurchase.has(m) || pnlMonPayroll.has(m) || pnlMonLedger.has(m); }
  function pnlFilledMonths() {  // 「實際」月份＝手填過 或 有叫貨/薪資/帳本來源
    const s = new Set();
    Object.keys(pnlData).forEach(m => s.add(Number(m)));
    pnlMonPurchase.forEach(m => s.add(m)); pnlMonPayroll.forEach(m => s.add(m)); pnlMonLedger.forEach(m => s.add(m));
    return [...s].sort((a, b) => a - b);
  }
  function pnlEffective(m, key) {   // 該月該科目實際值：自動優先，否則手填，否則固定成本預設，否則0
    const auto = pnlAutoValue(m, key);
    if (auto !== null) return auto;
    if (pnlData[m] && pnlData[m][key] != null) return Number(pnlData[m][key] || 0);
    if (PNL_PRESET[key] !== undefined) return PNL_PRESET[key];
    return 0;
  }
  function pnlForecastValue(key) {
    const months = pnlFilledMonths();
    if (!months.length) return 0;
    if (PNL_FIXED.includes(key)) return pnlEffective(months[months.length - 1], key); // 固定成本沿用最近月份
    const sum = months.reduce((s, m) => s + pnlEffective(m, key), 0);
    return Math.round(sum / months.length * (1 + pnlGrowth / 100)); // 變動成本＝平均×成長率
  }
  function pnlMonthValues(m) {
    const o = {}; const actual = pnlIsActualMonth(m);
    PNL_INPUTS.forEach(k => {
      if (PNL_PRESET[k] !== undefined) o[k] = (pnlData[m] && pnlData[m][k] != null) ? Number(pnlData[m][k] || 0) : PNL_PRESET[k]; // 固定成本每月預設
      else o[k] = actual ? pnlEffective(m, k) : pnlForecastValue(k);
    });
    o.__actual = actual;
    return o;
  }

  async function loadPnl() {
    if (!pnlInited) {
      F('pnlPrevYear').addEventListener('click', () => { pnlYear--; loadPnl(); });
      F('pnlNextYear').addEventListener('click', () => { pnlYear++; loadPnl(); });
      F('pnlGrowth').addEventListener('input', () => { pnlGrowth = Number(F('pnlGrowth').value) || 0; renderPnlGrid(); });
      F('pnlSeed').addEventListener('click', pnlSeedData);
      F('pnlAI').addEventListener('click', runPnlAI);
      F('pnlAIHistory').addEventListener('click', async () => {
        F('aiModal').classList.add('show');
        F('aiBody').innerHTML = '<p class="muted faint" style="padding:14px 0">載入中…</p>';
        const list = await loadAIHistory();
        showAIRecord(list[0] ? list[0].id : null);
      });
      F('aiHistory').addEventListener('change', () => showAIRecord(F('aiHistory').value || null));
      F('aiPrint').addEventListener('click', () => {
        if (aiRecId) window.open('report.html?id=' + aiRecId, '_blank');
        else toast('這筆分析還沒存檔，無法開列印版', 'error');
      });
      F('aiDelete').addEventListener('click', async () => {
        if (!aiRecId || !confirm('刪除這筆分析紀錄？')) return;
        const { error } = await sb.from('ai_analyses').delete().eq('id', aiRecId);
        if (error) { toast('刪除失敗：' + error.message, 'error'); return; }
        const list = await loadAIHistory();
        showAIRecord(list[0] ? list[0].id : null);
        toast('已刪除');
      });
      pnlInited = true;
    }
    const [{ data, error }, purRes, payRes, mapRes, ledRes, maintRes, accRes, tempRes] = await Promise.all([
      sb.from('pnl_monthly').select('*').eq('year', pnlYear),
      sb.from('purchases').select('order_date,category,total_cost,item_name,note,pnl_line,source'),
      sb.from('payroll_records').select('year,month,total_pay,transfer_fee,staff_id').eq('year', pnlYear),
      sb.from('pnl_cost_map').select('*'),
      sb.from('ledger_entries').select('entry_date,category,amount,type,source,fee,description,account_id'),
      sb.from('maintenance_records').select('repair_date,cost,equipment,content'),
      sb.from('accounts').select('id,name,initial_balance'),
      sb.from('temp_pt_shifts').select('*').gte('work_date', `${pnlYear}-01-01`).lte('work_date', `${pnlYear}-12-31`),
    ]);
    if (error) { toast('載入失敗：' + error.message, 'error'); return; }
    pnlData = {};
    (data || []).forEach(r => pnlData[r.month] = r);
    pnlAccounts = accRes.data || [];
    pnlLedRows = ledRes.data || [];   // 全部分錄（不分年），算帳戶現水位用
    // 對應表
    costMap = {}; (mapRes.data || []).forEach(r => costMap[r.category] = r.pnl_line);
    // 自訂科目（帳本分類設「自己一行」）
    pnlOwnLines = Object.keys(costMap)
      .filter(cat => costMap[cat] === 'own_ctrl' || costMap[cat] === 'own_unctrl')
      .map(cat => ({ cat, grp: costMap[cat] === 'own_ctrl' ? 'ctrl' : 'unctrl' }));
    pnlAuto = {}; pnlAutoSrc = {};
    const pushSrc = (mo, key, date, desc, amount) => {
      if (!pnlAutoSrc[mo]) pnlAutoSrc[mo] = {};
      (pnlAutoSrc[mo][key] || (pnlAutoSrc[mo][key] = [])).push({ date: date || '', desc: desc || '', amount: Number(amount || 0) });
    };
    // 庫存叫貨 → 銷貨成本（只接受 COGS 科目；當年）
    // 大交班「自由輸入品項」有直接指定損益科目（pnl_line），優先用它，也可歸到費用科目
    pnlMonPurchase = new Set(); pnlMonLedger = new Set();
    (purRes.data || []).forEach(p => {
      if (!p.order_date || Number(p.order_date.slice(0, 4)) !== pnlYear) return;
      const mo = Number(p.order_date.slice(5, 7));
      if (p.pnl_line && (PNL_COGS_KEYS.includes(p.pnl_line) || PNL_LEDGER_KEYS.includes(p.pnl_line))) {
        if (!pnlAuto[mo]) pnlAuto[mo] = {};
        pnlAuto[mo][p.pnl_line] = (pnlAuto[mo][p.pnl_line] || 0) + Number(p.total_cost || 0);
        pushSrc(mo, p.pnl_line, p.order_date, (p.source === 'daily' ? '大交班採購：' : '叫貨：') + (p.item_name || '') + (p.note ? ' · ' + p.note : ''), p.total_cost);
        (PNL_COGS_KEYS.includes(p.pnl_line) ? pnlMonPurchase : pnlMonLedger).add(mo);
        return;
      }
      const line = costMap[p.category];
      if (!PNL_COGS_KEYS.includes(line)) return;
      if (!pnlAuto[mo]) pnlAuto[mo] = {};
      pnlAuto[mo][line] = (pnlAuto[mo][line] || 0) + Number(p.total_cost || 0);
      pushSrc(mo, line, p.order_date, '叫貨：' + (p.category || '') + (p.item_name && p.item_name !== p.category ? '（' + p.item_name + '）' : (!p.category && p.item_name ? p.item_name : '')) + (p.note ? ' · ' + p.note : ''), p.total_cost);
      pnlMonPurchase.add(mo);
    });
    // 帳本 → 其他費用（排除進貨/薪資自動分錄避免重複；只接受帳本可對應科目；當年）
    (ledRes.data || []).forEach(e => {
      if (e.type !== '支出') return;
      if (e.source === 'purchase' || e.source === 'payroll' || e.source === 'temp_pt') return;
      if (!e.entry_date || Number(e.entry_date.slice(0, 4)) !== pnlYear) return;
      const line = costMap[e.category];
      const mo = Number(e.entry_date.slice(5, 7));
      let key = null;
      if (PNL_LEDGER_KEYS.includes(line)) key = line;
      else if (line === 'own_ctrl' || line === 'own_unctrl') key = 'own:' + e.category;
      else return;
      if (!pnlAuto[mo]) pnlAuto[mo] = {};
      pnlAuto[mo][key] = (pnlAuto[mo][key] || 0) + Number(e.amount || 0);
      pushSrc(mo, key, e.entry_date, '帳本：' + (e.category || '未分類') + (e.description ? '（' + e.description + '）' : ''), e.amount);
      pnlMonLedger.add(mo);
    });
    // 維運紀錄 → 損益（依「損益歸類」設定，預設設備維修費；當年）
    const maintLine = costMap['維運紀錄'] || 'equip_repair';
    (maintRes.data || []).forEach(r => {
      if (!r.repair_date || Number(r.repair_date.slice(0, 4)) !== pnlYear) return;
      let key = null;
      if (PNL_LEDGER_KEYS.includes(maintLine)) key = maintLine;
      else if (maintLine === 'own_ctrl' || maintLine === 'own_unctrl') key = 'own:維運紀錄';
      else return;
      const mo = Number(r.repair_date.slice(5, 7));
      if (!pnlAuto[mo]) pnlAuto[mo] = {};
      pnlAuto[mo][key] = (pnlAuto[mo][key] || 0) + Number(r.cost || 0);
      pushSrc(mo, key, r.repair_date, '維運：' + (r.equipment || '維修') + (r.content ? '（' + r.content + '）' : ''), r.cost);
      pnlMonLedger.add(mo);
    });
    // 帳本手續費 → 手續費（可控）
    pnlAutoFee = {}; pnlMonFee = new Set();
    (ledRes.data || []).forEach(e => {
      if (e.source === 'payroll' || e.source === 'temp_pt') return; // 薪資跨行費已併入薪資津貼，不重複算進手續費
      const fee = Number(e.fee || 0);
      if (!fee || !e.entry_date || Number(e.entry_date.slice(0, 4)) !== pnlYear) return;
      const mo = Number(e.entry_date.slice(5, 7));
      pnlAutoFee[mo] = (pnlAutoFee[mo] || 0) + fee;
      pushSrc(mo, 'fee', e.entry_date, '手續費：' + (e.category || '') + (e.description ? '／' + e.description : ''), fee);
      pnlMonFee.add(mo); pnlMonLedger.add(mo);
    });
    // 薪資 → salary（含跨行手續費）
    pnlAutoSalary = {}; pnlMonPayroll = new Set();
    (payRes.data || []).forEach(r => {
      const amt = Number(r.total_pay || 0) + Number(r.transfer_fee || 0);
      pnlAutoSalary[r.month] = (pnlAutoSalary[r.month] || 0) + amt;
      const nm = (staffList.find(s => s.id === r.staff_id) || {}).name || '員工';
      pushSrc(r.month, 'salary', `${r.year}-${String(r.month).padStart(2, '0')}`, '薪資：' + nm + (r.transfer_fee ? '（含跨行費 ' + r.transfer_fee + '）' : ''), amt);
      pnlMonPayroll.add(r.month);
    });
    // 臨時PT → salary（時薪 × 打卡/審核工時；每班一筆）
    (tempRes.data || []).forEach(s => {
      const amt = tempPtPay(s); if (!amt) return;
      const mo = Number(s.work_date.slice(5, 7));
      pnlAutoSalary[mo] = (pnlAutoSalary[mo] || 0) + amt;
      pushSrc(mo, 'salary', s.work_date, '臨時PT：' + s.name, amt);
      pnlMonPayroll.add(mo);
    });
    F('pnlYearLabel').textContent = pnlYear;
    // 2026 年第一次打開、且還沒任何資料 → 自動帶入截圖讀到的 1–5 月（用老闆登入身分寫入）
    if (pnlYear === 2026 && Object.keys(pnlData).length === 0 && !localStorage.getItem('pnlSeeded2026')) {
      const ok = await pnlApplySeed(2026, true);
      if (ok) { localStorage.setItem('pnlSeeded2026', '1'); return loadPnl(); } // 重新載入即帶出 1–5 月 + 即時年度預測
    }
    renderPnlGrid();
  }

  const PNL_MONTHS = [1,2,3,4,5,6,7,8,9,10,11,12];
  // 點損益自動格 → 顯示這格由哪幾筆組成
  function showPnlSrc(m, bk, label) {
    const list = (pnlAutoSrc[m] && pnlAutoSrc[m][bk]) ? pnlAutoSrc[m][bk] : [];
    const total = list.reduce((s, x) => s + x.amount, 0);
    F('pnlSrcTitle').textContent = `${m}月 · ${label}　明細`;
    if (!list.length) {
      F('pnlSrcBody').innerHTML = '<p class="muted faint" style="padding:10px 0">這格是手填值或固定成本預設，沒有可追的自動明細來源。</p>';
    } else {
      const rows = list.slice().sort((a, b) => (a.date || '').localeCompare(b.date || ''))
        .map(x => `<tr><td style="white-space:nowrap">${(x.date || '').replace(/-/g, '/').slice(5)}</td><td>${escapeHtml(x.desc)}</td><td class="num">${formatCurrency(x.amount)}</td></tr>`).join('');
      F('pnlSrcBody').innerHTML = `<table class="tbl"><thead><tr><th>日期</th><th>項目</th><th class="num">金額</th></tr></thead><tbody>${rows}<tr style="border-top:2px solid var(--line)"><td colspan="2" style="font-weight:700">合計 ${list.length} 筆</td><td class="num" style="font-weight:700">${formatCurrency(total)}</td></tr></tbody></table>`;
    }
    F('pnlSrcModal').classList.add('show');
  }
  function renderPnlGrid() {
    const tbl = F('pnlGrid');
    const mv = {}, mc = {};
    PNL_MONTHS.forEach(m => { mv[m] = pnlMonthValues(m); mc[m] = pnlMonthCalc(m); });
    let html = '<thead><tr><th style="min-width:150px; text-align:left">科目</th>';
    PNL_MONTHS.forEach(m => { const a = pnlIsActualMonth(m); html += `<th class="num" style="${a ? '' : 'opacity:.5'}">${m}月${a ? '' : '<br><span style="font-size:10px">預測</span>'}</th>`; });
    html += '<th class="num" style="min-width:88px">全年</th></tr></thead><tbody>';
    const srcLabel = (k) => k === 'salary' ? '薪資' : PNL_COGS_KEYS.includes(k) ? '庫存叫貨' : PNL_LEDGER_KEYS.includes(k) ? '帳本' : '';
    const ownRows = (grp) => pnlOwnLines.filter(l => l.grp === grp).map(l => {
      let r = `<tr><td style="text-align:left; padding-left:14px">${escapeHtml(l.cat)} <span class="faint" style="font-size:10px">自訂·帳本</span></td>`;
      PNL_MONTHS.forEach(m => { r += `<td class="num pnl-src" data-m="${m}" data-bk="own:${escapeHtml(l.cat)}" data-lbl="${escapeHtml(l.cat)}" style="background:#eaf1f6; color:#34627d; font-size:12px; cursor:pointer">${formatCurrency(pnlOwnValue(m, l.cat))}</td>`; });
      r += `<td class="num">${formatCurrency(PNL_MONTHS.reduce((s, m) => s + pnlOwnValue(m, l.cat), 0))}</td></tr>`;
      return r;
    }).join('');
    PNL_LINES.forEach(line => {
      if (line.group) { html += `<tr><td colspan="14" style="background:#f1ebe0; font-weight:600; font-size:12px; text-align:left"><span class="pnl-grp-label">${line.group}</span></td></tr>`; return; }
      const lineAuto = pnlIsAutoKey(line.key);
      // 手續費 + 自訂科目插在「可控合計 / 不可控合計」之前
      if (line.calc === 'ctrl') {
        let fr = `<tr><td style="text-align:left">手續費 <span class="faint" style="font-size:10px">自動·帳本</span></td>`;
        PNL_MONTHS.forEach(m => { fr += `<td class="num pnl-src" data-m="${m}" data-bk="fee" data-lbl="手續費" style="background:#eaf1f6; color:#34627d; font-size:12px; cursor:pointer">${formatCurrency(pnlFeeValue(m))}</td>`; });
        fr += `<td class="num">${formatCurrency(PNL_MONTHS.reduce((s, m) => s + pnlFeeValue(m), 0))}</td></tr>`;
        html += fr + ownRows('ctrl');
      }
      if (line.calc === 'unctrl') html += ownRows('unctrl');
      html += `<tr><td style="text-align:left; ${line.strong ? 'font-weight:700' : ''}">${line.label}${lineAuto ? ` <span class="faint" style="font-size:10px">自動·${srcLabel(line.key)}</span>` : ''}</td>`;
      if (line.key) {
        PNL_MONTHS.forEach(m => {
          const auto = pnlAutoValue(m, line.key);
          if (auto !== null) {
            html += `<td class="num pnl-src" data-m="${m}" data-bk="${line.key}" data-lbl="${escapeHtml(line.label)}" title="點看明細（自動帶自${srcLabel(line.key)}）" style="background:#eaf1f6; color:#34627d; font-size:12px; cursor:pointer">${formatCurrency(auto)}</td>`;
          } else {
            const a = pnlIsActualMonth(m) || PNL_PRESET[line.key] !== undefined; // 固定成本每月都當已填(白底)
            const val = mv[m][line.key];
            html += `<td class="num"><input type="number" data-m="${m}" data-k="${line.key}" value="${val || ''}" style="width:74px; text-align:right; font-size:12px; padding:2px 4px; ${a ? '' : 'background:#f4f1ea; color:#9a9a9a; font-style:italic'}" /></td>`;
          }
        });
        html += `<td class="num" data-annk="${line.key}">${formatCurrency(PNL_MONTHS.reduce((s, m) => s + (mv[m][line.key] || 0), 0))}</td>`;
      } else {
        PNL_MONTHS.forEach(m => { html += `<td class="num" data-m="${m}" data-c="${line.calc}" style="${line.strong ? 'font-weight:700' : ''}">${formatCurrency(mc[m][line.calc])}</td>`; });
        html += `<td class="num" data-annc="${line.calc}" style="${line.strong ? 'font-weight:700' : ''}">${formatCurrency(PNL_MONTHS.reduce((s, m) => s + mc[m][line.calc], 0))}</td>`;
      }
      html += '</tr>';
    });
    tbl.innerHTML = html + '</tbody>';
    tbl.querySelectorAll('input[data-k]').forEach(inp => {
      inp.addEventListener('input', onPnlInput);
      inp.addEventListener('change', onPnlBlur);
    });
    tbl.querySelectorAll('td.pnl-src[data-bk]').forEach(td => td.addEventListener('click', () => showPnlSrc(+td.dataset.m, td.dataset.bk, td.dataset.lbl)));
    pnlRenderSummary(); pnlRenderVariance(); renderPnlHealth();
  }

  /* ── 財務健康指數（比照 work-system 智慧分析，改用咖啡廳指標）──
   * 現金安全 35%（全帳戶現水位 ÷ 近3實際月平均總支出，可撐 6 個月＝滿分）
   * 毛利健康 30%（近3實際月毛利率，50%=0 分、75%=滿分）
   * 淨利健康 20%（近3實際月營業淨利率，0%=0 分、15%=滿分；取代 ERP 的收款效率——咖啡廳沒有應收）
   * 現金流展望 15%（用近3月平均營業淨利推 90 天最低水位） */
  // 全帳戶現水位（期初＋所有分錄；同帳本頁算法）→ { 帳戶id: 餘額 }
  function pnlAccountBalances() {
    const bal = {};
    pnlAccounts.forEach(a => bal[a.id] = Number(a.initial_balance || 0));
    pnlLedRows.forEach(e => {
      if (!(e.account_id in bal)) return;
      bal[e.account_id] += ((e.type === '收入' || e.type === '轉入') ? Number(e.amount || 0) : -Number(e.amount || 0)) - Number(e.fee || 0);
    });
    return bal;
  }
  let pnlLastHealth = null;   // AI 分析要一起帶走的健康指數快照
  function renderPnlHealth() {
    const box = F('pnlHealth'); if (!box) return;
    const clamp01 = x => Math.max(0, Math.min(1, x));
    const bal = pnlAccountBalances();
    const totalCash = Object.values(bal).reduce((s, v) => s + v, 0);
    // 近 3 個「有營收的實際月」
    const months = pnlFilledMonths().filter(m => pnlMonthCalc(m).net_sales > 0).slice(-3);
    let rev = 0, gross = 0, opnet = 0, exp = 0;
    months.forEach(m => { const c = pnlMonthCalc(m); rev += c.net_sales; gross += c.gross; opnet += c.opnet; exp += c.cogs + c.ctrl + c.unctrl; });
    const n = months.length;
    const avgExp = n ? exp / n : 0, avgOpnet = n ? opnet / n : 0;

    const safeMonths = avgExp > 0 ? totalCash / avgExp : null;
    const cashSub = safeMonths == null ? 60 : Math.round(clamp01(safeMonths / 6) * 100);
    const margin = rev > 0 ? gross / rev * 100 : null;
    const marginSub = margin == null ? 60 : Math.round(clamp01((margin - 50) / (75 - 50)) * 100);
    const netMargin = rev > 0 ? opnet / rev * 100 : null;
    const netSub = netMargin == null ? 60 : Math.round(clamp01(netMargin / 15) * 100);
    const minFuture = totalCash + (avgOpnet < 0 ? avgOpnet * 3 : avgOpnet);
    const flowSub = !n ? 60 : (minFuture < 0 ? 10 : (avgExp > 0 ? Math.round(clamp01(minFuture / (avgExp * 3)) * 100) : 90));
    const score = Math.round(cashSub * .35 + marginSub * .30 + netSub * .20 + flowSub * .15);
    const grade = score >= 90 ? 'A' : score >= 80 ? 'B' : score >= 70 ? 'C' : score >= 60 ? 'D' : 'E';
    pnlLastHealth = {
      財務健康分數: score, 等級: grade,
      現金現水位: Math.round(totalCash),
      可撐月數: safeMonths != null ? +safeMonths.toFixed(1) : null,
      近3月毛利率pct: margin != null ? +margin.toFixed(1) : null,
      近3月營業淨利率pct: netMargin != null ? +netMargin.toFixed(1) : null,
      推估90天最低現金水位: Math.round(minFuture),
    };

    // 90 天現金流卡：綠黃橘紅（最低水位 ÷ 平均月支出）
    const ratio = avgExp > 0 ? minFuture / avgExp : (minFuture >= 0 ? 99 : -1);
    const tone = minFuture < 0 ? { c: '#8e2f1c', label: '立即處理' }
      : ratio < 1 ? { c: 'var(--danger)', label: '危險' }
      : ratio < 2 ? { c: '#c77415', label: '警戒' }
      : ratio < 3 ? { c: '#b8860b', label: '注意' }
      : { c: 'var(--ok)', label: '安全' };
    const scoreColor = score >= 80 ? 'var(--ok)' : score >= 60 ? '#b8860b' : 'var(--danger)';
    const C = 2 * Math.PI * 30;
    const barColor = s => s >= 70 ? 'var(--ok)' : s >= 40 ? '#c77415' : 'var(--danger)';
    const items = [
      { label: '現金安全', s: cashSub, d: safeMonths != null ? `可撐 ${safeMonths.toFixed(1)} 個月` : '資料不足' },
      { label: '毛利健康', s: marginSub, d: margin != null ? `毛利率 ${margin.toFixed(1)}%` : '資料不足' },
      { label: '淨利健康', s: netSub, d: netMargin != null ? `營業淨利率 ${netMargin.toFixed(1)}%` : '資料不足' },
      { label: '現金流展望', s: flowSub, d: !n ? '資料不足' : (minFuture < 0 ? '3 個月內恐轉負' : '未來 3 月無缺口') },
    ];
    box.innerHTML = `
      <div class="card" style="padding:16px 18px; display:flex; flex-direction:column; justify-content:center; gap:4px">
        <div style="display:flex; align-items:center; gap:8px">
          <span style="width:10px;height:10px;border-radius:50%;background:${tone.c};flex:0 0 10px"></span>
          <span class="faint" style="font-size:12px">未來 90 天現金流</span>
        </div>
        <div style="font-size:22px; font-weight:700; color:${tone.c}">${tone.label}</div>
        <div class="faint" style="font-size:12.5px">最低水位 ${formatCurrency(minFuture)}</div>
        <div class="faint" style="font-size:11px">現金現水位 ${formatCurrency(totalCash)}・依近 ${n || 0} 個月平均營業淨利推估</div>
      </div>
      <div class="card" style="padding:16px 18px">
        <div style="display:flex; align-items:center; gap:14px; margin-bottom:10px">
          <svg width="72" height="72" viewBox="0 0 72 72" style="flex:0 0 72px">
            <circle cx="36" cy="36" r="30" fill="none" stroke="var(--line-soft)" stroke-width="7"/>
            <circle cx="36" cy="36" r="30" fill="none" stroke="${scoreColor}" stroke-width="7" stroke-linecap="round"
              stroke-dasharray="${(score / 100 * C).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 36 36)"/>
          </svg>
          <div>
            <div class="faint" style="font-size:11px; letter-spacing:.08em">財務健康指數</div>
            <div style="display:flex; align-items:baseline; gap:8px">
              <span style="font-size:30px; font-weight:700; color:${scoreColor}">${score}</span><span class="faint">分</span>
              <span style="font-size:12px; font-weight:700; color:${scoreColor}; border:1px solid ${scoreColor}; border-radius:10px; padding:1px 8px">${grade} 級</span>
            </div>
          </div>
        </div>
        ${items.map(it => `
          <div style="display:flex; justify-content:space-between; font-size:12.5px; margin-top:7px">
            <span>${it.label}</span><span class="faint"><b style="color:var(--ink)">${it.s}</b> · ${it.d}</span>
          </div>
          <div style="height:5px; background:var(--line-soft); border-radius:3px; overflow:hidden; margin-top:3px">
            <div style="height:100%; width:${it.s}%; background:${barColor(it.s)}"></div>
          </div>`).join('')}
      </div>`;
  }

  /* ── AI 財務分析：把整年損益＋現金＋健康指數丟給 /api/analyze（Claude Opus 5）── */
  function collectAIData() {
    const months = PNL_MONTHS.filter(m => pnlIsActualMonth(m)).map(m => {
      const v = pnlMonthValues(m), c = pnlMonthCalc(m);
      const row = { month: m };
      Object.keys(v).forEach(k => { if (k !== '__actual') row[k] = Math.round(Number(v[k]) || 0); });
      row.fee = Math.round(pnlFeeValue(m));
      row.tax = c.tax; row.net_sales = c.net_sales; row.cogs = Math.round(c.cogs);
      row.gross = Math.round(c.gross); row.ctrl = Math.round(c.ctrl);
      row.unctrl = Math.round(c.unctrl); row.opnet = Math.round(c.opnet);
      return row;
    });
    const bal = pnlAccountBalances();
    return {
      店家: '一坨咖啡（獨立咖啡廳，台灣）',
      年度: pnlYear,
      實際月份損益: months,
      現金帳戶: pnlAccounts.map(a => ({ 帳戶: a.name, 餘額: Math.round(bal[a.id] || 0) })),
      健康指數快照: pnlLastHealth,
    };
  }
  // 極簡 Markdown → HTML（##標題 / 清單 / **粗體**），先 escape 再轉，安全
  function mdToHtml(md) {
    const inline = s => escapeHtml(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
    let html = '', inList = false, listType = '';
    const closeList = () => { if (inList) { html += `</${listType}>`; inList = false; } };
    String(md).split('\n').forEach(line => {
      const t = line.trim();
      if (/^##\s/.test(t)) { closeList(); html += `<h4 style="margin:16px 0 6px; color:var(--accent-deep); border-bottom:1px solid var(--line-soft); padding-bottom:4px">${inline(t.replace(/^##\s+/, ''))}</h4>`; }
      else if (/^#\s/.test(t)) { closeList(); html += `<h3 style="margin:14px 0 6px">${inline(t.replace(/^#\s+/, ''))}</h3>`; }
      else if (/^[-*]\s/.test(t)) {
        if (!inList || listType !== 'ul') { closeList(); html += '<ul style="padding-left:20px; margin:4px 0">'; inList = true; listType = 'ul'; }
        html += `<li style="margin:3px 0">${inline(t.replace(/^[-*]\s+/, ''))}</li>`;
      } else if (/^\d+[.、]\s?/.test(t)) {
        if (!inList || listType !== 'ol') { closeList(); html += '<ol style="padding-left:20px; margin:4px 0">'; inList = true; listType = 'ol'; }
        html += `<li style="margin:4px 0">${inline(t.replace(/^\d+[.、]\s?/, ''))}</li>`;
      } else if (t === '') { closeList(); }
      else { closeList(); html += `<p style="margin:5px 0">${inline(t)}</p>`; }
    });
    closeList();
    return html;
  }
  let aiRecId = null;   // 目前 modal 顯示中的紀錄 id
  async function loadAIHistory(selectId) {
    const { data } = await sb.from('ai_analyses').select('id,year,created_at').eq('kind', 'pnl').order('created_at', { ascending: false }).limit(100);
    const list = data || [];
    F('aiHistory').innerHTML = list.length
      ? list.map(r => `<option value="${r.id}">${new Date(r.created_at).toLocaleString('zh-TW', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}・${r.year || '—'}年</option>`).join('')
      : '<option value="">（還沒有分析紀錄）</option>';
    if (selectId) F('aiHistory').value = selectId;
    return list;
  }
  async function showAIRecord(id) {
    aiRecId = id || null;
    if (!id) {
      F('aiBody').innerHTML = '<p class="muted faint" style="padding:20px 0; text-align:center">還沒有分析紀錄，關掉後按「AI 分析」跑第一份。</p>';
      F('aiMeta').textContent = '';
      return;
    }
    const { data: r } = await sb.from('ai_analyses').select('*').eq('id', id).maybeSingle();
    if (!r) return;
    F('aiBody').innerHTML = mdToHtml(r.content);
    F('aiMeta').textContent = `・${new Date(r.created_at).toLocaleString('zh-TW')}` +
      (r.tokens_in ? `・tokens ${r.tokens_in.toLocaleString()}+${(r.tokens_out || 0).toLocaleString()}` : '');
  }
  async function runPnlAI() {
    const btn = F('pnlAI');
    const { data: { session } } = await sb.auth.getSession();
    if (!session) { toast('請重新登入', 'error'); return; }
    aiRecId = null;
    F('aiMeta').textContent = '';
    F('aiHistory').innerHTML = '<option value="">（分析中…）</option>';
    F('aiBody').innerHTML = '<p class="muted" style="padding:24px 0; text-align:center">Claude 正在細算你的帳（約 1 分鐘，別關這個視窗）…</p>';
    F('aiModal').classList.add('show');
    btn.disabled = true;
    try {
      const r = await fetch('/api/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: session.access_token, data: collectAIData() }),
      });
      const j = await r.json().catch(() => ({ error: '伺服器回應異常（可能逾時），稍後可到「分析紀錄」看有沒有存到' }));
      if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status));
      F('aiBody').innerHTML = mdToHtml(j.text);
      if (j.usage) F('aiMeta').textContent = `・本次用量 ${j.usage.input.toLocaleString()} + ${j.usage.output.toLocaleString()} tokens`;
      aiRecId = j.saved_id || null;
      if (j.saved_id) await loadAIHistory(j.saved_id);
      else toast('分析完成，但存檔失敗——請先到 Supabase 跑 db/47_ai_analyses.sql', 'error');
    } catch (e) {
      F('aiBody').innerHTML = `<p style="color:var(--danger); padding:12px 0">${escapeHtml(e.message)}</p>`;
      loadAIHistory();
    } finally {
      btn.disabled = false;
    }
  }

  function onPnlInput(e) {
    const m = Number(e.target.dataset.m), k = e.target.dataset.k;
    const val = e.target.value === '' ? 0 : Number(e.target.value);
    if (!pnlData[m]) {
      pnlData[m] = { year: pnlYear, month: m };
      // 非自動科目(收入/折扣/固定成本)用預測值墊底；自動科目(叫貨/薪資/帳本)留 0——沒真實帳就不假裝成本
      PNL_INPUTS.forEach(kk => pnlData[m][kk] = pnlIsAutoKey(kk) ? 0 : pnlForecastValue(kk));
      F('pnlGrid').querySelectorAll(`input[data-m="${m}"]`).forEach(x => { x.style.background = ''; x.style.color = ''; x.style.fontStyle = ''; });
    }
    pnlData[m][k] = val;
    // 即時更新該欄小計 + 全年 + 摘要（不重建，保留游標）
    const c = pnlMonthCalc(m);
    ['tax','net_sales','cogs','gross','ctrl','unctrl','opnet'].forEach(ck => {
      const cell = F('pnlGrid').querySelector(`td[data-m="${m}"][data-c="${ck}"]`);
      if (cell) cell.textContent = formatCurrency(c[ck]);
    });
    pnlRefreshTotals();
  }
  function pnlRefreshTotals() {
    const mv = {}, mc = {};
    PNL_MONTHS.forEach(m => { mv[m] = pnlMonthValues(m); mc[m] = pnlMonthCalc(m); });
    PNL_INPUTS.forEach(k => { const c = F('pnlGrid').querySelector(`td[data-annk="${k}"]`); if (c) c.textContent = formatCurrency(PNL_MONTHS.reduce((s, m) => s + (mv[m][k] || 0), 0)); });
    ['tax','net_sales','cogs','gross','ctrl','unctrl','opnet'].forEach(ck => { const c = F('pnlGrid').querySelector(`td[data-annc="${ck}"]`); if (c) c.textContent = formatCurrency(PNL_MONTHS.reduce((s, m) => s + mc[m][ck], 0)); });
    pnlRenderSummary(); pnlRenderVariance();
  }
  async function onPnlBlur(e) {
    const m = Number(e.target.dataset.m);
    if (!pnlData[m]) return;
    const payload = { year: pnlYear, month: m };
    PNL_INPUTS.forEach(k => payload[k] = Number(pnlData[m][k] || 0));
    const { error } = await sb.from('pnl_monthly').upsert(payload, { onConflict: 'year,month' });
    if (error) { toast('儲存失敗：' + error.message, 'error'); return; }
    renderPnlGrid(); // 重整，刷新其他月份的預測值
  }

  function pnlRenderSummary() {
    const mc = {}; PNL_MONTHS.forEach(m => mc[m] = pnlMonthCalc(m));
    const filled = pnlFilledMonths();
    const annRev = PNL_MONTHS.reduce((s, m) => s + mc[m].net_sales, 0);
    const annNet = PNL_MONTHS.reduce((s, m) => s + mc[m].opnet, 0);
    const loss = PNL_MONTHS.filter(m => mc[m].net_sales > 0 && mc[m].opnet < 0).length; // 只算有收入的月份，避免未填月份假警報
    const margin = annRev > 0 ? Math.round(annNet / annRev * 100) : 0; // 淨利率
    const cards = [
      ['全年營收（淨額）', formatCurrency(annRev), `已填 ${filled.length} 月＋預測 ${12 - filled.length} 月`, ''],
      ['全年營業淨利', formatCurrency(annNet), (annNet >= 0 ? '預估獲利' : '預估虧損') + `・淨利率 ${margin}%`, annNet >= 0 ? '#2e7d32' : '#c0392b'],
      ['平均每月淨利', formatCurrency(Math.round(annNet / 12)), '', ''],
      ['可能虧損月數', loss + ' 個月', loss ? '注意現金流' : '全年皆獲利', loss ? '#c0392b' : '#2e7d32'],
    ];
    F('pnlSummary').innerHTML = cards.map(c => `<div class="card" style="margin:0; padding:12px"><div class="muted faint" style="font-size:12px">${c[0]}</div><div style="font-size:20px; font-weight:700; color:${c[3] || 'inherit'}">${c[1]}</div><div class="muted faint" style="font-size:11px">${c[2]}</div></div>`).join('');
  }
  function pnlRenderVariance() {
    const filled = pnlFilledMonths();
    const tb = F('pnlVariance').querySelector('tbody');
    if (filled.length < 2) { tb.innerHTML = '<tr><td colspan="4" class="muted faint">至少填 2 個月後，這裡會顯示每月淨利與平均的落差。</td></tr>'; return; }
    const mc = {}; filled.forEach(m => mc[m] = pnlMonthCalc(m));
    const baseline = Math.round(filled.reduce((s, m) => s + mc[m].opnet, 0) / filled.length);
    tb.innerHTML = filled.map(m => {
      const act = mc[m].opnet, diff = act - baseline, col = diff >= 0 ? '#2e7d32' : '#c0392b';
      return `<tr><td>${m}月</td><td class="num">${formatCurrency(baseline)}</td><td class="num">${formatCurrency(act)}</td><td class="num" style="color:${col}">${diff >= 0 ? '+' : ''}${formatCurrency(diff)}</td></tr>`;
    }).join('');
  }
  async function pnlApplySeed(year, silent) {
    const rows = Object.keys(PNL_SEED).map(m => {
      const r = { year: year, month: Number(m) };
      PNL_INPUTS.forEach(k => r[k] = 0);
      Object.assign(r, PNL_FIXED_SEED, PNL_SEED[m]);
      return r;
    });
    const { error } = await sb.from('pnl_monthly').upsert(rows, { onConflict: 'year,month' });
    if (error) { toast('帶入失敗：' + error.message, 'error'); return false; }
    if (!silent) toast('✅ 已帶入 1–5 月，請逐格核對');
    return true;
  }
  async function pnlSeedData() {
    if (!confirm('用截圖讀到的 1–5 月數字帶入 ' + pnlYear + ' 年？\n（同月若已有資料會被覆蓋。帶入後請務必逐格核對，尤其 1 月薪資與各空白格。）')) return;
    if (await pnlApplySeed(pnlYear, false)) loadPnl();
  }

  /* ============================================================
   * 4) 庫存叫貨
   * ========================================================== */
  let purchases = [], stockItems = [], invLoaded = false, invMonthInited = false;
  let costMap = {};  // { 分類名稱: 損益科目key }

  // 損益成本對應可選的科目
  // 叫貨分類可對應的損益科目（銷貨成本）
  const PNL_MAP_OPTIONS = [
    { v: 'none', label: '— 不列入損益 —' },
    { v: 'cost_beans', label: '咖啡豆成本' },
    { v: 'cost_food', label: '食材成本' },
    { v: 'cost_packaging', label: '耗材（杯子包裝紙巾等）' },
    { v: 'cost_other_cogs', label: '其他銷貨成本' },
  ];
  // 帳本支出分類可對應的損益科目（費用）
  const PNL_MAP_OPTIONS_LEDGER = [
    { v: 'none', label: '— 不列入損益 —' },
    { v: 'rent', label: '租金' },
    { v: 'water_gas', label: '水費、瓦斯' },
    { v: 'electric', label: '電費' },
    { v: 'equip_repair', label: '設備維修費' },
    { v: 'equip_maintain', label: '設備保養費' },
    { v: 'misc_purchase', label: '雜項購置' },
    { v: 'other_ctrl', label: '其他可控費用' },
    { v: 'own_ctrl', label: '★ 自己一行（可控費用）' },
    { v: 'own_unctrl', label: '★ 自己一行（不可控費用）' },
  ];
  let pnlLedgerCats = [];  // 帳本支出分類（排除自動的進貨/薪資）

  async function loadInventory() {
    const [{ data: pdata, error }, { data: sdata }, { data: mdata }, { data: lcats }] = await Promise.all([
      sb.from('purchases').select('*').order('order_date', { ascending: false }).order('created_at', { ascending: false }),
      sb.from('stock_items').select('*').eq('is_active', true).order('sort_order').order('name'),
      sb.from('pnl_cost_map').select('*'),
      sb.from('ledger_categories').select('name,kind'),
    ]);
    if (error) { F('invTable').querySelector('tbody').innerHTML = `<tr><td colspan="8" class="muted faint">讀取失敗：${escapeHtml(error.message)}</td></tr>`; return; }
    purchases = pdata || [];
    stockItems = sdata || [];
    costMap = {}; (mdata || []).forEach(r => costMap[r.category] = r.pnl_line);
    // 帳本支出分類（進貨/薪資由叫貨/薪資自動算，不放進對應）
    pnlLedgerCats = [...new Set((lcats || []).filter(c => c.kind === 'expense' && c.name !== '進貨' && c.name !== '薪資').map(c => c.name))];
    invLoaded = true;
    fillYearSelect(F('inv_year'), purchases.map(p => p.order_date), F('inv_year').value);
    if (!invMonthInited) { F('inv_month').value = String(new Date().getMonth() + 1); invMonthInited = true; }  // 預設當月
    renderInventory();
    renderStockList();
    renderCostMap();
    fillItemSelect();
    refreshDatalists();
  }

  // 所有出現過的分類（庫存固定分類 + 品項分類 + 採購分類）
  function allCategories() {
    // 只列「叫貨／庫存」分類（帳本分類在財務設定→分類管理那邊對應）
    const set = new Set(['糖漿', '乳品', '茶包｜茶粉', '咖啡豆', '耗材']);
    stockItems.forEach(s => { if (s.category) set.add(s.category); });
    purchases.forEach(p => { if (p.category) set.add(p.category); });
    return [...set].sort();
  }

  function renderCostMap() {
    const tb = F('costMapTable').querySelector('tbody');
    const cats = allCategories();
    if (!cats.length) { tb.innerHTML = '<tr><td colspan="2" class="muted faint">尚無分類，先去新增品項/叫貨並設定分類。</td></tr>'; return; }
    tb.innerHTML = cats.map(cat => {
      const cur = costMap[cat] || 'none';
      const opts = PNL_MAP_OPTIONS.map(o => `<option value="${o.v}" ${o.v === cur ? 'selected' : ''}>${o.label}</option>`).join('');
      return `<tr><td>${escapeHtml(cat)}</td><td><select class="input" data-cat="${escapeHtml(cat)}" style="width:auto; min-width:200px">${opts}</select></td></tr>`;
    }).join('');
    tb.querySelectorAll('select[data-cat]').forEach(sel => sel.addEventListener('change', () => saveCostMap(sel.dataset.cat, sel.value)));
  }

  async function saveCostMap(category, line) {
    costMap[category] = line;
    const { error } = await sb.from('pnl_cost_map').upsert({ category, pnl_line: line }, { onConflict: 'category' });
    if (error) { toast('儲存失敗：' + error.message, 'error'); return; }
    toast('✅ 已設定「' + category + '」');
  }

  // 依「大分類」過濾品項下拉；currentName 為編輯時既有值（保留可選）
  function fillItemSelect(currentName) {
    const cat = F('p_cat_filter') ? F('p_cat_filter').value : '';
    const items = (cat && cat !== '__custom__') ? stockItems.filter(s => s.category === cat) : [];
    const names = items.map(s => s.name);
    let html = '<option value="">選擇品項…</option>' +
      items.map(s => `<option value="${escapeHtml(s.name)}">${escapeHtml(s.name)}${s.unit ? `（${escapeHtml(s.unit)}）` : ''}</option>`).join('');
    if (currentName && !names.includes(currentName)) html += `<option value="${escapeHtml(currentName)}" selected>${escapeHtml(currentName)}（清單外）</option>`;
    F('p_item').innerHTML = html;
    if (currentName) F('p_item').value = currentName;
  }

  function monthRange(which) {
    const d = new Date();
    let y = d.getFullYear(), m = d.getMonth(); // 0-based
    if (which === 'last') { m -= 1; if (m < 0) { m = 11; y--; } }
    const start = `${y}-${String(m + 1).padStart(2, '0')}-01`;
    const end = new Date(y, m + 1, 0);
    const endStr = `${end.getFullYear()}-${String(end.getMonth() + 1).padStart(2, '0')}-${String(end.getDate()).padStart(2, '0')}`;
    return { start, end: endStr };
  }

  // 年份下拉共用：依資料的日期建年份選項 + 全部，預設今年
  function fillYearSelect(el, dates, keep) {
    const cur = String(new Date().getFullYear());
    const years = [...new Set(dates.map(d => (d || '').slice(0, 4)).filter(Boolean))];
    if (!years.includes(cur)) years.push(cur);
    years.sort().reverse();
    const sel = (keep && (years.includes(keep) || keep === 'all')) ? keep : cur;
    el.innerHTML = years.map(y => `<option value="${y}">${y}年</option>`).join('') + '<option value="all">全部</option>';
    el.value = sel;
  }

  F('inv_year').addEventListener('change', renderInventory);
  F('inv_month').addEventListener('change', renderInventory);

  function renderInventory() {
    const yr = F('inv_year').value, mo = F('inv_month').value;
    let rows = (yr === 'all') ? purchases : purchases.filter(p => (p.order_date || '').slice(0, 4) === yr);
    if (mo !== 'all') rows = rows.filter(p => Number((p.order_date || '').slice(5, 7)) === Number(mo));
    const total = rows.reduce((s, p) => s + Number(p.total_cost || 0), 0);
    F('inv_sum').textContent = `${rows.length} 筆・採購成本 ${formatCurrency(total)}`;

    const tb = F('invTable').querySelector('tbody');
    tb.innerHTML = rows.length ? rows.map(p => `
      <tr data-id="${p.id}" style="cursor:pointer">
        <td>${(p.order_date || '').replace(/-/g, '/').slice(5)}</td>
        <td>${escapeHtml(p.item_name)}${p.category ? ` <span class="faint">${escapeHtml(p.category)}</span>` : ''}</td>
        <td class="num">${p.quantity}</td>
        <td>${escapeHtml(p.unit || '')}</td>
        <td class="num">${p.unit_cost ? formatCurrency(p.unit_cost) : '—'}</td>
        <td class="num" style="font-weight:600">${formatCurrency(p.total_cost)}</td>
        <td class="faint">${escapeHtml(p.supplier || '')}</td>
        <td class="num faint">編輯 ›</td>
      </tr>`).join('') : '<tr><td colspan="8" class="muted faint">這段期間沒有叫貨紀錄</td></tr>';
    tb.querySelectorAll('tr[data-id]').forEach(tr => tr.addEventListener('click', () => openPurModal(tr.dataset.id)));

    renderInvRef();
  }

  // 叫貨參考：每個品項上次數量/日期、近期平均（近3次）、總花費
  function renderInvRef() {
    const byItem = {};
    // purchases 已依日期新到舊排序
    purchases.forEach(p => {
      const k = p.item_name;
      if (!byItem[k]) byItem[k] = [];
      byItem[k].push(p);
    });
    const items = Object.keys(byItem).sort((a, b) => byItem[b][0].order_date.localeCompare(byItem[a][0].order_date));
    const tb = F('invRefTable').querySelector('tbody');
    if (!items.length) { tb.innerHTML = '<tr><td colspan="6" class="muted faint">還沒有資料，新增幾筆叫貨後這裡就會出現參考數量</td></tr>'; return; }
    tb.innerHTML = items.map(name => {
      const list = byItem[name]; // 新到舊
      const last = list[0];
      const recent = list.slice(0, 3);
      const avg = recent.reduce((s, p) => s + Number(p.quantity || 0), 0) / recent.length;
      const spend = list.reduce((s, p) => s + Number(p.total_cost || 0), 0);
      return `<tr>
        <td>${escapeHtml(name)}</td>
        <td class="num" style="font-weight:600">${last.quantity} ${escapeHtml(last.unit || '')}</td>
        <td>${(last.order_date || '').replace(/-/g, '/')}</td>
        <td class="num">${avg.toFixed(avg % 1 ? 1 : 0)} ${escapeHtml(last.unit || '')}</td>
        <td class="num">${list.length}</td>
        <td class="num faint">${formatCurrency(spend)}</td>
      </tr>`;
    }).join('');
  }

  function refreshDatalists() {
    const uniq = (arr) => [...new Set(arr.filter(Boolean))];
    F('supList').innerHTML = uniq([...purchases.map(p => p.supplier), ...stockItems.map(s => s.vendor)]).map(v => `<option value="${escapeHtml(v)}">`).join('');
    F('svendorList').innerHTML = uniq(stockItems.map(s => s.vendor)).map(v => `<option value="${escapeHtml(v)}">`).join('');
  }

  /* ===== 庫存品項主檔 ===== */
  const UNIT_PRESETS = ['g', '磅', 'ml', '罐'];
  const STOCK_CATS = ['糖漿', '乳品', '茶包｜茶粉', '咖啡豆', '耗材'];
  let editStockId = null;

  function renderStockList() {
    F('stockCount').textContent = stockItems.length;
    const tb = F('stockTable').querySelector('tbody');
    if (!stockItems.length) { tb.innerHTML = '<tr><td colspan="7" class="muted faint">尚無品項，點「新增品項」建立叫貨用的清單</td></tr>'; return; }
    tb.innerHTML = stockItems.map(s => `
      <tr data-id="${s.id}" style="cursor:pointer">
        <td style="font-weight:500">${escapeHtml(s.name)}</td>
        <td style="white-space:nowrap">${escapeHtml(s.category || '')}</td>
        <td style="white-space:nowrap">${escapeHtml(s.capacity || '')}</td>
        <td style="white-space:nowrap">${escapeHtml(s.unit || '')}</td>
        <td class="num" style="white-space:nowrap">${s.cost ? formatCurrency(s.cost) : '—'}</td>
        <td class="faint">${escapeHtml(s.vendor || '')}</td>
        <td class="num faint">編輯 ›</td>
      </tr>`).join('');
    tb.querySelectorAll('tr[data-id]').forEach(tr => tr.addEventListener('click', () => openStockModal(tr.dataset.id)));
  }

  F('stockToggle').addEventListener('click', () => {
    const hidden = F('stockBody').classList.toggle('hidden');
    F('stockChev').textContent = hidden ? '▸' : '▾';
  });

  function buildUnitOptions(current) {
    const units = [...new Set([...UNIT_PRESETS, ...stockItems.map(s => s.unit).filter(Boolean), current].filter(Boolean))];
    F('s_unit').innerHTML = '<option value="">—</option>'
      + units.map(u => `<option value="${escapeHtml(u)}" ${u === current ? 'selected' : ''}>${escapeHtml(u)}</option>`).join('')
      + '<option value="__add__">＋ 新增單位…</option>';
  }

  F('s_unit') && F('s_unit').addEventListener('change', () => {
    if (F('s_unit').value === '__add__') {
      const u = prompt('新增單位（例：包、箱、kg）：');
      buildUnitOptions(u && u.trim() ? u.trim() : '');
    }
  });

  function buildCategoryOptions(current) {
    const cats = [...new Set([...STOCK_CATS, ...stockItems.map(s => s.category).filter(Boolean), current].filter(Boolean))];
    F('s_category').innerHTML = '<option value="">—</option>'
      + cats.map(c => `<option value="${escapeHtml(c)}" ${c === current ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('')
      + '<option value="__add__">＋ 新增分類…</option>';
  }
  F('s_category') && F('s_category').addEventListener('change', () => {
    if (F('s_category').value === '__add__') {
      const c = prompt('新增分類：');
      buildCategoryOptions(c && c.trim() ? c.trim() : '');
    }
  });

  F('addStock').addEventListener('click', () => openStockModal(null));
  F('s_cancel').addEventListener('click', () => F('stockModal').classList.remove('show'));

  function openStockModal(id) {
    editStockId = id;
    const s = id ? stockItems.find(x => x.id === id) : null;
    F('stockModalTitle').textContent = s ? '編輯品項' : '新增品項';
    F('s_name').value = s ? s.name : '';
    F('s_cost').value = s ? (s.cost || '') : '';
    F('s_vendor').value = s ? (s.vendor || '') : '';
    F('s_capacity').value = s ? (s.capacity || '') : '';
    F('s_note').value = s ? (s.note || '') : '';
    buildUnitOptions(s ? (s.unit || '') : '');
    buildCategoryOptions(s ? (s.category || '') : '');
    F('s_err').textContent = '';
    F('s_delete').style.visibility = s ? 'visible' : 'hidden';
    F('stockModal').classList.add('show');
  }

  F('s_save').addEventListener('click', async () => {
    F('s_err').textContent = '';
    const name = F('s_name').value.trim();
    if (!name) { F('s_err').textContent = '請填品名'; return; }
    let unit = F('s_unit').value; if (unit === '__add__') unit = '';
    let category = F('s_category').value; if (category === '__add__') category = '';
    const btn = F('s_save'); btn.disabled = true; btn.textContent = '儲存中…';
    const payload = {
      name, cost: Number(F('s_cost').value) || 0, category: category || null,
      vendor: F('s_vendor').value.trim() || null, unit: unit || null,
      capacity: F('s_capacity').value.trim() || null, note: F('s_note').value.trim() || null,
    };
    let error;
    if (editStockId) ({ error } = await sb.from('stock_items').update(payload).eq('id', editStockId));
    else ({ error } = await sb.from('stock_items').insert(payload));
    btn.disabled = false; btn.textContent = '儲存';
    if (error) { F('s_err').textContent = '儲存失敗：' + error.message; return; }
    F('stockModal').classList.remove('show'); toast('✅ 已儲存'); loadInventory();
  });

  F('s_delete').addEventListener('click', async () => {
    if (!editStockId || !confirm('確定刪除這個品項？（不影響已存在的叫貨紀錄）')) return;
    const { error } = await sb.from('stock_items').delete().eq('id', editStockId);
    if (error) { toast('刪除失敗：' + error.message, 'error'); return; }
    F('stockModal').classList.remove('show'); toast('已刪除'); loadInventory();
  });

  // 叫貨選品項時自動帶入單位/廠商/成本
  F('p_item').addEventListener('change', () => {
    const s = stockItems.find(x => x.name === F('p_item').value);
    if (s) {
      F('p_unit').value = s.unit || '';
      F('p_supplier').value = s.vendor || '';
      F('p_cost').value = s.cost || '';
      calcSub();
    }
  });

  // 大分類（跟著庫存分類）→ 選好才選子品項；「自訂」可手打品項
  function buildPurCatOptions(current) {
    const cats = [...new Set(stockItems.map(s => s.category).filter(Boolean))]
      .sort((a, b) => (STOCK_CATS.indexOf(a) < 0 ? 99 : STOCK_CATS.indexOf(a)) - (STOCK_CATS.indexOf(b) < 0 ? 99 : STOCK_CATS.indexOf(b)));
    F('p_cat_filter').innerHTML = '<option value="">選分類…</option>'
      + cats.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('')
      + '<option value="__custom__">自訂</option>';
    F('p_cat_filter').value = current || '';
  }
  function onPurCatChange() {
    const custom = F('p_cat_filter').value === '__custom__';
    F('p_item').classList.toggle('hidden', custom);
    F('p_item_custom').classList.toggle('hidden', !custom);
    if (!custom) fillItemSelect();
  }
  F('p_cat_filter').addEventListener('change', onPurCatChange);

  // 叫貨 modal
  let editPurId = null;
  F('addPurchase').addEventListener('click', () => openPurModal(null));
  F('p_cancel').addEventListener('click', () => F('purModal').classList.remove('show'));
  function calcSub() {
    const sub = (Number(F('p_qty').value) || 0) * (Number(F('p_cost').value) || 0);
    F('p_subtotal').value = formatCurrency(sub);
    return sub;
  }
  F('p_qty').addEventListener('input', calcSub);
  F('p_cost').addEventListener('input', calcSub);

  async function openPurModal(id) {
    editPurId = id;
    const p = id ? purchases.find(x => x.id === id) : null;
    F('purModalTitle').textContent = p ? '編輯叫貨' : '新增叫貨';
    F('p_date').value = p ? p.order_date : todayStr();
    // 大分類：依品項在庫存的分類；庫存沒有此品項 → 自訂
    let cat = '';
    if (p) { const s = stockItems.find(x => x.name === p.item_name); cat = s ? (s.category || '') : '__custom__'; }
    buildPurCatOptions(cat);
    onPurCatChange();
    if (cat === '__custom__') F('p_item_custom').value = p ? p.item_name : '';
    else fillItemSelect(p ? p.item_name : null);
    F('p_qty').value = p ? p.quantity : '';
    F('p_unit').value = p ? (p.unit || '') : '';
    F('p_cost').value = p ? p.unit_cost : '';
    F('p_supplier').value = p ? (p.supplier || '') : '';
    F('p_fee').value = p && p.fee ? p.fee : '';
    F('p_note').value = p ? (p.note || '') : '';
    F('p_err').textContent = '';
    calcSub();
    F('p_delete').style.visibility = p ? 'visible' : 'hidden';
    await ensureAccounts();
    let accId = '';
    if (p) { const { data: le } = await sb.from('ledger_entries').select('account_id').eq('source', 'purchase').eq('source_id', p.id).maybeSingle(); accId = le ? le.account_id : ''; }
    F('p_account').innerHTML = accountOptions(accId);
    F('purModal').classList.add('show');
  }

  F('p_save').addEventListener('click', async () => {
    F('p_err').textContent = '';
    const cat = F('p_cat_filter').value;
    const custom = cat === '__custom__';
    const item = (custom ? F('p_item_custom').value : F('p_item').value).trim();
    const date = F('p_date').value;
    if (!date || !item) { F('p_err').textContent = '請選大分類與品項（自訂請填品項名稱）'; return; }
    const qty = Number(F('p_qty').value) || 0;
    const cost = Number(F('p_cost').value) || 0;
    const btn = F('p_save'); btn.disabled = true; btn.textContent = '儲存中…';
    const fee = Number(F('p_fee').value) || 0;
    const payload = {
      order_date: date, item_name: item, category: (cat && !custom) ? cat : null,
      quantity: qty, unit: F('p_unit').value.trim() || null, unit_cost: cost, total_cost: qty * cost,
      supplier: F('p_supplier').value.trim() || null, note: F('p_note').value.trim() || null, fee,
    };
    let saved, error;
    if (editPurId) ({ data: saved, error } = await sb.from('purchases').update(payload).eq('id', editPurId).select().single());
    else ({ data: saved, error } = await sb.from('purchases').insert(payload).select().single());
    if (error) { btn.disabled = false; btn.textContent = '儲存'; F('p_err').textContent = '儲存失敗：' + error.message; return; }
    // 連動帳本：選了付款帳戶就記一筆「支出・進貨」（含手續費，重存先清舊的）
    const accId = F('p_account').value;
    await sb.from('ledger_entries').delete().eq('source', 'purchase').eq('source_id', saved.id);
    if (accId) await sb.from('ledger_entries').insert({ account_id: accId, type: '支出', category: '進貨', amount: payload.total_cost, fee, description: `叫貨：${payload.item_name}${fee ? `（手續費 ${fee}）` : ''}`, entry_date: payload.order_date, source: 'purchase', source_id: saved.id });
    btn.disabled = false; btn.textContent = '儲存';
    F('purModal').classList.remove('show'); toast('✅ 已儲存'); loadInventory();
  });

  F('p_delete').addEventListener('click', async () => {
    if (!editPurId || !confirm('確定刪除這筆叫貨紀錄？')) return;
    await sb.from('ledger_entries').delete().eq('source', 'purchase').eq('source_id', editPurId);
    const { error } = await sb.from('purchases').delete().eq('id', editPurId);
    if (error) { toast('刪除失敗：' + error.message, 'error'); return; }
    F('purModal').classList.remove('show'); toast('已刪除'); loadInventory();
  });

  /* ============================================================
   * 5) 打卡審核（補打卡申請）
   * ========================================================== */
  let reviewMap = {};
  const KIND_LABEL = { clock_in: '上班', clock_out: '下班' };
  function hhmmIso(iso) { return iso ? new Date(iso).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' }) : ''; }
  const nameOf = id => (staffList.find(s => s.id === id) || {}).name || '—';

  async function refreshReviewBadge() {
    const { count } = await sb.from('attendance_requests').select('id', { count: 'exact', head: true }).eq('status', 'pending');
    revCount = count || 0; renderNav();   // 數字顯示在導覽「打卡審核」旁
  }

  async function loadReviews() {
    const { data } = await sb.from('attendance_requests').select('*').order('created_at', { ascending: false }).limit(60);
    const reqs = data || [];
    reviewMap = {}; reqs.forEach(r => reviewMap[r.id] = r);
    const pending = reqs.filter(r => r.status === 'pending');
    const done = reqs.filter(r => r.status !== 'pending').slice(0, 20);

    F('reviewPending').innerHTML = pending.length ? pending.map(r => `
      <div class="list-row" style="cursor:default">
        <div>
          <div style="font-weight:500">${escapeHtml(nameOf(r.staff_id))}　${r.work_date.replace(/-/g,'/')} 補${KIND_LABEL[r.kind]} ${hhmmIso(r.requested_time)}</div>
          <div class="faint">${escapeHtml(r.reason || '')}</div>
        </div>
        <div class="flex">
          <button class="btn btn-primary btn-sm" data-ok="${r.id}">核准</button>
          <button class="btn btn-ghost btn-sm" data-no="${r.id}">駁回</button>
          <button class="btn btn-danger btn-sm" data-del="${r.id}">刪除</button>
        </div>
      </div>`).join('') : '<p class="muted faint">目前沒有待審核的申請 🎉</p>';

    F('reviewDone').innerHTML = done.length ? done.map(r => {
      const st = r.status === 'approved' ? '<span class="badge badge-ok">已核准</span>' : '<span class="badge badge-ded">已駁回</span>';
      return `<div class="list-row" style="cursor:default"><div>${escapeHtml(nameOf(r.staff_id))}　${r.work_date.replace(/-/g,'/')} 補${KIND_LABEL[r.kind]} ${hhmmIso(r.requested_time)}</div><div class="flex" style="gap:8px;align-items:center">${st}<button class="btn btn-danger btn-sm" data-del="${r.id}">刪除</button></div></div>`;
    }).join('') : '<p class="muted faint">尚無紀錄</p>';

    F('reviewPending').querySelectorAll('[data-ok]').forEach(b => b.addEventListener('click', () => approveReq(reviewMap[b.dataset.ok])));
    F('reviewPending').querySelectorAll('[data-no]').forEach(b => b.addEventListener('click', () => rejectReq(reviewMap[b.dataset.no])));
    document.querySelectorAll('#reviewPending [data-del], #reviewDone [data-del]').forEach(b => b.addEventListener('click', () => deleteReq(reviewMap[b.dataset.del])));
  }
  async function deleteReq(req) {
    if (!req || !confirm('確定刪除這筆補打卡申請？（不影響已核准寫入的打卡紀錄）')) return;
    const { error } = await sb.from('attendance_requests').delete().eq('id', req.id);
    if (error) { toast('刪除失敗：' + error.message, 'error'); return; }
    toast('已刪除'); loadReviews(); refreshReviewBadge();
  }

  async function approveReq(req) {
    if (!req) return;
    const field = req.kind === 'clock_in' ? 'clock_in' : 'clock_out';
    const { data: existing } = await sb.from('attendance').select('id').eq('staff_id', req.staff_id).eq('work_date', req.work_date).maybeSingle();
    let aerr;
    if (existing) ({ error: aerr } = await sb.from('attendance').update({ [field]: req.requested_time }).eq('id', existing.id));
    else ({ error: aerr } = await sb.from('attendance').insert({ staff_id: req.staff_id, work_date: req.work_date, [field]: req.requested_time }));
    if (aerr) { toast('寫入打卡失敗：' + aerr.message, 'error'); return; }
    const { error } = await sb.from('attendance_requests').update({ status: 'approved', reviewed_by: ME.id, reviewed_at: new Date().toISOString() }).eq('id', req.id);
    if (error) { toast('更新失敗：' + error.message, 'error'); return; }
    toast('✅ 已核准並記入打卡'); loadReviews(); refreshReviewBadge();
  }

  async function rejectReq(req) {
    if (!req || !confirm('確定駁回這筆補打卡申請？')) return;
    const { error } = await sb.from('attendance_requests').update({ status: 'rejected', reviewed_by: ME.id, reviewed_at: new Date().toISOString() }).eq('id', req.id);
    if (error) { toast('操作失敗：' + error.message, 'error'); return; }
    toast('已駁回'); loadReviews(); refreshReviewBadge();
  }

  /* ============================================================
   * 5d) 員工公告（老闆發布；員工首頁確認已讀）
   * ========================================================== */
  let annAt = null;
  async function loadAnnounce() {
    const { data } = await sb.from('site_settings').select('staff_announcement,staff_announcement_at').eq('id', 1).maybeSingle();
    F('annText').value = (data && data.staff_announcement) || '';
    annAt = (data && data.staff_announcement_at) || null;
    F('annMsg').textContent = '';
    renderAckList();
  }
  async function renderAckList() {
    if (!annAt) { F('annAckSum').textContent = ''; F('annAckList').innerHTML = '<p class="muted faint">尚未發布公告。</p>'; return; }
    const { data } = await sb.from('announcement_acks').select('staff_id,ack_at').eq('announced_at', annAt);
    const acks = data || [];
    const active = staffList.filter(s => s.is_active !== false);
    F('annAckSum').textContent = `・${acks.length}/${active.length} 已讀`;
    F('annAckList').innerHTML = active.length ? active.map(s => {
      const a = acks.find(x => x.staff_id === s.id);
      return `<div class="list-row" style="cursor:default"><div>${escapeHtml(s.name)}</div>${a ? `<span class="badge badge-ok">已讀 ${new Date(a.ack_at).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>` : '<span class="badge badge-wait">未讀</span>'}</div>`;
    }).join('') : '<p class="muted faint">尚無員工</p>';
  }
  async function saveAnnounce(clear) {
    const txt = clear ? '' : F('annText').value.trim();
    const btn = F('annSave'); btn.disabled = true; btn.textContent = '發布中…';
    const at = new Date().toISOString();
    const { error } = await sb.from('site_settings').update({ staff_announcement: txt || null, staff_announcement_at: txt ? at : null }).eq('id', 1);
    btn.disabled = false; btn.textContent = '發布公告';
    if (error) { F('annMsg').textContent = '失敗：' + error.message; return; }
    if (clear) F('annText').value = '';
    annAt = txt ? at : null;
    F('annMsg').textContent = txt ? '✅ 已發布，員工需重新確認' : '✅ 已清空公告';
    toast(txt ? '✅ 公告已發布' : '已清空公告'); renderAckList();
  }
  F('annSave').addEventListener('click', () => saveAnnounce(false));
  F('annClear').addEventListener('click', () => { if (confirm('確定清空公告？員工首頁將不再顯示。')) saveAnnounce(true); });

  /* ============================================================
   * 5b) 出勤總表（老闆看全部員工）
   * ========================================================== */
  let amYear, amMonth;
  function initAttendNav() {
    const d = new Date();
    amYear = d.getFullYear(); amMonth = d.getMonth() + 1;
    F('am-prev').addEventListener('click', () => { amMonth--; if (amMonth < 1) { amMonth = 12; amYear--; } loadAttendanceSummary(); });
    F('am-next').addEventListener('click', () => { amMonth++; if (amMonth > 12) { amMonth = 1; amYear++; } loadAttendanceSummary(); });
  }
  async function loadAttendanceSummary() {
    F('am-label').textContent = `${amYear}年${amMonth}月`;
    const start = `${amYear}-${String(amMonth).padStart(2, '0')}-01`;
    const endD = new Date(amYear, amMonth, 0);
    const endStr = `${endD.getFullYear()}-${String(endD.getMonth() + 1).padStart(2, '0')}-${String(endD.getDate()).padStart(2, '0')}`;
    const [{ data }, { data: tdata }, { data: shdata }, { data: adjdata }] = await Promise.all([
      sb.from('attendance').select('*').gte('work_date', start).lte('work_date', endStr).order('work_date'),
      sb.from('temp_pt_shifts').select('*').gte('work_date', start).lte('work_date', endStr).order('work_date'),
      sb.from('shifts').select('staff_id,work_date,start_time,end_time').gte('work_date', start).lte('work_date', endStr),
      sb.from('attendance_adjustments').select('staff_id,work_date,minutes,note').gte('work_date', start).lte('work_date', endStr),
    ]);
    // 審核修正（與薪資頁共用）：員工+日期 → { m: 審核後工時(分), note }
    const adjMap = {}; (adjdata || []).forEach(x => { adjMap[x.staff_id + '|' + x.work_date] = { m: Number(x.minutes), note: x.note || '' }; });
    const recs = data || [];
    const temps = (tdata || []).filter(t => t.clock_in); // 有打卡的臨時PT
    // 班表依 員工+日期（取當天最早上班/最晚下班）
    const schMap = {};
    (shdata || []).forEach(s => {
      const key = s.staff_id + '|' + s.work_date;
      const ss = _hhmmMin(s.start_time), se = _hhmmMin(s.end_time);
      const cur = schMap[key] || { ss: null, se: null };
      if (ss != null) cur.ss = cur.ss == null ? ss : Math.min(cur.ss, ss);
      if (se != null) cur.se = cur.se == null ? se : Math.max(cur.se, se);
      schMap[key] = cur;
    });
    const nameOf = id => (staffList.find(s => s.id === id) || {}).name || '—';
    const WEEK = ['日', '一', '二', '三', '四', '五', '六'];
    const wminStaff = a => { const sc = schMap[a.staff_id + '|' + a.work_date] || {}; return workedMinutes(a.clock_in, a.clock_out, sc.ss, sc.se); };
    const wminTemp = t => workedMinutes(t.clock_in, t.clock_out, _hhmmMin(t.start_time), _hhmmMin(t.end_time));
    // 實際工時＝有審核修正用修正值，否則打卡計算
    const finStaff = a => { const ov = adjMap[a.staff_id + '|' + a.work_date]; return ov ? ov.m : wminStaff(a); };
    const finTemp = t => (t.adj_minutes != null && t.adj_minutes !== '') ? Number(t.adj_minutes) || 0 : wminTemp(t);
    const fmtH = m => m ? `${Math.floor(m / 60)}h${m % 60}m` : '—';
    const hhmm = t => t ? new Date(t).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' }) : '—';

    F('am-sum').textContent = `${recs.length + temps.length} 筆打卡`;

    // 每人彙總（員工 + 臨時PT）
    const byEmp = {};
    recs.forEach(a => { const k = a.staff_id; if (!byEmp[k]) byEmp[k] = { name: nameOf(k), days: 0, mins: 0, temp: false }; if (a.clock_in) byEmp[k].days++; byEmp[k].mins += finStaff(a); });
    temps.forEach(t => { const k = 't:' + t.name; if (!byEmp[k]) byEmp[k] = { name: t.name, days: 0, mins: 0, temp: true }; byEmp[k].days++; byEmp[k].mins += finTemp(t); });
    const ids = Object.keys(byEmp).sort((a, b) => (byEmp[a].temp - byEmp[b].temp) || byEmp[a].name.localeCompare(byEmp[b].name));
    F('attSummary').querySelector('tbody').innerHTML = ids.length
      ? ids.map(id => `<tr><td>${escapeHtml(byEmp[id].name)}${byEmp[id].temp ? ' <span class="faint" style="font-size:11px">臨時PT</span>' : ''}</td><td class="num">${byEmp[id].days}</td><td class="num">${fmtH(byEmp[id].mins)}</td></tr>`).join('')
      : '<tr><td colspan="3" class="muted faint">本月無出勤紀錄</td></tr>';

    // 明細（員工 + 臨時PT，依日期）
    const detail = [
      ...recs.map(a => { const ov = adjMap[a.staff_id + '|' + a.work_date]; return { date: a.work_date, sid: a.staff_id, name: nameOf(a.staff_id), ci: a.clock_in, co: a.clock_out, temp: false, mins: wminStaff(a), fin: finStaff(a), adjNote: ov ? ov.note : '', hasAdj: !!ov, note: a.note || '' }; }),
      ...temps.map(t => ({ date: t.work_date, name: t.name, ci: t.clock_in, co: t.clock_out, temp: true, mins: wminTemp(t), fin: finTemp(t), adjNote: t.adj_note || '', hasAdj: t.adj_minutes != null && t.adj_minutes !== '', note: t.note || '' })),
    ].sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
    F('attDetail').querySelector('tbody').innerHTML = detail.length
      ? detail.map(a => `<tr>
          <td style="white-space:nowrap">${a.date.replace(/-/g,'/').slice(5)} (${WEEK[new Date(a.date).getDay()]})</td>
          <td>${escapeHtml(a.name)}${a.temp ? ' <span class="faint" style="font-size:11px">臨時PT</span>' : ''}</td>
          <td>${hhmm(a.ci)}</td>
          <td>${hhmm(a.co)}</td>
          <td class="num">${fmtH(a.mins)}</td>
          <td style="max-width:160px;white-space:pre-wrap;font-size:12px">${escapeHtml(a.note)}</td>
          <td style="white-space:nowrap">${a.temp
            ? (a.hasAdj ? `<span class="faint" style="font-size:12px">${fmtDelta(a.fin - a.mins)}${a.adjNote ? '・' + escapeHtml(a.adjNote) : ''}（薪資頁調整）</span>` : '<span class="faint" style="font-size:12px">薪資頁調整</span>')
            : `<input class="input" type="number" step="0.25" style="width:70px;display:inline-block;padding:5px 6px" data-amadj="${a.sid}|${a.date}" data-auto="${a.mins}" placeholder="±0" value="${a.hasAdj && a.fin !== a.mins ? Math.round((a.fin - a.mins) / 60 * 100) / 100 : ''}">
               <input class="input" style="width:120px;display:inline-block;padding:5px 6px;margin-left:4px" data-amnote="${a.sid}|${a.date}" placeholder="原因" value="${escapeHtml(a.adjNote)}">`}</td>
          <td class="num" style="${a.hasAdj ? 'font-weight:600;color:var(--accent-deep)' : ''}">${fmtH(a.fin)}</td>
        </tr>`).join('')
      : '<tr><td colspan="8" class="muted faint">本月無出勤紀錄</td></tr>';
    F('attDetail').querySelectorAll('input[data-amadj], input[data-amnote]').forEach(inp =>
      inp.addEventListener('change', () => saveAttendDelta(inp.dataset.amadj || inp.dataset.amnote)));
  }
  const fmtDelta = m => (m > 0 ? '+' : m < 0 ? '−' : '±') + Math.round(Math.abs(m) / 60 * 100) / 100 + 'h';

  // 出勤明細「加減工時」：審核後工時＝打卡工時＋加減，存進 attendance_adjustments（薪資頁的審核修正共用同一筆）
  async function saveAttendDelta(key) {
    const [staffId, date] = key.split('|');
    const hInp = document.querySelector(`#attDetail input[data-amadj="${key}"]`);
    const nInp = document.querySelector(`#attDetail input[data-amnote="${key}"]`);
    const hv = hInp.value.trim(), note = nInp.value.trim();
    const auto = Number(hInp.dataset.auto) || 0;
    if (hv === '' || Number(hv) === 0) {
      if (hv === '' && note) return;  // 先打原因、還沒填時數 → 等填完時數再存
      await sb.from('attendance_adjustments').delete().eq('staff_id', staffId).eq('work_date', date);
      toast('已移除調整（回打卡計算）');
    } else {
      const minutes = Math.max(0, auto + Math.round(Number(hv) * 60));
      const { error } = await sb.from('attendance_adjustments')
        .upsert({ staff_id: staffId, work_date: date, minutes, note: note || null }, { onConflict: 'staff_id,work_date' });
      if (error) { toast('儲存失敗：' + error.message, 'error'); return; }
      toast('已存工時調整');
    }
    loadAttendanceSummary();
  }

  /* ============================================================
   * 5c) 班表（老闆排班；員工在 me.html 看自己的）
   * ========================================================== */
  let smYear, smMonth, shiftList = [], tempShiftList = [], editShiftId = null, editTempId = null;
  let closedList = [], ownerEvents = [], editClosedId = null, editEventId = null, shType = 'shift', shIcon = 'lock';
  function initShiftNav() {
    const d = new Date();
    smYear = d.getFullYear(); smMonth = d.getMonth() + 1;
    F('sm-prev').addEventListener('click', () => { smMonth--; if (smMonth < 1) { smMonth = 12; smYear--; } loadShifts(); });
    F('sm-next').addEventListener('click', () => { smMonth++; if (smMonth > 12) { smMonth = 1; smYear++; } loadShifts(); });
    F('addShift').addEventListener('click', () => openShiftModal(null));
    F('sh_cancel').addEventListener('click', () => F('shiftModal').classList.remove('show'));
    F('sh_save').addEventListener('click', saveShift);
    F('sh_delete').addEventListener('click', deleteShift);
    F('sh_staff').addEventListener('change', toggleTempField);
    F('sh_type_row').querySelectorAll('[data-shtype]').forEach(b => b.addEventListener('click', () => setShType(b.dataset.shtype)));
    F('sh_icon_row').innerHTML = eventIcons.map(k => `<button type="button" class="ico-pick" data-ico="${k}" title="${k}">${icons[k]}</button>`).join('');
    F('sh_icon_row').querySelectorAll('[data-ico]').forEach(b => b.addEventListener('click', () => setShIcon(b.dataset.ico)));
    F('ptLink').addEventListener('click', () => {
      const url = location.origin + '/staff/pt.html';
      const qr = 'https://api.qrserver.com/v1/create-qr-code/?size=320x320&data=' + encodeURIComponent(url);
      const w = window.open('', '_blank');
      if (w) w.document.write(`<title>臨時打卡QR</title><div style="text-align:center;font-family:sans-serif;padding:30px"><h2>臨時PT 打卡</h2><img src="${qr}" style="width:320px;height:320px"><p style="word-break:break-all">${url}</p><p style="color:#888">印出來貼在店裡，臨時PT 掃碼點自己名字打卡</p></div>`);
      else { prompt('臨時打卡連結（複製給臨時PT）：', url); }
    });
  }
  async function loadShifts() {
    F('sm-label').textContent = `${smYear}年${smMonth}月`;
    const start = `${smYear}-${String(smMonth).padStart(2, '0')}-01`;
    const endD = new Date(smYear, smMonth, 0);
    const endStr = `${endD.getFullYear()}-${String(endD.getMonth() + 1).padStart(2, '0')}-${String(endD.getDate()).padStart(2, '0')}`;
    const [{ data }, { data: tdata }, { data: cdata }, { data: edata }] = await Promise.all([
      sb.from('shifts').select('*').gte('work_date', start).lte('work_date', endStr).order('work_date').order('start_time'),
      sb.from('temp_pt_shifts').select('*').gte('work_date', start).lte('work_date', endStr).order('work_date').order('start_time'),
      sb.from('closed_dates').select('*').gte('date', start).lte('date', endStr),
      sb.from('owner_events').select('*').gte('date', start).lte('date', endStr).order('created_at'),
    ]);
    shiftList = data || [];
    tempShiftList = tdata || [];
    closedList = cdata || [];
    ownerEvents = edata || [];   // 員工帳號被 RLS 擋掉，只會拿到空陣列
    renderShifts();
  }
  function renderShifts() {
    const nameOf = id => (staffList.find(s => s.id === id) || {}).name || '—';
    const WEEK = ['一', '二', '三', '四', '五', '六', '日'];
    F('sm-sum').textContent = `・${shiftList.length} 個班`;
    const first = new Date(smYear, smMonth - 1, 1);
    const days = new Date(smYear, smMonth, 0).getDate();
    const now = new Date();
    const todayS = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    let html = WEEK.map(w => `<div class="cal-dow">${w}</div>`).join('');
    for (let i = 0; i < (first.getDay() + 6) % 7; i++) html += '<div class="cal-cell pad"></div>';
    for (let d = 1; d <= days; d++) {
      const ds = `${smYear}-${String(smMonth).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const chips = shiftList.filter(s => s.work_date === ds).map(s => {
        const t = `${s.start_time || ''}${s.end_time ? '~' + s.end_time : ''}`;
        const dbl = s.is_double_pay;
        const dblStyle = dbl ? ' style="background:#fff4dc;border-color:#e0b567"' : '';
        return `<div class="cal-chip click"${dblStyle} data-shift="${s.id}" title="${escapeHtml(nameOf(s.staff_id))} ${t}${dbl ? ' ・雙倍薪資' : ''}">${escapeHtml(nameOf(s.staff_id))}${s.start_time ? ' ' + s.start_time : ''}${dbl ? ' <b style="color:#b8860b">×2</b>' : ''}</div>`;
      }).join('');
      const tchips = tempShiftList.filter(s => s.work_date === ds).map(s => {
        const punched = s.clock_in ? (s.clock_out ? '✓' : '●') : '';
        return `<div class="cal-chip click" data-tempshift="${s.id}" style="background:#fbe7c9;border-color:#e3c987" title="臨時PT ${escapeHtml(s.name)} ${punched}">PT・${escapeHtml(s.name)}${s.start_time ? ' ' + s.start_time : ''} ${punched}</div>`;
      }).join('');
      const closed = closedList.find(c => c.date === ds);
      const closedChip = closed ? `<div class="cal-chip click closed" data-closed="${closed.id}" title="店休${closed.note ? '：' + escapeHtml(closed.note) : ''}">${icons.moon} 店休${closed.note ? '・' + escapeHtml(closed.note) : ''}</div>` : '';
      const evChips = ownerEvents.filter(ev => ev.date === ds).map(ev =>
        `<div class="cal-chip click private" data-event="${ev.id}" title="私人行程：${escapeHtml(ev.title)}">${icons[ev.icon] || icons.lock} ${escapeHtml(ev.title)}</div>`).join('');
      html += `<div class="cal-cell clickable${ds === todayS ? ' today' : ''}${closed ? ' closed-day' : ''}" data-add="${ds}"><div class="cal-dnum">${d}</div>${closedChip}${chips}${tchips}${evChips}</div>`;
    }
    F('shiftCal').innerHTML = html;
    F('shiftCal').querySelectorAll('[data-shift]').forEach(el => el.addEventListener('click', e => { e.stopPropagation(); openShiftModal(el.dataset.shift); }));
    F('shiftCal').querySelectorAll('[data-tempshift]').forEach(el => el.addEventListener('click', e => { e.stopPropagation(); openTempShift(el.dataset.tempshift); }));
    F('shiftCal').querySelectorAll('[data-closed]').forEach(el => el.addEventListener('click', e => { e.stopPropagation(); openClosed(el.dataset.closed); }));
    F('shiftCal').querySelectorAll('[data-event]').forEach(el => el.addEventListener('click', e => { e.stopPropagation(); openEvent(el.dataset.event); }));
    F('shiftCal').querySelectorAll('[data-add]').forEach(el => el.addEventListener('click', () => openShiftModal(null, el.dataset.add)));
  }
  function toggleTempField() {
    if (shType !== 'shift') return;
    const isTemp = F('sh_staff').value === '__temp__';
    F('sh_temp_field').style.display = isTemp ? '' : 'none';
    F('sh_double_field').style.display = isTemp ? 'none' : '';  // 臨時PT 用自己的時薪算薪，不顯示雙倍選項
    if (isTemp && !editTempId && !F('sh_temp_rate').value) F('sh_temp_rate').value = lastTempRate();
  }
  // 最近一次填過的臨時PT 時薪（排新班時預填）
  function lastTempRate() {
    const r = tempShiftList.filter(s => Number(s.hourly_rate) > 0).sort((a, b) => (b.work_date || '').localeCompare(a.work_date || ''));
    return r.length ? Number(r[0].hourly_rate) : '';
  }
  function setShIcon(k) {
    shIcon = k;
    F('sh_icon_row').querySelectorAll('[data-ico]').forEach(b => b.classList.toggle('on', b.dataset.ico === k));
  }
  // 切換 modal 類型：排班 / 店休 / 私人行程
  function setShType(t) {
    shType = t;
    F('sh_type_row').querySelectorAll('[data-shtype]').forEach(b => {
      b.classList.toggle('btn-primary', b.dataset.shtype === t);
      b.classList.toggle('btn-ghost', b.dataset.shtype !== t);
    });
    const isShift = t === 'shift';
    F('sh_staff_field').style.display = isShift ? '' : 'none';
    F('sh_start_field').style.display = isShift ? '' : 'none';
    F('sh_end_field').style.display = isShift ? '' : 'none';
    F('sh_event_field').style.display = t === 'event' ? '' : 'none';
    F('sh_icon_field').style.display = t === 'event' ? '' : 'none';
    F('sh_note_field').style.display = t === 'event' ? 'none' : '';
    F('sh_note').placeholder = t === 'closed' ? '例：員工旅遊（會顯示在官網公休資訊）' : '例：外場 / 內場 / 早班';
    if (isShift) toggleTempField();
    else { F('sh_temp_field').style.display = 'none'; F('sh_double_field').style.display = 'none'; }
    F('shiftModalTitle').textContent = t === 'closed' ? (editClosedId ? '編輯店休' : '標記店休')
      : t === 'event' ? (editEventId ? '編輯私人行程' : '私人行程（只有你看得到）')
      : (editShiftId ? '編輯班次' : '排班');
  }
  function staffShiftOptions() {
    return staffList.filter(x => x.is_active !== false)
      .map(x => `<option value="${x.id}">${escapeHtml(x.name)}${x.employ_type === 'PT' ? '（PT）' : ''}</option>`).join('')
      + '<option value="__temp__">＋ 臨時PT（手填名字）</option>';
  }
  function openShiftModal(id, presetDate) {
    editShiftId = id; editTempId = null; editClosedId = null; editEventId = null;
    const s = id ? shiftList.find(x => x.id === id) : null;
    F('sh_type_row').style.display = s ? 'none' : '';  // 編輯既有班次時不給切類型
    F('sh_staff').innerHTML = staffShiftOptions();
    F('sh_staff').value = s ? s.staff_id : (staffList[0] ? staffList[0].id : '__temp__');
    F('sh_temp_name').value = '';
    F('sh_temp_rate').value = '';
    F('sh_event_title').value = '';
    F('sh_date').value = s ? s.work_date : (presetDate || `${smYear}-${String(smMonth).padStart(2, '0')}-01`);
    F('sh_start').value = s ? (s.start_time || '') : '';
    F('sh_end').value = s ? (s.end_time || '') : '';
    F('sh_double').checked = s ? !!s.is_double_pay : false;
    F('sh_note').value = s ? (s.note || '') : '';
    F('sh_err').textContent = '';
    F('sh_delete').style.visibility = s ? 'visible' : 'hidden';
    setShIcon('lock');
    setShType('shift');
    F('shiftModal').classList.add('show');
  }
  function openClosed(id) {
    const c = closedList.find(x => x.id === id); if (!c) return;
    editShiftId = null; editTempId = null; editEventId = null; editClosedId = id;
    F('sh_type_row').style.display = 'none';
    F('sh_date').value = c.date;
    F('sh_note').value = c.note || '';
    F('sh_event_title').value = '';
    F('sh_err').textContent = '';
    F('sh_delete').style.visibility = 'visible';
    setShType('closed');
    F('shiftModal').classList.add('show');
  }
  function openEvent(id) {
    const ev = ownerEvents.find(x => x.id === id); if (!ev) return;
    editShiftId = null; editTempId = null; editClosedId = null; editEventId = id;
    F('sh_type_row').style.display = 'none';
    F('sh_date').value = ev.date;
    F('sh_event_title').value = ev.title || '';
    F('sh_note').value = '';
    F('sh_err').textContent = '';
    F('sh_delete').style.visibility = 'visible';
    setShIcon(icons[ev.icon] ? ev.icon : 'lock');
    setShType('event');
    F('shiftModal').classList.add('show');
  }
  function openTempShift(id) {
    const s = tempShiftList.find(x => x.id === id); if (!s) return;
    editShiftId = null; editTempId = id; editClosedId = null; editEventId = null;
    F('sh_type_row').style.display = 'none';
    const punch = s.clock_in ? `　已打卡：上班 ${fmtClock(s.clock_in)}${s.clock_out ? '・下班 ' + fmtClock(s.clock_out) : '（未下班）'}` : '　尚未打卡';
    F('sh_staff').innerHTML = staffShiftOptions();
    F('sh_staff').value = '__temp__';
    F('sh_temp_name').value = s.name || '';
    F('sh_temp_rate').value = Number(s.hourly_rate) > 0 ? s.hourly_rate : lastTempRate();
    F('sh_date').value = s.work_date;
    F('sh_start').value = s.start_time || '';
    F('sh_end').value = s.end_time || '';
    F('sh_note').value = s.note || '';
    F('sh_err').textContent = '';
    F('sh_delete').style.visibility = 'visible';
    setShType('shift');
    F('shiftModalTitle').textContent = '編輯臨時PT 班' + punch;
    F('shiftModal').classList.add('show');
  }
  function fmtClock(ts) { try { const d = new Date(ts); return `${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`; } catch { return ''; } }
  async function saveShift() {
    F('sh_err').textContent = '';
    const sel = F('sh_staff').value, date = F('sh_date').value;
    if (!date) { F('sh_err').textContent = '請選日期'; return; }
    const btn = F('sh_save'); btn.disabled = true; btn.textContent = '儲存中…';
    let error;
    if (shType === 'closed') {
      const payload = { date, note: F('sh_note').value.trim() || null };
      if (editClosedId) ({ error } = await sb.from('closed_dates').update(payload).eq('id', editClosedId));
      else ({ error } = await sb.from('closed_dates').insert(payload));
      btn.disabled = false; btn.textContent = '儲存';
      if (error) { F('sh_err').textContent = error.code === '23505' ? '這天已經是店休了' : '儲存失敗：' + error.message; return; }
      F('shiftModal').classList.remove('show'); toast('✅ 已標記店休'); loadShifts(); return;
    }
    if (shType === 'event') {
      const title = F('sh_event_title').value.trim();
      if (!title) { F('sh_err').textContent = '請填行程內容'; btn.disabled = false; btn.textContent = '儲存'; return; }
      const payload = { date, title, icon: shIcon };
      if (editEventId) ({ error } = await sb.from('owner_events').update(payload).eq('id', editEventId));
      else ({ error } = await sb.from('owner_events').insert(payload));
      btn.disabled = false; btn.textContent = '儲存';
      if (error) { F('sh_err').textContent = '儲存失敗：' + error.message; return; }
      F('shiftModal').classList.remove('show'); toast('✅ 已存私人行程'); loadShifts(); return;
    }
    if (sel === '__temp__' || editTempId) {
      const name = F('sh_temp_name').value.trim();
      if (!name) { F('sh_err').textContent = '請填臨時PT 名字'; btn.disabled = false; btn.textContent = '儲存'; return; }
      const payload = { name, work_date: date, start_time: F('sh_start').value || null, end_time: F('sh_end').value || null, note: F('sh_note').value.trim() || null, hourly_rate: Number(F('sh_temp_rate').value) || 0 };
      if (editTempId) ({ error } = await sb.from('temp_pt_shifts').update(payload).eq('id', editTempId));
      else ({ error } = await sb.from('temp_pt_shifts').insert(payload));
    } else {
      const payload = { staff_id: sel, work_date: date, start_time: F('sh_start').value || null, end_time: F('sh_end').value || null, is_double_pay: F('sh_double').checked, note: F('sh_note').value.trim() || null };
      if (editShiftId) ({ error } = await sb.from('shifts').update(payload).eq('id', editShiftId));
      else ({ error } = await sb.from('shifts').insert(payload));
    }
    btn.disabled = false; btn.textContent = '儲存';
    if (error) { F('sh_err').textContent = '儲存失敗：' + error.message; return; }
    F('shiftModal').classList.remove('show'); toast('✅ 已排班'); loadShifts();
  }
  async function deleteShift() {
    if (editClosedId) {
      if (!confirm('取消這天的店休？')) return;
      const { error } = await sb.from('closed_dates').delete().eq('id', editClosedId);
      if (error) { toast('刪除失敗：' + error.message, 'error'); return; }
      F('shiftModal').classList.remove('show'); toast('已取消店休'); loadShifts(); return;
    }
    if (editEventId) {
      if (!confirm('刪除這個私人行程？')) return;
      const { error } = await sb.from('owner_events').delete().eq('id', editEventId);
      if (error) { toast('刪除失敗：' + error.message, 'error'); return; }
      F('shiftModal').classList.remove('show'); toast('已刪除'); loadShifts(); return;
    }
    if (editTempId) {
      if (!confirm('確定刪除這個臨時PT 班？')) return;
      const { error } = await sb.from('temp_pt_shifts').delete().eq('id', editTempId);
      if (error) { toast('刪除失敗：' + error.message, 'error'); return; }
      await sb.from('ledger_entries').delete().eq('source', 'temp_pt').eq('source_id', editTempId);  // 連動刪掉已記的發放
      F('shiftModal').classList.remove('show'); toast('已刪除'); loadShifts(); return;
    }
    if (!editShiftId || !confirm('確定刪除這個班次？')) return;
    const { error } = await sb.from('shifts').delete().eq('id', editShiftId);
    if (error) { toast('刪除失敗：' + error.message, 'error'); return; }
    F('shiftModal').classList.remove('show'); toast('已刪除'); loadShifts();
  }

  /* ============================================================
   * 6) 維運紀錄
   * ========================================================== */
  let maintList = [], editMaintId = null, maintTagFilter = null, maintQuery = '';
  const parseTags = s => [...new Set((s || '').split(/[,，、]/).map(t => t.trim()).filter(Boolean))];

  async function loadMaintenance() {
    const [{ data, error }, { data: mapd }] = await Promise.all([
      sb.from('maintenance_records').select('*').order('repair_date', { ascending: false }).order('created_at', { ascending: false }),
      sb.from('pnl_cost_map').select('*'),
    ]);
    if (error) { F('maintTable').querySelector('tbody').innerHTML = `<tr><td colspan="6" class="muted faint">讀取失敗：${escapeHtml(error.message)}</td></tr>`; return; }
    maintList = data || [];
    costMap = {}; (mapd || []).forEach(r => costMap[r.category] = r.pnl_line);
    // 損益歸類下拉
    const cur = costMap['維運紀錄'] || 'equip_repair';
    F('maint_pnl').innerHTML = PNL_MAP_OPTIONS_LEDGER.map(o => `<option value="${o.v}" ${o.v === cur ? 'selected' : ''}>${o.label}</option>`).join('');
    fillYearSelect(F('maint_year'), maintList.map(m => m.repair_date), F('maint_year').value);
    renderMaintenance();
  }
  F('maint_pnl') && F('maint_pnl').addEventListener('change', () => saveCostMap('維運紀錄', F('maint_pnl').value));

  F('maint_year').addEventListener('change', renderMaintenance);

  function renderMaintenance() {
    // 標籤篩選列
    const allTags = [...new Set(maintList.flatMap(m => m.tags || []))].sort();
    F('maint_tagbar').innerHTML = allTags.length
      ? `<span class="mtag ${!maintTagFilter ? 'on' : ''}" data-tag="">全部</span>` +
        allTags.map(t => `<span class="mtag ${maintTagFilter === t ? 'on' : ''}" data-tag="${escapeHtml(t)}">${escapeHtml(t)}</span>`).join('')
      : '';
    F('maint_tagbar').querySelectorAll('[data-tag]').forEach(el => el.addEventListener('click', () => {
      maintTagFilter = el.dataset.tag || null; renderMaintenance();
    }));

    const q = maintQuery.trim().toLowerCase();
    const yr = F('maint_year').value;
    let rows = maintList;                                  // 已依日期新→舊排序
    if (yr && yr !== 'all') rows = rows.filter(m => (m.repair_date || '').slice(0, 4) === yr);
    if (maintTagFilter) rows = rows.filter(m => (m.tags || []).includes(maintTagFilter));
    if (q) rows = rows.filter(m => `${m.equipment || ''} ${m.content || ''} ${(m.tags || []).join(' ')} ${m.vendor || ''}`.toLowerCase().includes(q));

    const total = rows.reduce((s, m) => s + Number(m.cost || 0), 0);
    F('maint_sum').textContent = `・${rows.length} 筆・累計 ${formatCurrency(total)}`;

    const tb = F('maintTable').querySelector('tbody');
    tb.innerHTML = rows.length ? rows.map(m => `
      <tr data-id="${m.id}" style="cursor:pointer">
        <td style="white-space:nowrap">${(m.repair_date || '').replace(/-/g,'/')}</td>
        <td>${escapeHtml(m.equipment || '')}</td>
        <td><div style="max-width:360px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(m.content || '')}</div></td>
        <td class="num" style="white-space:nowrap">${formatCurrency(m.cost)}</td>
        <td style="white-space:nowrap">${m.status === 'done' ? '<span class="badge badge-ok">已完成</span>' : `<button class="btn btn-ghost btn-sm" data-done="${m.id}">✓ 完成</button>`}</td>
        <td class="num faint">編輯 ›</td>
      </tr>`).join('') : '<tr><td colspan="6" class="muted faint">沒有符合的維運紀錄</td></tr>';
    tb.querySelectorAll('tr[data-id]').forEach(tr => tr.addEventListener('click', () => openMaintModal(tr.dataset.id)));
    tb.querySelectorAll('[data-done]').forEach(b => b.addEventListener('click', async (e) => {
      e.stopPropagation();
      b.disabled = true;
      const { error } = await sb.from('maintenance_records').update({ status: 'done' }).eq('id', b.dataset.done);
      if (error) { b.disabled = false; toast('操作失敗：' + error.message, 'error'); return; }
      toast('✅ 已標記完成'); loadMaintenance();
    }));
  }

  F('maint_search').addEventListener('input', () => { maintQuery = F('maint_search').value; renderMaintenance(); });

  F('addMaint').addEventListener('click', () => openMaintModal(null));
  F('m_cancel').addEventListener('click', () => F('maintModal').classList.remove('show'));

  function showMaintMode(mode) {
    F('maintRead').classList.toggle('hidden', mode !== 'read');
    F('maintEdit').classList.toggle('hidden', mode !== 'edit');
    F('maintModalTitle').textContent = mode === 'read' ? '維運紀錄' : (editMaintId ? '編輯維運紀錄' : '新增維運紀錄');
  }

  function openMaintModal(id) {
    editMaintId = id;
    const m = id ? maintList.find(x => x.id === id) : null;
    if (m) { renderMaintRead(m); showMaintMode('read'); }
    else { fillMaintEdit(null); showMaintMode('edit'); }
    F('maintModal').classList.add('show');
  }

  // 閱讀檢視（點進去先看，不直接可編輯；照片直接顯示）
  async function renderMaintRead(m) {
    F('rv_date').textContent = (m.repair_date || '').replace(/-/g, '/');
    F('rv_equipment').textContent = m.equipment || '—';
    F('rv_status').innerHTML = m.status === 'done' ? '<span class="badge badge-ok">已完成</span>' : '<span class="badge badge-wait">叫修中</span>';
    F('rv_cost').textContent = formatCurrency(m.cost);
    F('rv_vendor').textContent = m.vendor || '—';
    F('rv_tags').innerHTML = (m.tags && m.tags.length) ? m.tags.map(t => `<span class="mtag sm">${escapeHtml(t)}</span>`).join('') : '';
    F('rv_content').textContent = m.content || '（無）';
    F('rv_note_wrap').style.display = m.note ? '' : 'none';
    F('rv_note').textContent = m.note || '';
    const pbox = F('rv_photo'); pbox.innerHTML = '';
    if (m.photo_path) {
      pbox.innerHTML = '<div class="label">照片</div><p class="faint">載入中…</p>';
      const { data, error } = await sb.storage.from('maintenance-photos').createSignedUrl(m.photo_path, 3600);
      pbox.innerHTML = error ? '' : `<div class="label">照片</div><img src="${data.signedUrl}" style="max-width:100%;border-radius:10px;border:1px solid var(--line)">`;
    }
  }

  function fillMaintEdit(m) {
    F('m_date').value = m ? m.repair_date : todayStr();
    F('m_equipment').value = m ? (m.equipment || '') : '';
    F('m_cost').value = m ? m.cost : '';
    F('m_vendor').value = m ? (m.vendor || '') : '';
    F('m_status').value = m ? m.status : 'open';
    F('m_content').value = m ? (m.content || '') : '';
    F('m_tags').value = m && m.tags ? m.tags.join(', ') : '';
    F('mtagList').innerHTML = [...new Set(maintList.flatMap(x => x.tags || []))].map(t => `<option value="${escapeHtml(t)}">`).join('');
    F('m_note').value = m ? (m.note || '') : '';
    F('m_photo').value = '';
    F('m_err').textContent = '';
    F('m_delete').style.visibility = m ? 'visible' : 'hidden';
    F('m_photoExisting').innerHTML = '';
    if (m && m.photo_path) {
      const a = document.createElement('button');
      a.type = 'button'; a.className = 'btn btn-ghost btn-sm'; a.textContent = '看現有照片';
      a.onclick = async () => { const { data, error } = await sb.storage.from('maintenance-photos').createSignedUrl(m.photo_path, 3600); if (!error) window.open(data.signedUrl, '_blank'); };
      F('m_photoExisting').appendChild(a);
    }
  }

  async function deleteMaint() {
    if (!editMaintId || !confirm('確定刪除這筆維運紀錄？')) return;
    const m = maintList.find(x => x.id === editMaintId);
    if (m && m.photo_path) await sb.storage.from('maintenance-photos').remove([m.photo_path]);
    const { error } = await sb.from('maintenance_records').delete().eq('id', editMaintId);
    if (error) { toast('刪除失敗：' + error.message, 'error'); return; }
    F('maintModal').classList.remove('show'); toast('已刪除'); loadMaintenance();
  }

  F('rv_edit').addEventListener('click', () => { fillMaintEdit(maintList.find(x => x.id === editMaintId)); showMaintMode('edit'); });
  F('rv_close').addEventListener('click', () => F('maintModal').classList.remove('show'));
  F('rv_delete').addEventListener('click', deleteMaint);

  F('m_save').addEventListener('click', async () => {
    F('m_err').textContent = '';
    const date = F('m_date').value;
    if (!date) { F('m_err').textContent = '請填時間'; return; }
    const btn = F('m_save'); btn.disabled = true; btn.textContent = '儲存中…';
    const payload = {
      repair_date: date, equipment: F('m_equipment').value.trim() || null,
      content: F('m_content').value.trim() || null, cost: Number(F('m_cost').value) || 0,
      vendor: F('m_vendor').value.trim() || null, status: F('m_status').value,
      tags: parseTags(F('m_tags').value), note: F('m_note').value.trim() || null,
    };
    let rec, error;
    if (editMaintId) ({ data: rec, error } = await sb.from('maintenance_records').update(payload).eq('id', editMaintId).select().single());
    else ({ data: rec, error } = await sb.from('maintenance_records').insert(payload).select().single());
    if (error) { btn.disabled = false; btn.textContent = '儲存'; F('m_err').textContent = '儲存失敗：' + error.message; return; }
    const file = F('m_photo').files[0];
    if (file && rec) {
      const ext = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
      const path = `${rec.id}/${crypto.randomUUID()}.${ext}`;
      const { error: upErr } = await sb.storage.from('maintenance-photos').upload(path, file, { upsert: true });
      if (!upErr) await sb.from('maintenance_records').update({ photo_path: path }).eq('id', rec.id);
      else toast('照片上傳失敗：' + upErr.message, 'error');
    }
    btn.disabled = false; btn.textContent = '儲存';
    F('maintModal').classList.remove('show'); toast('✅ 已儲存'); loadMaintenance();
  });

  F('m_delete').addEventListener('click', deleteMaint);

  /* ============================================================
   * 6a) 工作日誌
   * ========================================================== */
  let journalList = [], editJournalId = null, journalTagFilter = null, journalQuery = '';

  async function loadJournal() {
    const { data, error } = await sb.from('work_journal').select('*').order('log_date', { ascending: false }).order('created_at', { ascending: false });
    if (error) { F('journalTable').querySelector('tbody').innerHTML = `<tr><td colspan="7" class="muted faint">讀取失敗：${escapeHtml(error.message)}</td></tr>`; return; }
    journalList = data || [];
    fillYearSelect(F('jr_year'), journalList.map(j => j.log_date), F('jr_year').value);
    renderJournal();
  }

  F('jr_year').addEventListener('change', renderJournal);
  F('jr_search').addEventListener('input', () => { journalQuery = F('jr_search').value; renderJournal(); });

  function renderJournal() {
    const allTags = [...new Set(journalList.flatMap(j => j.tags || []))].sort();
    F('jr_tagbar').innerHTML = allTags.length
      ? `<span class="mtag ${!journalTagFilter ? 'on' : ''}" data-tag="">全部</span>` +
        allTags.map(t => `<span class="mtag ${journalTagFilter === t ? 'on' : ''}" data-tag="${escapeHtml(t)}">${escapeHtml(t)}</span>`).join('')
      : '';
    F('jr_tagbar').querySelectorAll('[data-tag]').forEach(el => el.addEventListener('click', () => {
      journalTagFilter = el.dataset.tag || null; renderJournal();
    }));

    const q = journalQuery.trim().toLowerCase();
    const yr = F('jr_year').value;
    let rows = journalList;                                // 已依日期新→舊排序
    if (yr && yr !== 'all') rows = rows.filter(j => (j.log_date || '').slice(0, 4) === yr);
    if (journalTagFilter) rows = rows.filter(j => (j.tags || []).includes(journalTagFilter));
    if (q) rows = rows.filter(j => `${j.title || ''} ${j.content || ''} ${j.holiday || ''} ${j.peak_time || ''} ${(j.tags || []).join(' ')}`.toLowerCase().includes(q));
    const sales = rows.reduce((s, j) => s + Number(j.pos_sales || 0), 0);
    F('jr_sum').textContent = `・${rows.length} 篇・營業額合計 ${formatCurrency(sales)}`;

    const tb = F('journalTable').querySelector('tbody');
    tb.innerHTML = rows.length ? rows.map(j => `
      <tr data-id="${j.id}" style="cursor:pointer">
        <td style="white-space:nowrap">${(j.log_date || '').replace(/-/g,'/')}</td>
        <td style="white-space:nowrap">${j.holiday ? `<span class="badge badge-add">${escapeHtml(j.holiday)}</span>` : ''}${j.double_pay ? ` <span class="badge badge-ded" title="當天雙倍薪資">雙倍</span>` : ''}</td>
        <td class="num" style="white-space:nowrap">${j.pos_sales != null ? formatCurrency(j.pos_sales) : '<span class="faint">—</span>'}</td>
        <td style="white-space:nowrap">${escapeHtml(j.peak_time || '')}</td>
        <td><div style="max-width:320px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${j.title ? `<b>${escapeHtml(j.title)}</b>　` : ''}<span class="muted">${escapeHtml(j.content || '')}</span></div></td>
        <td style="white-space:nowrap">${(j.tags || []).map(t => `<span class="mtag sm">${escapeHtml(t)}</span>`).join('')}</td>
        <td class="num faint">查看 ›</td>
      </tr>`).join('') : '<tr><td colspan="7" class="muted faint">還沒有日誌，按右上「寫日誌」開始</td></tr>';
    tb.querySelectorAll('tr[data-id]').forEach(tr => tr.addEventListener('click', () => openJournalModal(tr.dataset.id)));
  }

  F('addJournal').addEventListener('click', () => openJournalModal(null));
  F('j_cancel').addEventListener('click', () => F('journalModal').classList.remove('show'));

  function showJournalMode(mode) {
    F('journalRead').classList.toggle('hidden', mode !== 'read');
    F('journalEdit').classList.toggle('hidden', mode !== 'edit');
    F('journalModalTitle').textContent = mode === 'read' ? '工作日誌' : (editJournalId ? '編輯日誌' : '寫日誌');
  }

  function openJournalModal(id) {
    editJournalId = id;
    const j = id ? journalList.find(x => x.id === id) : null;
    if (j) { renderJournalRead(j); showJournalMode('read'); }
    else { fillJournalEdit(null); showJournalMode('edit'); }
    F('journalModal').classList.add('show');
  }

  function renderJournalRead(j) {
    F('jv_date').textContent = (j.log_date || '').replace(/-/g, '/');
    F('jv_title').textContent = j.title || '—';
    F('jv_tags').innerHTML = (j.tags && j.tags.length) ? j.tags.map(t => `<span class="mtag sm">${escapeHtml(t)}</span>`).join('') : '';
    F('jv_sales').textContent = j.pos_sales != null ? formatCurrency(j.pos_sales) : '—';
    F('jv_peak').textContent = j.peak_time || '—';
    F('jv_holiday').textContent = j.holiday || '—';
    F('jv_double').textContent = j.double_pay ? '是' : '否';
    F('jv_content').textContent = j.content || '（無）';
  }

  function fillJournalEdit(j) {
    F('j_date').value = j ? j.log_date : todayStr();
    F('j_title').value = j ? (j.title || '') : '';
    F('j_content').value = j ? (j.content || '') : '';
    F('j_sales').value = j && j.pos_sales != null ? j.pos_sales : '';
    F('j_peak').value = j ? (j.peak_time || '') : '';
    F('j_holiday').value = j ? (j.holiday || '') : '';
    F('j_double').checked = j ? !!j.double_pay : false;
    F('jholidayList').innerHTML = [...new Set(journalList.map(x => x.holiday).filter(Boolean))].map(t => `<option value="${escapeHtml(t)}">`).join('');
    F('j_tags').value = j && j.tags ? j.tags.join(', ') : '';
    F('jtagList').innerHTML = [...new Set(journalList.flatMap(x => x.tags || []))].map(t => `<option value="${escapeHtml(t)}">`).join('');
    F('j_err').textContent = '';
    F('j_delete').style.visibility = j ? 'visible' : 'hidden';
  }

  async function deleteJournal() {
    if (!editJournalId || !confirm('確定刪除這篇日誌？')) return;
    const { error } = await sb.from('work_journal').delete().eq('id', editJournalId);
    if (error) { toast('刪除失敗：' + error.message, 'error'); return; }
    F('journalModal').classList.remove('show'); toast('已刪除'); loadJournal();
  }

  F('jv_edit').addEventListener('click', () => { fillJournalEdit(journalList.find(x => x.id === editJournalId)); showJournalMode('edit'); });
  F('jv_close').addEventListener('click', () => F('journalModal').classList.remove('show'));
  F('jv_delete').addEventListener('click', deleteJournal);
  F('j_delete').addEventListener('click', deleteJournal);

  F('j_save').addEventListener('click', async () => {
    F('j_err').textContent = '';
    const date = F('j_date').value;
    const content = F('j_content').value.trim();
    const title = F('j_title').value.trim();
    if (!date) { F('j_err').textContent = '請填日期'; return; }
        const btn = F('j_save'); btn.disabled = true; btn.textContent = '儲存中…';
    const salesRaw = F('j_sales').value.trim();
    const payload = {
      log_date: date, title: title || null, content: content || null, tags: parseTags(F('j_tags').value),
      pos_sales: salesRaw === '' ? null : Number(salesRaw), peak_time: F('j_peak').value.trim() || null,
      holiday: F('j_holiday').value.trim() || null, double_pay: F('j_double').checked,
    };
    const { error } = editJournalId
      ? await sb.from('work_journal').update(payload).eq('id', editJournalId)
      : await sb.from('work_journal').insert(payload);
    btn.disabled = false; btn.textContent = '儲存';
    if (error) { F('j_err').textContent = '儲存失敗：' + error.message; return; }
    F('journalModal').classList.remove('show'); toast('✅ 已儲存'); loadJournal();
  });

  /* ============================================================
   * 6b) 智慧分析（維運/叫貨年度統計）
   * ========================================================== */
  let izMaint = [], izPur = [];
  async function loadInsights() {
    const [{ data: m }, { data: p }] = await Promise.all([
      sb.from('maintenance_records').select('repair_date,equipment,cost,tags'),
      sb.from('purchases').select('order_date,item_name,category,quantity,total_cost'),
    ]);
    izMaint = m || []; izPur = p || [];
    fillYearSelect(F('iz_year'), [...izMaint.map(x => x.repair_date), ...izPur.map(x => x.order_date)], F('iz_year').value);
    renderInsights();
  }
  F('iz_year').addEventListener('change', renderInsights);
  function aggList(arr, keyFn, amtFn, qtyFn) {
    const m = {};
    arr.forEach(x => { const k = keyFn(x); if (!k) return; if (!m[k]) m[k] = { key: k, count: 0, sum: 0, qty: 0 }; m[k].count++; if (amtFn) m[k].sum += Number(amtFn(x)) || 0; if (qtyFn) m[k].qty += Number(qtyFn(x)) || 0; });
    return Object.values(m);
  }
  function topRows(list, sortKey, fmt, n = 8) {
    const s = [...list].sort((a, b) => b[sortKey] - a[sortKey]).slice(0, n);
    return s.length ? s.map((r, i) => `<div class="kv"><span class="k">${i + 1}. ${escapeHtml(r.key)}</span><span>${fmt(r)}</span></div>`).join('') : '<div class="kv"><span class="muted faint">無資料</span></div>';
  }
  function renderInsights() {
    const yr = F('iz_year').value;
    const m = yr === 'all' ? izMaint : izMaint.filter(x => (x.repair_date || '').slice(0, 4) === yr);
    const p = yr === 'all' ? izPur : izPur.filter(x => (x.order_date || '').slice(0, 4) === yr);
    F('iz_hint').textContent = `維運 ${m.length} 筆・叫貨 ${p.length} 筆`;
    const mByEq = aggList(m, x => x.equipment || '(未填設備)', x => x.cost);
    F('iz_m_count').innerHTML = topRows(mByEq, 'count', r => `${r.count} 次`);
    F('iz_m_cost').innerHTML = topRows(mByEq, 'sum', r => formatCurrency(r.sum));
    const tagAgg = {}; m.forEach(x => (x.tags || []).forEach(t => { tagAgg[t] = (tagAgg[t] || 0) + 1; }));
    F('iz_m_tags').innerHTML = topRows(Object.entries(tagAgg).map(([k, c]) => ({ key: k, count: c })), 'count', r => `${r.count} 次`);
    const pByItem = aggList(p, x => x.item_name, x => x.total_cost, x => x.quantity);
    F('iz_p_count').innerHTML = topRows(pByItem, 'count', r => `${r.count} 次・${r.qty} 件`);
    F('iz_p_cost').innerHTML = topRows(pByItem, 'sum', r => formatCurrency(r.sum));
    const pByCat = aggList(p, x => x.category || '(未分類)', x => x.total_cost);
    F('iz_p_cat').innerHTML = topRows(pByCat, 'sum', r => formatCurrency(r.sum));
  }

  /* ============================================================
   * 7) 帳本（帳戶 + 分錄；薪資/叫貨可選帳戶扣款）
   * ========================================================== */
  let accounts = [], ledgerEntries = [], ledgerCats = [], editAccountId = null, editEntryId = null, revSettings = {};

  // 給薪資/叫貨的帳戶下拉用（若帳本尚未建立則回空）
  async function ensureAccounts() {
    if (accounts.length) return;
    const { data } = await sb.from('accounts').select('*').eq('is_active', true).order('sort_order');
    accounts = data || [];
  }
  function accountOptions(selectedId, emptyLabel) {
    return `<option value="">${emptyLabel || '（不記帳）'}</option>` +
      accounts.map(a => `<option value="${a.id}" ${a.id === selectedId ? 'selected' : ''}>${escapeHtml(a.name)}</option>`).join('');
  }

  async function loadLedger() {
    const [{ data: accs }, { data: ents }, { data: cats }, { data: cfg }, { data: mapd }] = await Promise.all([
      sb.from('accounts').select('*').order('sort_order').order('created_at'),
      sb.from('ledger_entries').select('*').order('entry_date', { ascending: false }).order('created_at', { ascending: false }),
      sb.from('ledger_categories').select('*').order('kind').order('sort_order'),
      sb.from('site_settings').select('linepay_account_id,remit_account_id').eq('id', 1).maybeSingle(),
      sb.from('pnl_cost_map').select('*'),
    ]);
    accounts = accs || []; ledgerEntries = ents || []; ledgerCats = cats || []; revSettings = cfg || {};
    costMap = {}; (mapd || []).forEach(r => costMap[r.category] = r.pnl_line);
    fillYearSelect(F('led_year'), ledgerEntries.map(e => e.entry_date), F('led_year').value);
    F('led_account').innerHTML = '<option value="">全部帳戶</option>' + accounts.map(a => `<option value="${a.id}">${escapeHtml(a.name)}</option>`).join('');
    const catSet = [...new Set(ledgerEntries.map(e => e.category).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    const curCat = F('led_category').value;
    F('led_category').innerHTML = '<option value="">全部分類</option>' + catSet.map(c => `<option value="${escapeHtml(c)}"${c === curCat ? ' selected' : ''}>${escapeHtml(c)}</option>`).join('');
    renderAccounts();
    renderRevenueSettings();
    renderCatManager();
    renderLedger();
  }

  function renderCatManager() {
    ['expense', 'income'].forEach(kind => {
      const box = F(kind === 'expense' ? 'catMgrExpense' : 'catMgrIncome');
      if (!box) return;
      const cats = ledgerCats.filter(c => c.kind === kind);
      box.innerHTML = cats.map(c => {
        let mapHtml = '';
        if (kind === 'expense') {
          if (c.name === '進貨' || c.name === '薪資') {
            mapHtml = `<span class="faint" style="font-size:11px; min-width:150px; text-align:right">自動（${c.name === '進貨' ? '叫貨' : '薪資'}）</span>`;
          } else {
            const cur = costMap[c.name] || 'none';
            const opts = PNL_MAP_OPTIONS_LEDGER.map(o => `<option value="${o.v}" ${o.v === cur ? 'selected' : ''}>${o.label}</option>`).join('');
            mapHtml = `<select class="input cat-map" data-cat="${escapeHtml(c.name)}" title="這個分類算進損益的哪個費用" style="width:auto; min-width:150px">${opts}</select>`;
          }
        }
        return `<div class="item-row" data-id="${c.id}">
          <input class="input cat-name" value="${escapeHtml(c.name)}" data-orig="${escapeHtml(c.name)}" style="flex:1">
          ${mapHtml}
          <button class="btn btn-ghost btn-sm cat-del" title="刪除">🗑</button>
        </div>`;
      }).join('') || '<div class="muted faint" style="font-size:12px">尚無分類</div>';
      box.querySelectorAll('.cat-name').forEach(inp => inp.addEventListener('change', () => saveCatName(inp.closest('[data-id]').dataset.id, inp)));
      box.querySelectorAll('.cat-del').forEach(btn => btn.addEventListener('click', () => deleteCat(btn.closest('[data-id]').dataset.id)));
      box.querySelectorAll('.cat-map').forEach(sel => sel.addEventListener('change', () => saveCostMap(sel.dataset.cat, sel.value)));
    });
  }
  async function saveCatName(id, inp) {
    const name = inp.value.trim();
    if (!name) { inp.value = inp.dataset.orig; return; }
    if (name === inp.dataset.orig) return;
    const { error } = await sb.from('ledger_categories').update({ name }).eq('id', id);
    if (error) { toast('改名失敗：' + error.message, 'error'); inp.value = inp.dataset.orig; return; }
    inp.dataset.orig = name; toast('✅ 已改名');
    const c = ledgerCats.find(x => x.id === id); if (c) c.name = name;
  }
  async function deleteCat(id) {
    const c = ledgerCats.find(x => x.id === id);
    if (!c) return;
    if (!confirm(`刪除分類「${c.name}」？\n（已記的分錄不受影響，只是新增分錄時不再出現這個選項）`)) return;
    const { error } = await sb.from('ledger_categories').delete().eq('id', id);
    if (error) { toast('刪除失敗：' + error.message, 'error'); return; }
    ledgerCats = ledgerCats.filter(x => x.id !== id);
    renderCatManager(); toast('已刪除');
  }
  async function addCat(kind) {
    const name = prompt(kind === 'expense' ? '新增支出分類名稱：' : '新增收入分類名稱：');
    if (!name || !name.trim()) return;
    const maxSort = Math.max(0, ...ledgerCats.filter(c => c.kind === kind).map(c => c.sort_order || 0));
    const { data, error } = await sb.from('ledger_categories').insert({ name: name.trim(), kind, sort_order: maxSort + 1 }).select().single();
    if (error) { toast(/duplicate|unique/i.test(error.message) ? '已有同名分類' : '新增失敗：' + error.message, 'error'); return; }
    if (data) ledgerCats.push(data);
    renderCatManager(); toast('✅ 已新增');
  }
  F('addCatExpense') && F('addCatExpense').addEventListener('click', () => addCat('expense'));
  F('addCatIncome') && F('addCatIncome').addEventListener('click', () => addCat('income'));
  function renderRevenueSettings() {
    const opts = sel => '<option value="">（不記帳）</option>' + accounts.map(a => `<option value="${a.id}" ${a.id === sel ? 'selected' : ''}>${escapeHtml(a.name)}</option>`).join('');
    F('rev_linepay').innerHTML = opts(revSettings.linepay_account_id);
    F('rev_remit').innerHTML = opts(revSettings.remit_account_id);
    F('rev_msg').textContent = '';
  }
  F('rev_save').addEventListener('click', async () => {
    const btn = F('rev_save'); btn.disabled = true; btn.textContent = '儲存中…';
    const { error } = await sb.from('site_settings').update({ linepay_account_id: F('rev_linepay').value || null, remit_account_id: F('rev_remit').value || null }).eq('id', 1);
    btn.disabled = false; btn.textContent = '儲存歸戶設定';
    if (error) { F('rev_msg').textContent = '儲存失敗：' + error.message; return; }
    revSettings.linepay_account_id = F('rev_linepay').value || null;
    revSettings.remit_account_id = F('rev_remit').value || null;
    F('rev_msg').textContent = '✅ 已儲存'; toast('✅ 歸戶設定已更新');
  });
  function accountBalance(id) {
    const a = accounts.find(x => x.id === id); if (!a) return 0;
    let bal = Number(a.initial_balance || 0);
    ledgerEntries.forEach(e => { if (e.account_id === id) bal += ((e.type === '收入' || e.type === '轉入') ? Number(e.amount || 0) : -Number(e.amount || 0)) - Number(e.fee || 0); });
    return bal;
  }
  function accName(id) { const a = accounts.find(x => x.id === id); return a ? a.name : '—'; }

  // 調整帳戶餘額：輸入實際金額 → 自動補一筆差額分錄（轉入/轉出，不進損益）
  window.adjustBalance = async function (e, id) {
    e.stopPropagation();
    const a = accounts.find(x => x.id === id); if (!a) return;
    const cur = accountBalance(id);
    const inp = prompt(`「${a.name}」目前系統餘額：${formatCurrency(cur)}\n\n請輸入實際餘額（系統會自動補一筆「餘額調整」差額，不影響損益）：`, Math.round(cur));
    if (inp === null || inp.trim() === '') return;
    const target = Number(inp);
    if (isNaN(target)) { toast('請輸入數字', 'error'); return; }
    const diff = Math.round(target - cur);
    if (Math.abs(diff) < 1) { toast('餘額已相符，無需調整'); return; }
    const today = new Date().toISOString().slice(0, 10);
    const { error } = await sb.from('ledger_entries').insert({
      account_id: id,
      type: diff >= 0 ? '轉入' : '轉出',
      category: '餘額調整',
      amount: Math.abs(diff),
      description: `餘額調整（${formatCurrency(cur)} → ${formatCurrency(target)}）`,
      entry_date: today,
      source: 'adjust',
    });
    if (error) { toast('調整失敗：' + error.message, 'error'); return; }
    toast(`已將「${a.name}」餘額調整為 ${formatCurrency(target)}`);
    loadLedger();
  };

  function renderAccounts() {
    F('accountCards').innerHTML = accounts.length ? accounts.map(a => `
      <div class="stat" style="position:relative">
        <div data-acc="${a.id}" style="cursor:pointer">
          <div class="k">${escapeHtml(a.name)} <span class="faint">${escapeHtml(a.type)}</span></div>
          <div class="v">${formatCurrency(accountBalance(a.id))}</div>
        </div>
        <button class="btn btn-ghost btn-sm" onclick="adjustBalance(event,'${a.id}')" style="margin-top:8px;font-size:11px;padding:4px 10px">⚖ 調整餘額</button>
      </div>`).join('') : '<p class="muted faint">尚無帳戶，點右上「新增帳戶」</p>';
    F('accountCards').querySelectorAll('[data-acc]').forEach(el => el.addEventListener('click', () => openAccountModal(el.dataset.acc)));
  }
  function renderLedger() {
    const yr = F('led_year').value, mo = F('led_month').value, acc = F('led_account').value, cat = F('led_category').value;
    let rows = ledgerEntries;
    if (yr && yr !== 'all') rows = rows.filter(e => (e.entry_date || '').slice(0, 4) === yr);
    if (mo !== 'all') rows = rows.filter(e => Number((e.entry_date || '').slice(5, 7)) === Number(mo));
    if (acc) rows = rows.filter(e => e.account_id === acc);
    if (cat) rows = rows.filter(e => (e.category || '') === cat);
    const inc = rows.filter(e => e.type === '收入' || e.type === '轉入').reduce((s, e) => s + Number(e.amount || 0), 0);
    const exp = rows.filter(e => e.type === '支出' || e.type === '轉出').reduce((s, e) => s + Number(e.amount || 0), 0);
    const fees = rows.reduce((s, e) => s + Number(e.fee || 0), 0);
    const cntTxt = `${rows.length} 筆`;
    F('led_sum').textContent = `${cat ? '【' + cat + '】' : ''}${cntTxt}・收入 ${formatCurrency(inc)}・支出 ${formatCurrency(exp)}${fees ? '・手續費 ' + formatCurrency(fees) : ''}・淨 ${formatCurrency(inc - exp - fees)}`;
    const tb = F('ledTable').querySelector('tbody');
    tb.innerHTML = rows.length ? rows.map(e => {
      const isIn = e.type === '收入' || e.type === '轉入';
      const srcLabel = e.source === 'payroll' ? '薪資' : e.source === 'temp_pt' ? '臨時PT' : e.source === 'purchase' ? '叫貨' : e.source === 'maintenance' ? '維運' : '';
      return `<tr data-id="${e.id}" style="cursor:pointer">
        <td style="white-space:nowrap">${(e.entry_date || '').replace(/-/g,'/').slice(5)}</td>
        <td>${escapeHtml(accName(e.account_id))}</td>
        <td style="white-space:nowrap"><span class="badge ${isIn ? 'badge-ok' : 'badge-ded'}">${e.type}</span></td>
        <td>${escapeHtml(e.category || '')}${srcLabel ? ` <span class="faint">·${srcLabel}</span>` : ''}</td>
        <td class="num" style="white-space:nowrap;color:${isIn ? 'var(--ok)' : 'var(--danger)'}">${isIn ? '+' : '-'}${formatCurrency(e.amount)}${Number(e.fee || 0) ? `<br><span class="faint" style="font-size:10px;color:var(--danger)">手續費 -${formatCurrency(e.fee)}</span>` : ''}</td>
        <td class="faint">${escapeHtml(e.description || '')}</td>
        <td class="num faint">${e.source === 'manual' ? '編輯 ›' : ''}</td>
      </tr>`;
    }).join('') : '<tr><td colspan="7" class="muted faint">沒有分錄</td></tr>';
    tb.querySelectorAll('tr[data-id]').forEach(tr => tr.addEventListener('click', async () => {
      const e = ledgerEntries.find(x => x.id === tr.dataset.id);
      if (e && e.source === 'transfer') {
        if (!confirm('刪除這筆轉帳？（會一併刪除對應的轉出/轉入兩筆）')) return;
        await sb.from('ledger_entries').delete().eq('source', 'transfer').eq('source_id', e.source_id);
        await logLedger(e.id, 'delete', `刪除轉帳 ${formatCurrency(e.amount)}`, e, null);
        toast('已刪除轉帳'); loadLedger(); return;
      }
      openEntryModal(tr.dataset.id);  // 任何分錄都可編輯（含自動產生的）
    }));
  }
  F('led_year').addEventListener('change', renderLedger);
  F('led_month').addEventListener('change', renderLedger);
  F('led_account').addEventListener('change', renderLedger);
  F('led_category').addEventListener('change', renderLedger);
  F('printLedger') && F('printLedger').addEventListener('click', printLedgerPdf);

  // 依目前篩選（年/月/帳戶）產生可列印 / 另存 PDF 的帳本明細
  function printLedgerPdf() {
    const yr = F('led_year').value, mo = F('led_month').value, acc = F('led_account').value, cat = F('led_category').value;
    let rows = ledgerEntries;
    if (yr && yr !== 'all') rows = rows.filter(e => (e.entry_date || '').slice(0, 4) === yr);
    if (mo !== 'all') rows = rows.filter(e => Number((e.entry_date || '').slice(5, 7)) === Number(mo));
    if (acc) rows = rows.filter(e => e.account_id === acc);
    if (cat) rows = rows.filter(e => (e.category || '') === cat);
    rows = rows.slice().sort((a, b) => (a.entry_date || '').localeCompare(b.entry_date || '') || (a.created_at || '').localeCompare(b.created_at || ''));
    const inc = rows.filter(e => e.type === '收入' || e.type === '轉入').reduce((s, e) => s + Number(e.amount || 0), 0);
    const exp = rows.filter(e => e.type === '支出' || e.type === '轉出').reduce((s, e) => s + Number(e.amount || 0), 0);
    const fees = rows.reduce((s, e) => s + Number(e.fee || 0), 0);
    const periodLabel = (yr && yr !== 'all') ? (mo !== 'all' ? `${yr} 年 ${mo} 月` : `${yr} 年`) : '全部期間';
    const accLabel = acc ? accName(acc) : '全部帳戶';
    const now = new Date();
    const stamp = `${now.getFullYear()}/${String(now.getMonth() + 1).padStart(2, '0')}/${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const body = rows.length ? rows.map(e => {
      const isIn = e.type === '收入' || e.type === '轉入';
      const feeC = Number(e.fee || 0) ? '-' + formatCurrency(e.fee) : '';
      return `<tr><td>${esc((e.entry_date || '').replace(/-/g, '/'))}</td><td>${esc(accName(e.account_id))}</td><td>${esc(e.type)}</td><td>${esc(e.category || '')}</td><td class="r ${isIn ? 'in' : 'out'}">${isIn ? '+' : '-'}${formatCurrency(e.amount)}</td><td class="r fee">${feeC}</td><td>${esc(e.description || '')}</td></tr>`;
    }).join('') : '<tr><td colspan="7" style="text-align:center;color:#999">沒有分錄</td></tr>';
    const html = `<!DOCTYPE html><html lang="zh-TW"><head><meta charset="UTF-8"><title>帳本 ${periodLabel}</title>
<style>*{box-sizing:border-box}body{font-family:-apple-system,"PingFang TC","Noto Sans TC",sans-serif;color:#222;margin:28px}
h1{font-size:20px;margin:0 0 4px}.meta{color:#666;font-size:12px;margin-bottom:14px}
.sum{display:flex;gap:22px;flex-wrap:wrap;font-size:13px;margin:0 0 16px;padding:10px 14px;background:#f6f2ea;border-radius:8px}.sum b{font-size:15px}
table{width:100%;border-collapse:collapse;font-size:12px}th,td{border-bottom:1px solid #e5ddcf;padding:7px 8px;text-align:left;vertical-align:top}
th{background:#efe7d8;font-weight:600;white-space:nowrap}td.r{text-align:right;white-space:nowrap}.in{color:#2e7d32}.out{color:#c0392b}.fee{color:#c0392b;font-size:11px}
@media print{body{margin:12mm}.noprint{display:none}}.noprint{margin-top:18px;text-align:center}
.noprint button{padding:9px 22px;font-size:14px;border:1px solid #8b6f47;background:#8b6f47;color:#fff;border-radius:20px;cursor:pointer}</style></head><body>
<h1>一坨咖啡 · 帳本明細</h1>
<div class="meta">期間：${periodLabel}　│　帳戶：${esc(accLabel)}${cat ? '　│　分類：' + esc(cat) : ''}　│　列印時間：${stamp}　│　共 ${rows.length} 筆</div>
<div class="sum"><span>收入 <b style="color:#2e7d32">${formatCurrency(inc)}</b></span><span>支出 <b style="color:#c0392b">${formatCurrency(exp)}</b></span>${fees ? `<span>手續費 <b style="color:#c0392b">${formatCurrency(fees)}</b></span>` : ''}<span>淨額 <b>${formatCurrency(inc - exp - fees)}</b></span></div>
<table><thead><tr><th>日期</th><th>帳戶</th><th>類型</th><th>分類</th><th style="text-align:right">金額</th><th style="text-align:right">手續費</th><th>說明</th></tr></thead><tbody>${body}</tbody></table>
<div class="noprint"><button onclick="window.print()">🖨 列印 / 另存 PDF</button></div></body></html>`;
    const w = window.open('', '_blank');
    if (!w) { toast('請允許彈出視窗才能列印', 'error'); return; }
    w.document.write(html); w.document.close();
    setTimeout(() => { try { w.focus(); w.print(); } catch (_) {} }, 400);
  }

  // 帳戶 modal
  F('addAccount').addEventListener('click', () => openAccountModal(null));
  F('ac_cancel').addEventListener('click', () => F('accountModal').classList.remove('show'));
  function openAccountModal(id) {
    editAccountId = id;
    const a = id ? accounts.find(x => x.id === id) : null;
    F('accountModalTitle').textContent = a ? '編輯帳戶' : '新增帳戶';
    F('ac_name').value = a ? a.name : '';
    F('ac_type').value = a ? a.type : '現金';
    F('ac_initial').value = a ? a.initial_balance : '';
    F('ac_note').value = a ? (a.note || '') : '';
    F('ac_err').textContent = '';
    F('ac_delete').style.visibility = a ? 'visible' : 'hidden';
    F('accountModal').classList.add('show');
  }
  F('ac_save').addEventListener('click', async () => {
    const name = F('ac_name').value.trim();
    if (!name) { F('ac_err').textContent = '請填名稱'; return; }
    const btn = F('ac_save'); btn.disabled = true; btn.textContent = '儲存中…';
    const payload = { name, type: F('ac_type').value, initial_balance: Number(F('ac_initial').value) || 0, note: F('ac_note').value.trim() || null };
    let error;
    if (editAccountId) ({ error } = await sb.from('accounts').update(payload).eq('id', editAccountId));
    else ({ error } = await sb.from('accounts').insert(payload));
    btn.disabled = false; btn.textContent = '儲存';
    if (error) { F('ac_err').textContent = '儲存失敗：' + error.message; return; }
    F('accountModal').classList.remove('show'); toast('✅ 已儲存'); loadLedger();
  });
  F('ac_delete').addEventListener('click', async () => {
    if (!editAccountId || !confirm('刪除帳戶？該帳戶的分錄會保留但失去關聯。')) return;
    const { error } = await sb.from('accounts').delete().eq('id', editAccountId);
    if (error) { toast('刪除失敗：' + error.message, 'error'); return; }
    F('accountModal').classList.remove('show'); toast('已刪除'); loadLedger();
  });

  // 分錄 modal
  F('addEntry').addEventListener('click', () => openEntryModal(null));
  F('en_cancel').addEventListener('click', () => F('entryModal').classList.remove('show'));
  F('en_type').addEventListener('change', applyEntryType);
  function applyEntryType() {
    const isT = F('en_type').value === '轉帳';
    F('en_to_field').style.display = isT ? '' : 'none';
    F('en_cat_field').style.display = isT ? 'none' : '';
    F('en_acc_label').textContent = isT ? '轉出帳戶 ★' : '帳戶 ★';
    if (!isT) fillEntryCats(F('en_category').value);
  }
  function fillEntryCats(cur) {
    const kind = F('en_type').value === '收入' ? 'income' : 'expense';
    const cats = ledgerCats.filter(c => c.kind === kind);
    let html = '<option value="">—</option>' + cats.map(c => `<option ${c.name === cur ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('');
    if (cur && !cats.some(c => c.name === cur)) html += `<option selected>${escapeHtml(cur)}</option>`;
    F('en_category').innerHTML = html;
    if (cur) F('en_category').value = cur;
  }
  function openEntryModal(id) {
    editEntryId = id;
    const e = id ? ledgerEntries.find(x => x.id === id) : null;
    if (!accounts.length) { toast('請先新增至少一個帳戶'); return; }
    F('entryModalTitle').textContent = e ? '編輯分錄' : '新增分錄';
    F('en_type').value = e ? (e.type === '收入' ? '收入' : '支出') : '支出';
    F('en_date').value = e ? e.entry_date : todayStr();
    const accOpts = '<option value="">（無帳戶）</option>' + accounts.map(a => `<option value="${a.id}">${escapeHtml(a.name)}</option>`).join('');
    F('en_account').innerHTML = accOpts;
    F('en_account').value = e ? (e.account_id || '') : accounts[0].id;
    F('en_to_account').innerHTML = accOpts;
    if (accounts[1]) F('en_to_account').value = accounts[1].id;
    fillEntryCats(e ? e.category : '');
    applyEntryType();
    F('en_amount').value = e ? e.amount : '';
    F('en_fee').value = e && e.fee ? e.fee : '';
    F('en_desc').value = e ? (e.description || '') : '';
    F('en_err').textContent = '';
    F('en_delete').style.visibility = e ? 'visible' : 'hidden';
    F('entryModal').classList.add('show');
  }
  F('en_save').addEventListener('click', async () => {
    F('en_err').textContent = '';
    const type = F('en_type').value;
    const acc = F('en_account').value, amount = Number(F('en_amount').value) || 0;
    const date = F('en_date').value;
    if (!(amount > 0)) { F('en_err').textContent = '請填金額'; return; }
    const btn = F('en_save'); btn.disabled = true; btn.textContent = '儲存中…';

    if (type === '轉帳') {
      const to = F('en_to_account').value;
      if (!acc || !to || to === acc) { btn.disabled = false; btn.textContent = '儲存'; F('en_err').textContent = '請選不同的轉出/轉入帳戶'; return; }
      const gid = crypto.randomUUID();
      const desc = F('en_desc').value.trim() || `轉帳：${accName(acc)} → ${accName(to)}`;
      const { error } = await sb.from('ledger_entries').insert([
        { account_id: acc, type: '轉出', category: null, amount, description: desc, entry_date: date, source: 'transfer', source_id: gid },
        { account_id: to, type: '轉入', category: null, amount, description: desc, entry_date: date, source: 'transfer', source_id: gid },
      ]);
      btn.disabled = false; btn.textContent = '儲存';
      if (error) { F('en_err').textContent = '儲存失敗：' + error.message; return; }
      F('entryModal').classList.remove('show'); toast('✅ 已轉帳'); loadLedger();
      return;
    }

    const orig = editEntryId ? ledgerEntries.find(x => x.id === editEntryId) : null;
    const payload = { account_id: acc || null, type, category: F('en_category').value || null, amount, fee: Number(F('en_fee').value) || 0, description: F('en_desc').value.trim() || null, entry_date: date, source: orig ? orig.source : 'manual', source_id: orig ? orig.source_id : null };
    let error;
    if (editEntryId) ({ error } = await sb.from('ledger_entries').update(payload).eq('id', editEntryId));
    else ({ error } = await sb.from('ledger_entries').insert(payload));
    btn.disabled = false; btn.textContent = '儲存';
    if (error) { F('en_err').textContent = '儲存失敗：' + error.message; return; }
    if (editEntryId && orig) await logLedger(editEntryId, 'update', summarizeDiff(orig, payload), orig, payload);
    F('entryModal').classList.remove('show'); toast('✅ 已儲存'); loadLedger();
  });
  F('en_delete').addEventListener('click', async () => {
    if (!editEntryId || !confirm('刪除這筆分錄？')) return;
    const orig = ledgerEntries.find(x => x.id === editEntryId);
    const { error } = await sb.from('ledger_entries').delete().eq('id', editEntryId);
    if (error) { toast('刪除失敗：' + error.message, 'error'); return; }
    await logLedger(editEntryId, 'delete', `刪除：${orig ? (orig.category || orig.type) : ''} ${orig ? formatCurrency(orig.amount) : ''}`, orig, null);
    F('entryModal').classList.remove('show'); toast('已刪除'); loadLedger();
  });

  // ── 異動紀錄 ──────────────────────────────────────
  function summarizeDiff(before, after) {
    const fields = { account_id: '帳戶', type: '類型', category: '分類', amount: '金額', entry_date: '日期', description: '說明' };
    const an = id => (accounts.find(a => a.id === id) || {}).name || '無';
    const parts = [];
    Object.keys(fields).forEach(k => {
      let b = before ? before[k] : undefined, a = after[k];
      if (k === 'account_id') { b = an(b); a = an(a); }
      if ((b == null ? '' : b) !== (a == null ? '' : a)) parts.push(`${fields[k]} ${b == null || b === '' ? '空' : b}→${a == null || a === '' ? '空' : a}`);
    });
    return parts.join('，') || '無變更';
  }
  async function logLedger(entryId, action, summary, before, after) {
    await sb.from('ledger_logs').insert({ entry_id: entryId, action, summary, before: before || null, after: after || null, changed_by: ME.id, changed_at: new Date().toISOString() });
  }
  F('viewLogs').addEventListener('click', loadLogs);
  F('logs_close').addEventListener('click', () => F('logsModal').classList.remove('show'));
  async function loadLogs() {
    F('logsModal').classList.add('show');
    F('logsList').innerHTML = '<p class="muted faint">載入中…</p>';
    const { data } = await sb.from('ledger_logs').select('*').order('changed_at', { ascending: false }).limit(100);
    const nameOf = id => (staffList.find(s => s.id === id) || {}).name || '—';
    const recs = data || [];
    F('logsList').innerHTML = recs.length ? recs.map(l => `
      <div style="border-bottom:1px solid var(--line-soft);padding:9px 0">
        <div class="flex" style="justify-content:space-between"><span style="font-weight:500">${l.action === 'delete' ? '🗑 刪除' : '✏️ 編輯'}</span><span class="faint">${new Date(l.changed_at).toLocaleString('zh-TW')}・${escapeHtml(nameOf(l.changed_by))}</span></div>
        <div class="faint" style="margin-top:2px">${escapeHtml(l.summary || '')}</div>
      </div>`).join('') : '<p class="muted faint">尚無異動紀錄。</p>';
  }

  /* ============================================================
   * 7b) 大交班查詢（老闆看店員每日結帳）
   * ========================================================== */
  let hoList = [], editHoId = null;
  async function loadHandover() {
    const { data } = await sb.from('cash_counts').select('*').order('count_date', { ascending: false });
    hoList = data || [];
    fillYearSelect(F('ho_year'), hoList.map(r => r.count_date), F('ho_year').value);
    renderHandover();
  }
  F('ho_year').addEventListener('change', renderHandover);
  F('ho_month').addEventListener('change', renderHandover);
  F('ho_close').addEventListener('click', () => F('hoModal').classList.remove('show'));
  function renderHandover() {
    const yr = F('ho_year').value, mo = F('ho_month').value;
    let rows = hoList;
    if (yr !== 'all') rows = rows.filter(r => (r.count_date || '').slice(0, 4) === yr);
    if (mo !== 'all') rows = rows.filter(r => Number((r.count_date || '').slice(5, 7)) === Number(mo));
    F('ho_sum').textContent = `${rows.length} 天`;
    const nameOf = id => (staffList.find(s => s.id === id) || {}).name || '—';
    const tb = F('hoTable').querySelector('tbody');
    tb.innerHTML = rows.length ? rows.map(r => {
      const pur = r.purchases || [], purT = pur.reduce((s, p) => s + Number(p.amount || 0), 0);
      return `<tr data-id="${r.id}" style="cursor:pointer">
        <td style="white-space:nowrap">${r.count_date.replace(/-/g,'/')}</td>
        <td class="num">${formatCurrency(r.tray_total)}</td>
        <td class="num">${formatCurrency(r.safe_total)}</td>
        <td class="num" style="font-weight:600">${formatCurrency(r.total)}</td>
        <td class="num" style="white-space:nowrap" title="${escapeHtml(r.diff_reason || '')}">${hoDiffHtml(r.diff)}${r.diff_reason ? '<div class="faint" style="font-size:11px;max-width:160px;overflow:hidden;text-overflow:ellipsis;margin-left:auto">' + escapeHtml(r.diff_reason) + '</div>' : ''}</td>
        <td class="faint">${pur.length ? `${pur.length}筆 ${formatCurrency(purT)}` : '—'}</td>
        <td class="faint">${escapeHtml(nameOf(r.counted_by))}</td>
        <td class="num faint">明細 ›</td>
      </tr>`;
    }).join('') : '<tr><td colspan="8" class="muted faint">這段期間沒有大交班紀錄</td></tr>';
    tb.querySelectorAll('tr[data-id]').forEach(tr => tr.addEventListener('click', () => openHandoverDetail(tr.dataset.id)));
  }
  F('ho_delete').addEventListener('click', async () => {
    const r = hoList.find(x => x.id === editHoId); if (!r) return;
    if (!confirm(`確定刪除 ${r.count_date.replace(/-/g,'/')} 的大交班紀錄？（會一併刪除當天大交班產生的採購與帳本分錄）`)) return;
    await sb.from('ledger_entries').delete().eq('source', 'daily').eq('entry_date', r.count_date);
    await sb.from('purchases').delete().eq('source', 'daily').eq('order_date', r.count_date);
    const { error } = await sb.from('cash_counts').delete().eq('id', editHoId);
    if (error) { toast('刪除失敗：' + error.message, 'error'); return; }
    F('hoModal').classList.remove('show'); toast('已刪除大交班'); loadHandover();
  });
  // 短溢：實際－應有（正＝溢、負＝短）；舊紀錄沒填營業收入時為 null
  function hoDiffHtml(diff) {
    if (diff == null) return '<span class="faint">—</span>';
    const d = Number(diff);
    if (d === 0) return '<span class="badge badge-ok">±0</span>';
    return d > 0 ? `<span class="badge badge-add">溢 +${formatCurrency(d)}</span>` : `<span class="badge badge-ded">短 −${formatCurrency(-d)}</span>`;
  }
  function openHandoverDetail(id) {
    editHoId = id;
    const r = hoList.find(x => x.id === id); if (!r) return;
    const DEN = [1000, 500, 100, 50, 10, 5, 1];
    const denRows = obj => DEN.filter(d => obj && obj[d]).map(d => `<div class="kv"><span class="k">${d}</span><span>${formatCurrency(obj[d])}</span></div>`).join('') || '<div class="kv"><span class="muted faint">—</span></div>';
    const pur = r.purchases || [];
    F('hoModalTitle').textContent = `大交班明細 ${r.count_date.replace(/-/g,'/')}`;
    F('hoDetail').innerHTML = `
      <div class="grid2">
        <div><p style="font-weight:600;margin:0 0 6px">錢盤 ${formatCurrency(r.tray_total)}</p>${denRows(r.tray)}</div>
        <div><p style="font-weight:600;margin:0 0 6px">金庫 ${formatCurrency(r.safe_total)}</p>${denRows(r.safe)}</div>
      </div>
      <div class="kv mt8" style="font-weight:700;border-top:1px solid var(--line);padding-top:8px"><span>店內現金</span><span>${formatCurrency(r.total)}</span></div>
      ${r.prev_amount != null || r.cash_revenue != null ? `<div class="divider"></div>
      <p style="font-weight:600;margin:0 0 6px">周轉金對帳</p>
      <div class="kv"><span class="k">今日現金收入</span><span>${r.cash_revenue == null ? '<span class="faint">未填</span>' : formatCurrency(r.cash_revenue)}</span></div>
      ${r.expected_total != null ? `<div class="kv"><span class="k">－ 現金支出</span><span>${formatCurrency(Number(r.cash_revenue || 0) + Number(r.prev_amount || 0) - Number(r.remit_total || 0) - Number(r.expected_total))}</span></div>` : ''}
      <div class="kv"><span class="k">＋ 前日留存周轉金</span><span>${formatCurrency(r.prev_amount)}</span></div>
      <div class="kv"><span class="k">－ 匯款金額</span><span>${formatCurrency(r.remit_total)}</span></div>
      <div class="kv"><span class="k">本日應有周轉金</span><span>${r.expected_total == null ? '—' : formatCurrency(r.expected_total)}</span></div>
      <div class="kv"><span class="k">實際清點（錢盤＋金庫）</span><span>${formatCurrency(r.total)}</span></div>
      <div class="kv" style="font-weight:700"><span>短溢</span><span>${hoDiffHtml(r.diff)}</span></div>
      ${r.diff_reason ? `<p class="mt8" style="margin-bottom:0">短溢原因：${escapeHtml(r.diff_reason)}</p>` : (r.diff ? '<p class="faint mt8" style="margin-bottom:0">短溢原因：未填寫</p>' : '')}` : ''}
      <div class="divider"></div>
      <p style="font-weight:600;margin:0 0 6px">當日採購</p>
      ${pur.length ? pur.map(p => `<div class="kv"><span class="k">${escapeHtml(p.name)} ${p.custom ? `<span class="faint">（${escapeHtml(PNL_LABEL_BY_KEY[p.pnl_line] || '自由輸入')}）</span>` : '×' + p.qty}</span><span>${formatCurrency(p.amount)}</span></div>`).join('') : '<div class="kv"><span class="muted faint">無</span></div>'}
      ${r.note ? `<div class="divider"></div><p class="faint">備註：${escapeHtml(r.note)}</p>` : ''}`;
    F('hoModal').classList.add('show');
  }

  /* ============================================================
   * 8) 財務三大報表（用帳本資料即時算）
   * ========================================================== */
  let repAccounts = [], repEntries = [];
  let repExpChart = null, repIncChart = null;
  const REP_PALETTE = ['#8b6f47', '#b0926a', '#c9a96e', '#6b8e6b', '#c58a78', '#8aa081', '#a98c78', '#d8c39a', '#7d8fa1', '#bfae93'];
  function repDoughnut(canvasId, prev, map, emptyId) {
    if (prev && prev.destroy) prev.destroy();
    const labels = Object.keys(map).filter(k => map[k] > 0).sort((a, b) => map[b] - map[a]);
    const vals = labels.map(k => map[k]);
    const cv = F(canvasId), empty = F(emptyId);
    if (cv) cv.parentElement.style.display = labels.length ? '' : 'none';
    if (empty) empty.style.display = labels.length ? 'none' : '';
    if (!cv || !labels.length) return null;
    return new Chart(cv, {
      type: 'doughnut',
      data: { labels, datasets: [{ data: vals, backgroundColor: REP_PALETTE, borderWidth: 2, borderColor: '#fff' }] },
      options: {
        responsive: true, maintainAspectRatio: false, cutout: '58%',
        plugins: {
          legend: { position: 'bottom', labels: { boxWidth: 12, font: { family: "'Noto Sans TC'", size: 11 } } },
          tooltip: { callbacks: { label: c => { const t = vals.reduce((s, v) => s + v, 0); return ` ${c.label}：NT$${c.parsed.toLocaleString()}（${t ? Math.round(c.parsed / t * 100) : 0}%）`; } } },
        },
      },
    });
  }
  async function loadReports() {
    const [{ data: accs }, { data: ents }] = await Promise.all([
      sb.from('accounts').select('*'),
      sb.from('ledger_entries').select('*'),
    ]);
    repAccounts = accs || []; repEntries = ents || [];
    fillYearSelect(F('rep_year'), repEntries.map(e => e.entry_date), F('rep_year').value);
    renderReports();
  }
  F('rep_year').addEventListener('change', renderReports);
  F('rep_month').addEventListener('change', renderReports);

  function renderReports() {
    const yr = F('rep_year').value, mo = F('rep_month').value;
    let pStart, pEnd, label;
    if (yr === 'all') { pStart = '0000-01-01'; pEnd = '9999-12-31'; label = '全部期間'; }
    else if (mo === 'all') { pStart = `${yr}-01-01`; pEnd = `${yr}-12-31`; label = `${yr}年`; }
    else { const m = String(mo).padStart(2, '0'); const last = new Date(Number(yr), Number(mo), 0).getDate(); pStart = `${yr}-${m}-01`; pEnd = `${yr}-${m}-${String(last).padStart(2, '0')}`; label = `${yr}年${mo}月`; }
    F('rep_pl_period').textContent = label;
    F('rep_hint').textContent = `期間 ${pStart.replace(/-/g,'/')} ~ ${pEnd.replace(/-/g,'/')}`;

    const period = repEntries.filter(e => e.entry_date >= pStart && e.entry_date <= pEnd);
    const sign = e => ((e.type === '收入' || e.type === '轉入') ? Number(e.amount || 0) : -Number(e.amount || 0)) - Number(e.fee || 0);
    const initSum = repAccounts.reduce((s, a) => s + Number(a.initial_balance || 0), 0);
    const hr = `<div class="divider"></div>`;
    const sub = t => `<p style="font-weight:600;margin:12px 0 6px">${t}</p>`;
    const kv = (k, v, color) => `<div class="kv"><span class="k">${escapeHtml(k)}</span><span${color ? ` style="color:${color}"` : ''}>${v}</span></div>`;
    const grp = type => { const m = {}; period.filter(e => e.type === type && e.category !== '大交班現金').forEach(e => { const c = e.category || '未分類'; m[c] = (m[c] || 0) + Number(e.amount || 0); }); return m; };
    const rows = m => Object.keys(m).length ? Object.entries(m).sort((a, b) => b[1] - a[1]).map(([k, v]) => kv(k, formatCurrency(v))).join('') : '<div class="kv"><span class="muted faint">—</span></div>';

    // 損益表
    const inc = grp('收入'), exp = grp('支出');
    const feesT = period.reduce((s, e) => s + Number(e.fee || 0), 0); // 手續費
    if (feesT) exp['手續費'] = (exp['手續費'] || 0) + feesT;
    const incT = Object.values(inc).reduce((s, v) => s + v, 0), expT = Object.values(exp).reduce((s, v) => s + v, 0);
    const net = incT - expT;
    F('rep_pl').innerHTML = sub('營業收入') + rows(inc) + kv('收入合計', `<b>${formatCurrency(incT)}</b>`) + hr
      + sub('營業支出') + rows(exp) + kv('支出合計', `<b>${formatCurrency(expT)}</b>`) + hr
      + `<div class="kv" style="font-size:16px;font-weight:700"><span>本期淨利</span><span style="color:${net >= 0 ? 'var(--ok)' : 'var(--danger)'}">${formatCurrency(net)}</span></div>`;

    // 現金流量表
    const opening = initSum + repEntries.filter(e => e.entry_date < pStart).reduce((s, e) => s + sign(e), 0);
    const inflow = period.filter(e => e.type === '收入').reduce((s, e) => s + Number(e.amount || 0), 0);
    const outflow = period.filter(e => e.type === '支出').reduce((s, e) => s + Number(e.amount || 0), 0) + feesT;
    const ending = opening + inflow - outflow;
    F('rep_cf').innerHTML = kv('期初現金', formatCurrency(opening))
      + kv('本期現金流入（收入）', '+' + formatCurrency(inflow), 'var(--ok)')
      + kv('本期現金流出（支出）', '-' + formatCurrency(outflow), 'var(--danger)') + hr
      + `<div class="kv" style="font-weight:700"><span>期末現金</span><span>${formatCurrency(ending)}</span></div>`;

    // 資產負債表（期末）
    const accBalAt = id => initSum * 0 + (() => { const a = repAccounts.find(x => x.id === id); if (!a) return 0; return Number(a.initial_balance || 0) + repEntries.filter(e => e.account_id === id && e.entry_date <= pEnd).reduce((s, e) => s + sign(e), 0); })();
    const assetRows = repAccounts.length ? repAccounts.map(a => kv(a.name, formatCurrency(accBalAt(a.id)))).join('') : '<div class="kv"><span class="muted faint">尚無帳戶</span></div>';
    const totalAssets = repAccounts.reduce((s, a) => s + accBalAt(a.id), 0);
    F('rep_bs').innerHTML = sub('資產（現金及約當現金）') + assetRows + kv('資產合計', `<b>${formatCurrency(totalAssets)}</b>`) + hr
      + kv('負債（目前未追蹤應付）', formatCurrency(0)) + hr
      + `<div class="kv" style="font-weight:700"><span>業主權益</span><span>${formatCurrency(totalAssets)}</span></div>`;

    // ── 收支分析（右側圖表）──
    // 收入含現金：P&L 排除的「大交班現金」在這裡改標示為「現金」納入
    const incAll = {};
    period.filter(e => e.type === '收入').forEach(e => {
      let c = e.category || '未分類'; if (c === '大交班現金') c = '現金';
      incAll[c] = (incAll[c] || 0) + Number(e.amount || 0);
    });
    if (F('rep_an_period')) F('rep_an_period').textContent = label;
    if (F('rep_kpi')) F('rep_kpi').innerHTML = [
      ['叫貨支出', exp['進貨'] || 0],
      ['薪資支出', exp['薪資'] || 0],
      ['現金收入', incAll['現金'] || 0],
      ['LINE Pay 收入', incAll['LINE Pay'] || 0],
    ].map(([k, v]) => `<div class="rep-kpi-item"><div class="rk-l">${escapeHtml(k)}</div><div class="rk-v">${formatCurrency(v)}</div></div>`).join('');
    repExpChart = repDoughnut('expChart', repExpChart, exp, 'expEmpty');
    repIncChart = repDoughnut('incChart', repIncChart, incAll, 'incEmpty');
  }
})();
