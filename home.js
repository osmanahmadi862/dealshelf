'use strict';
// Home page (cinematic hero, scroll story, your real counts), the main navigation, global search,
// and number animations in Deal Check. Visual only: reads saved data to show it, never changes it.
// Nothing here invents data: hero cards show your own collected products, or no numbers at all.
(function () {
  const A = window.APD;
  if (!A) return;
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => [...(r || document).querySelectorAll(s)];
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (v) => '$' + Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const reduce = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const St = () => A.Store;

  // ---------------- navigation ----------------
  function go(where) {
    if (where === 'discover' || where === 'suppliers' || where === 'research') { A.switchTab('winners'); if (A.showWinView) A.showWinView(where); }
    else if (where === 'winners') { A.switchTab('winners'); if (A.showWinView) A.showWinView('research'); }
    else if (where === 'scanner') openScanner();
    else A.switchTab(where);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }
  A.go = go;
  function openScanner() {
    A.switchTab('single');
    document.body.classList.add('scan-mode');
    const card = $('#lookupForm');
    const panel = $('#phoneScanner');
    if (panel && panel.hidden) { const b = $('#startBarcodeScan'); if (b) b.click(); }
    const inp = $('#lookupInput');
    if (inp) { inp.placeholder = 'Scan, or type a UPC, ASIN or product link'; setTimeout(() => inp.focus({ preventScroll: true }), 50); }
    if (card) { card.classList.remove('scan-pulse'); void card.offsetWidth; card.classList.add('scan-pulse'); }
  }
  function syncNav() {
    const tabBtn = $$('.tabs button[data-tab].active')[0];
    const tab = ($$('.tab-panel').find((p) => !p.hidden) || { id: 'tab-home' }).id.replace('tab-', '');
    const view = localStorage.getItem('apd:winView') || 'research';
    const scan = document.body.classList.contains('scan-mode') && tab === 'single';
    $$('.tabs button').forEach((b) => {
      let on = false;
      if (b.dataset.nav === 'discover') on = tab === 'winners' && view === 'discover';
      else if (b.dataset.nav === 'scanner') on = scan;
      else if (b.dataset.tab === 'winners') on = tab === 'winners' && view !== 'discover';
      else if (b.dataset.tab === 'single') on = tab === 'single' && !scan;
      else if (b.dataset.tab === 'settings') on = tab === 'settings' || tab === 'sources';
      else if (b.dataset.tab) on = b.dataset.tab === tab;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', String(on));
    });
    void tabBtn;
    $$('.seg-nav button').forEach((b) => b.classList.toggle('active', b.dataset.tabGo === tab));
    document.body.dataset.page = tab;
  }
  document.addEventListener('apd:tab', (e) => {
    if (e.detail !== 'single') document.body.classList.remove('scan-mode');
    setTimeout(syncNav, 0);
    if (e.detail === 'home') renderHome();
  });
  document.addEventListener('apd:winview', () => setTimeout(syncNav, 0));
  $$('.tabs button[data-nav]').forEach((b) => b.addEventListener('click', () => go(b.dataset.nav)));
  // "Winning" opens your researched products; Discover has its own button.
  const wb = $('.tabs button[data-tab="winners"]');
  if (wb) wb.addEventListener('click', () => { if (A.showWinView) A.showWinView('research'); });
  const db = $('.tabs button[data-tab="single"]');
  if (db) db.addEventListener('click', () => { document.body.classList.remove('scan-mode'); syncNav(); });
  document.addEventListener('click', (e) => {
    const g = e.target.closest('[data-go]');
    if (g) { e.preventDefault(); go(g.dataset.go); return; }
    const t = e.target.closest('[data-tab-go]');
    if (t) { A.switchTab(t.dataset.tabGo); return; }
    const s = e.target.closest('[data-scrollto]');
    if (s) { const el = document.getElementById(s.dataset.scrollto); if (el) el.scrollIntoView({ behavior: reduce() ? 'auto' : 'smooth' }); }
  });

  // ---------------- global search ----------------
  const gq = $('#gq'); const gr = $('#gsResults');
  let gsSel = -1; let gsItems = [];
  function kindOf(q) {
    const t = q.trim();
    if (/^https?:\/\/(www\.)?(amazon\.com|amzn\.to|a\.co)\b/i.test(t) || /^B0[A-Z0-9]{8}$/i.test(t) || /^[0-9]{9}[0-9X]$/i.test(t) && !/^\d{12,14}$/.test(t)) return 'amazon';
    if (/^\d{8}$|^\d{12,14}$/.test(t)) return 'upc';
    if (/^https?:\/\//i.test(t)) return 'url';
    return 'text';
  }
  function pool() {
    const out = []; const seen = new Set();
    const add = (o) => { const k = (o.asin || '') + '|' + (o.title || ''); if (seen.has(k) || !o.title) return; seen.add(k); out.push(o); };
    for (const d of (St() && St().discover) || []) add({ asin: d.asin, title: d.title, brand: d.brand, upc: d.upcs && d.upcs[0], image: d.image, where: 'Discover' });
    for (const it of Object.values((St() && St().items) || {})) add({ asin: it.asin, title: it.title, brand: it.brand, upc: it.upcs && it.upcs[0], image: it.image, where: 'My Research' });
    for (const r of (St() && St().retail) || []) add({ asin: null, title: r.title, brand: r.brand, upc: r.upc, image: r.image, where: r.store || 'Retailer', retailId: r.id });
    return out;
  }
  function renderGs() {
    const q = gq.value.trim();
    if (!q) { gr.hidden = true; return; }
    const k = kindOf(q); const ql = q.toLowerCase();
    gsItems = [];
    if (k === 'amazon' || k === 'upc') gsItems.push({ act: 'check', label: `Check deal for <b>${esc(q.length > 60 ? q.slice(0, 60) + '…' : q)}</b>`, sub: k === 'upc' ? 'UPC / EAN in Deal Check' : 'Amazon listing in Deal Check' });
    const hits = pool().filter((p) => [p.title, p.brand, p.asin, p.upc].filter(Boolean).join(' ').toLowerCase().includes(ql)).slice(0, 6);
    for (const h of hits) gsItems.push({ act: 'open', h, label: esc(h.title.length > 70 ? h.title.slice(0, 70) + '…' : h.title), sub: [h.brand, h.asin, h.where].filter(Boolean).map(esc).join(' · ') });
    if (k === 'text' || k === 'url') {
      gsItems.push({ act: 'discover', label: `Search Discover for “${esc(q)}”`, sub: 'Products you collected or imported' });
      gsItems.push({ act: 'finder', label: `Search Product Finder for “${esc(q)}”`, sub: 'Supplier lists, retailer products and saved calculations' });
    }
    if (k === 'url') gsItems.unshift({ act: 'note', label: 'Retailer links: right-click the page in Edge → Send product to DealShelf', sub: 'Deal Check takes Amazon links, ASINs and UPCs' });
    gsSel = gsItems.findIndex((x) => x.act !== 'note');
    gr.innerHTML = gsItems.map((x, i) => `<div class="gs-item${i === gsSel ? ' sel' : ''}${x.act === 'note' ? ' note' : ''}" role="option" data-i="${i}">${x.h && x.h.image ? `<img src="${esc(x.h.image)}" alt="" referrerpolicy="no-referrer">` : '<span class="gs-ic">' + (x.act === 'check' ? '↵' : x.act === 'note' ? 'i' : '⌕') + '</span>'}<div><div>${x.label}</div><div class="gs-sub">${x.sub}</div></div></div>`).join('') || '<div class="gs-item note">Nothing found</div>';
    gr.hidden = false;
  }
  function runGs(i) {
    const x = gsItems[i]; const q = gq.value.trim();
    if (!x || x.act === 'note') return;
    gr.hidden = true; gq.blur();
    if (x.act === 'check') return A.checkDeal(q);
    if (x.act === 'open') {
      if (x.h.asin && A.openProductDetail) return A.openProductDetail({ asin: x.h.asin, title: x.h.title, image: x.h.image, brand: x.h.brand, upc: x.h.upc, from: 'search' });
      go('finder'); const f = $('#fq'); if (f) { f.value = x.h.title; f.dispatchEvent(new Event('input', { bubbles: true })); }
      return null;
    }
    if (x.act === 'discover') { go('discover'); const f = $('#dq'); if (f) { f.value = q; f.dispatchEvent(new Event('input', { bubbles: true })); } return null; }
    if (x.act === 'finder') { go('finder'); const f = $('#fq'); if (f) { f.value = q; f.dispatchEvent(new Event('input', { bubbles: true })); } }
    return null;
  }
  if (gq) {
    gq.addEventListener('input', renderGs);
    gq.addEventListener('focus', renderGs);
    gq.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault(); if (!gsItems.length) return;
        do { gsSel = (gsSel + (e.key === 'ArrowDown' ? 1 : gsItems.length - 1)) % gsItems.length; } while (gsItems[gsSel].act === 'note' && gsItems.some((x) => x.act !== 'note'));
        $$('.gs-item', gr).forEach((el, i) => el.classList.toggle('sel', i === gsSel));
      } else if (e.key === 'Escape') { gr.hidden = true; gq.blur(); }
    });
    $('#gSearch').addEventListener('submit', (e) => { e.preventDefault(); if (gsSel >= 0) runGs(gsSel); });
    gr.addEventListener('mousedown', (e) => { const it = e.target.closest('[data-i]'); if (it) { e.preventDefault(); runGs(+it.dataset.i); } });
    gq.addEventListener('blur', () => setTimeout(() => { gr.hidden = true; }, 120));
  }

  // ---------------- home: real data only ----------------
  function heroProducts() {
    const out = [];
    for (const d of (St().discover || [])) if (d.image && d.title) out.push({ title: d.title, image: d.image, price: d.price, at: d.priceAt || d.updatedAt, src: (d.seen && d.seen[0] && d.seen[0].src) || 'Collected', rank: d.bestseller ? d.bestseller.rank : null });
    let rows = [];
    try { rows = A.winnersData ? A.winnersData() : []; } catch { rows = []; }
    for (const r of rows) if (r.image && r.title && !out.some((o) => o.title === r.title)) out.push({ title: r.title, image: r.image, price: r.sell != null ? r.sell : null, at: r.updatedAt, src: r.sell != null ? 'Your recorded Amazon price' : 'My Research', rank: null });
    return out.slice(0, 3);
  }
  function researchFin() {
    try { return (A.winnersData ? A.winnersData() : []).filter((r) => r.fin && r.fin.profit != null && r.fin.roi != null).sort((a, b) => b.fin.profit - a.fin.profit)[0] || null; } catch { return null; }
  }
  const short = (t, n) => (t.length > n ? t.slice(0, n - 1) + '…' : t);
  function renderHeroCards() {
    const box = $('#heroCards'); if (!box) return;
    const ps = heroProducts(); const f = researchFin();
    const cards = ps.map((p, i) => `<div class="float-card fc-prod fc-p${i}" data-depth="${(0.9 + i * 0.35).toFixed(2)}">
      <img src="${esc(p.image)}" alt="" referrerpolicy="no-referrer" loading="lazy"><div><div class="fc-title">${esc(short(p.title, 46))}</div>
      <div class="fc-meta">${p.price != null ? `<b>${money(p.price)}</b>` : ''}${p.rank ? ` · #${p.rank} Best Sellers` : ''}</div><div class="fc-src">${esc(p.src.replace(/ you collected$/, ''))}</div></div></div>`);
    if (f) {
      cards.push(`<div class="float-card fc-metric fc-m0" data-depth="1.4"><span class="fc-k">Profit / unit</span><b class="fc-v" data-count="${f.fin.profit}" data-fmt="money">${money(f.fin.profit)}</b><span class="fc-src">${esc(short(f.title || f.asin || 'Your deal', 28))}</span></div>`);
      cards.push(`<div class="float-card fc-metric fc-m1" data-depth="1.1"><span class="fc-k">ROI</span><b class="fc-v" data-count="${f.fin.roi}" data-fmt="pct">${Math.round(f.fin.roi)}%</b><span class="fc-src">from your Deal Check</span></div>`);
    } else {
      // No finished calculation yet: name the indicators, show no made-up numbers.
      cards.push('<div class="float-card fc-metric fc-m0" data-depth="1.4"><span class="fc-k">Profit · ROI · Margin</span><b class="fc-v fc-empty">From your real costs</b><span class="fc-src">Deal Check</span></div>');
      cards.push('<div class="float-card fc-metric fc-m1" data-depth="1.1"><span class="fc-k">Best Sellers Rank</span><b class="fc-v fc-empty">From pages you collect</b><span class="fc-src">Discover</span></div>');
    }
    if (!ps.length) cards.push('<div class="float-card fc-prod fc-p0 fc-ghost" data-depth="0.9"><span class="fc-ph"></span><div><div class="fc-title">Your collected products appear here</div><div class="fc-src">Collect a Best Sellers page in Edge</div></div></div>');
    box.innerHTML = cards.join('');
  }
  // Price line: a real product's recorded prices when there are 3+ readings; otherwise a plain decorative line with no values.
  function renderSpark() {
    const svg = $('#heroSpark'); if (!svg) return;
    let pts = null; let tag = 'builds as you collect';
    const obs = (St().observations || []).filter((o) => o.price != null);
    const by = {};
    for (const o of obs) (by[o.asin] = by[o.asin] || []).push(o);
    const best = Object.values(by).sort((a, b) => b.length - a.length)[0];
    if (best && best.length >= 3) {
      const s = best.slice().sort((a, b) => String(a.at).localeCompare(String(b.at))).slice(-24);
      const lo = Math.min(...s.map((o) => o.price)); const hi = Math.max(...s.map((o) => o.price));
      pts = s.map((o, i) => [10 + (200 * i) / (s.length - 1), 66 - (hi === lo ? 0.5 : (o.price - lo) / (hi - lo)) * 48]);
      tag = `${s.length} real readings · ${best[0].asin}`;
    } else {
      pts = Array.from({ length: 12 }, (_, i) => [10 + (200 * i) / 11, 44 + Math.sin(i * 0.9) * 12 - i * 1.6]);
    }
    const d = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
    $('.line', svg).setAttribute('d', d);
    $('.area', svg).setAttribute('d', d + ` L ${pts[pts.length - 1][0].toFixed(1)} 78 L ${pts[0][0].toFixed(1)} 78 Z`);
    $('#heroChartTag').textContent = tag;
    svg.classList.toggle('decorative', !(best && best.length >= 3));
  }
  function renderStats() {
    const el = $('#homeStats'); if (!el) return;
    const S = St();
    const count = (x) => (Array.isArray(x) ? x.length : x && typeof x === 'object' ? (Array.isArray(x.items) ? x.items.length : Object.keys(x).length) : 0);
    let research = 0;
    try { research = A.winnersData ? A.winnersData().length : count(S.items); } catch { research = count(S.items); }
    const n = {
      'Products discovered': count(S.discover),
      'In My Research': research,
      'Retailer products': count(S.retail),
      Suppliers: count(S.suppliers),
      'On your Buy List': count(S.buyList),
      'Dated readings': count(S.observations),
    };
    el.innerHTML = Object.entries(n).map(([k, v]) => `<div class="stat-tile"><b data-count="${v}" data-fmt="int">${v.toLocaleString('en-US')}</b><span>${esc(k)}</span></div>`).join('');
    if ($('#tab-home') && !$('#tab-home').hidden) countIn(el);
  }
  function renderHome() {
    if (!St()) return;
    renderHeroCards(); renderSpark(); renderStats();
    const h = $('#hero'); if (h) { h.classList.remove('play'); void h.offsetWidth; h.classList.add('play'); }
    countIn($('#heroCards'));
  }

  // ---------------- number animations ----------------
  const fmt = { money: (v) => (v < 0 ? '-' : '') + money(Math.abs(v)), pct: (v) => Math.round(v) + '%', int: (v) => Math.round(v).toLocaleString('en-US') };
  function tween(el, from, to, f, ms) {
    if (reduce() || from === to) { el.textContent = f(to); return; }
    const t0 = performance.now();
    el.dataset.animating = '1';
    const step = (t) => {
      const k = Math.min(1, (t - t0) / ms); const e = 1 - Math.pow(1 - k, 3);
      el.textContent = f(from + (to - from) * e);
      if (k < 1) requestAnimationFrame(step); else { el.textContent = f(to); delete el.dataset.animating; }
    };
    requestAnimationFrame(step);
    // If the page isn't drawing (window in the background), still finish on the real value.
    setTimeout(() => { if (el.dataset.animating) { el.textContent = f(to); delete el.dataset.animating; } }, ms + 250);
  }
  function countIn(root) {
    if (!root) return;
    $$('[data-count]', root).forEach((el) => { const v = parseFloat(el.dataset.count); if (Number.isFinite(v)) tween(el, 0, v, fmt[el.dataset.fmt] || fmt.int, 1100); });
  }
  // Deal Check: when a result number changes (you typed a new cost), glide from the old value to the new one.
  const last = new Map();
  const parseShown = (t) => {
    const m = String(t).trim().match(/^(-)?\$?(-)?([\d,]+(?:\.\d+)?)(%?)$/);
    if (!m) return null;
    return { v: (m[1] || m[2] ? -1 : 1) * parseFloat(m[3].replace(/,/g, '')), kind: m[4] ? 'pct' : /\$/.test(t) ? 'money' : 'int', dec: (m[3].split('.')[1] || '').length };
  };
  function animateResults() {
    $$('#tab-single .big').forEach((b) => {
      const lbl = $('.lbl', b); const val = $('.val', b);
      if (!lbl || !val || val.dataset.animating) return;
      const key = lbl.textContent.trim(); const now = parseShown(val.textContent);
      const prev = last.get(key);
      last.set(key, now);
      if (!now || !prev || prev.kind !== now.kind || prev.v === now.v) return;
      const f = now.kind === 'money' ? fmt.money : now.kind === 'pct' ? (v) => v.toFixed(now.dec) + '%' : fmt.int;
      tween(val, prev.v, now.v, f, 520);
      val.classList.remove('flash'); void val.offsetWidth; val.classList.add('flash');
    });
  }
  let rt = null;
  const single = $('#tab-single');
  if (single) new MutationObserver(() => { clearTimeout(rt); rt = setTimeout(animateResults, 0); }).observe(single, { childList: true, subtree: true });

  // ---------------- hero motion: mouse parallax + scroll ----------------
  const stage = $('#heroStage'); const scene = $('#heroScene');
  let mx = 0; let my = 0; let cx = 0; let cy = 0; let raf = 0; let sy = 0;
  function frame() {
    raf = 0;
    const home = $('#tab-home');
    if (!home || home.hidden || reduce()) return;
    cx += (mx - cx) * 0.08; cy += (my - cy) * 0.08;
    const vh = window.innerHeight || 800;
    const p = Math.min(1.4, sy / vh); // 0 at top, 1 after one screen
    if (scene) scene.style.transform = `translate3d(${cx * 18}px, ${cy * 14 - p * 60}px, 0) rotateX(${-8 + cy * -6 + p * 14}deg) rotateY(${-24 + cx * 16 + p * 70}deg) scale(${(window.innerWidth <= 640 ? 0.62 : 1) * (1 - p * 0.12)})`;
    $$('.float-card', stage).forEach((c) => {
      const d = parseFloat(c.dataset.depth) || 1;
      c.style.transform = `translate3d(${cx * 26 * d}px, ${cy * 20 * d - p * 90 * d}px, 0) rotateY(${cx * 6}deg) rotateX(${-cy * 6}deg)`;
      c.style.opacity = String(Math.max(0, 1 - p * 0.9));
    });
    const ghost = $('.hero-ghost'); if (ghost) ghost.style.transform = `translate3d(${-cx * 30}px, ${p * 120}px, 0)`;
    const copy = $('.hero-copy'); if (copy) { copy.style.transform = `translate3d(0, ${p * -40}px, 0)`; copy.style.opacity = String(Math.max(0, 1 - p * 1.1)); }
    // Scroll story progress
    const flow = $('#homeFlow'); const bar = $('#flowBar');
    if (flow && bar) {
      const r = flow.getBoundingClientRect();
      const k = Math.max(0, Math.min(1, (vh * 0.6 - r.top) / Math.max(1, r.height - vh * 0.3)));
      bar.style.transform = `scaleX(${k})`;
      $$('.flow-step', flow).forEach((s) => { const rr = s.getBoundingClientRect(); s.classList.toggle('lit', rr.top < vh * 0.62 && rr.bottom > vh * 0.2); });
    }
    if (Math.abs(mx - cx) > 0.001 || Math.abs(my - cy) > 0.001) raf = requestAnimationFrame(frame);
  }
  const kick = () => { if (!raf) raf = requestAnimationFrame(frame); };
  window.addEventListener('mousemove', (e) => { mx = (e.clientX / window.innerWidth) * 2 - 1; my = (e.clientY / window.innerHeight) * 2 - 1; kick(); }, { passive: true });
  window.addEventListener('scroll', () => { sy = window.scrollY || 0; kick(); }, { passive: true });
  document.addEventListener('apd:tab', () => { sy = window.scrollY || 0; kick(); });

  // ---------------- start ----------------
  (A.storeReady || Promise.resolve()).then(() => {
    renderHome(); syncNav(); kick();
    let t = null;
    document.addEventListener('apd:store', () => { clearTimeout(t); t = setTimeout(() => { if (!$('#tab-home').hidden) { renderHeroCards(); renderSpark(); renderStats(); } }, 300); });
  });
})();
