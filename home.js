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
  // Hero products: only Amazon's own Best Sellers list, as you last collected it (Movers & Shakers and New Releases
  // are left out). The newest collected list wins; within it the lowest ranks come first, so #1 sits on top.
  // Nothing here is guessed: with no collected list the card says how to collect one.
  const isMainList = (b) => b && b.rank && !/movers|new-releases/i.test(b.url || '') && !/movers|new release/i.test(b.src || '');
  function heroProducts() {
    const list = (St().discover || []).filter((d) => isMainList(d.bestseller));
    if (!list.length) return [];
    const day = (d) => String(d.bestseller.at || '').slice(0, 10);
    const newest = list.reduce((m, d) => (day(d) > m ? day(d) : m), '');
    const today = list.filter((d) => day(d) === newest);
    // Prefer the list (category) that holds the newest #1; fall back to the lowest rank collected that day.
    today.sort((a, b) => a.bestseller.rank - b.bestseller.rank || String(b.bestseller.at).localeCompare(String(a.bestseller.at)));
    const cat = today[0].bestseller.category || null;
    return today.filter((d) => (d.bestseller.category || null) === cat && d.title).slice(0, 3)
      .map((d) => ({ asin: d.asin, title: d.title, image: d.image || null, price: d.price, rank: d.bestseller.rank, category: cat, at: d.bestseller.at }));
  }
  function agoShort(iso) {
    const s = (Date.now() - new Date(iso).getTime()) / 1000;
    if (!isFinite(s)) return '';
    if (s < 3600) return 'collected just now';
    if (s < 86400) return 'collected ' + Math.round(s / 3600) + ' h ago';
    const d = Math.round(s / 86400);
    return 'collected ' + d + (d === 1 ? ' day' : ' days') + ' ago';
  }
  A.heroProducts = heroProducts;
  function researchFin() {
    try { return (A.winnersData ? A.winnersData() : []).filter((r) => r.fin && r.fin.profit != null && r.fin.roi != null).sort((a, b) => b.fin.profit - a.fin.profit)[0] || null; } catch { return null; }
  }
  const short = (t, n) => (t.length > n ? t.slice(0, n - 1) + '…' : t);
  function renderHeroCards() {
    const box = $('#heroCards'); if (!box) return;
    const ps = heroProducts(); const f = researchFin();
    const stale = ps.length && (Date.now() - new Date(ps[0].at).getTime()) > 86400000;
    const cards = ps.map((p, i) => `<div class="float-card fc-prod fc-p${i}${i === 0 ? ' fc-top' : ''}" data-depth="${(0.9 + i * 0.35).toFixed(2)}" data-hasin="${esc(p.asin)}" role="button" tabindex="0" title="Open this product">
      ${p.image ? `<img src="${esc(p.image)}" alt="" referrerpolicy="no-referrer" loading="lazy">` : '<span class="fc-ph"></span>'}<div>${i === 0 ? `<div class="fc-badge">#${p.rank} Amazon Best Seller</div>` : ''}<div class="fc-title">${esc(short(p.title, 46))}</div>
      <div class="fc-meta">${p.price != null ? `<b>${money(p.price)}</b> · ` : ''}#${p.rank}${p.category ? ' in ' + esc(short(p.category, 22)) : ''}</div><div class="fc-src">${i === 0 ? esc(agoShort(p.at)) + (stale ? ' · collect today’s list to update' : '') : 'Amazon Best Sellers'}</div></div></div>`);
    if (f) {
      cards.push(`<div class="float-card fc-metric fc-m0" data-depth="1.4"><span class="fc-k">Profit / unit</span><b class="fc-v" data-count="${f.fin.profit}" data-fmt="money">${money(f.fin.profit)}</b><span class="fc-src">${esc(short(f.title || f.asin || 'Your deal', 28))}</span></div>`);
      cards.push(`<div class="float-card fc-metric fc-m1" data-depth="1.1"><span class="fc-k">ROI</span><b class="fc-v" data-count="${f.fin.roi}" data-fmt="pct">${Math.round(f.fin.roi)}%</b><span class="fc-src">from your Deal Check</span></div>`);
    } else {
      // No finished calculation yet: name the indicators, show no made-up numbers.
      cards.push('<div class="float-card fc-metric fc-m0" data-depth="1.4"><span class="fc-k">Profit · ROI · Margin</span><b class="fc-v fc-empty">From your real costs</b><span class="fc-src">Deal Check</span></div>');
      cards.push('<div class="float-card fc-metric fc-m1" data-depth="1.1"><span class="fc-k">Best Sellers Rank</span><b class="fc-v fc-empty">From pages you collect</b><span class="fc-src">Discover</span></div>');
    }
    if (!ps.length) cards.push('<div class="float-card fc-prod fc-p0 fc-ghost" data-depth="0.9"><span class="fc-ph"></span><div><div class="fc-badge">#1 Amazon Best Seller</div><div class="fc-title">Shows here once you collect today’s list</div><div class="fc-src">Open amazon.com/Best-Sellers in Edge → right-click → Collect this Amazon list</div></div></div>');
    box.innerHTML = cards.join('');
    $$('[data-hasin]', box).forEach((c) => {
      const open = () => { const r = A.discoverRow && A.discoverRow(c.dataset.hasin); if (A.openProductDetail) A.openProductDetail({ asin: c.dataset.hasin, title: r && r.title, image: r && r.image, brand: r && r.brand, category: r && r.category, from: 'discover' }); };
      c.addEventListener('click', open);
      c.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
    });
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
    if (I.done) countIn($('#heroCards'));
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

  // ---------------- hero motion: a scripted flight, landing and opening, then scroll-driven camera ----------------
  // Modelled on the reference: the page starts empty, the subject flies in from the far distance toward the camera,
  // lands, and only then does the copy appear. Plain CSS 3D driven from JS (no libraries); per-face lighting is
  // computed from each side's direction so the carton darkens and brightens as it turns.
  const stage = $('#heroStage'); const scene = $('#heroScene'); const s3d = $('#stage3d');
  const carton = $('#carton'); const product = $('#product'); const small = $('#smallBox'); const shadow = $('#floorShadow');
  const hero = $('#hero');
  const FACE_N = { fr: [0, 0, 1], bk: [0, 0, -1], lt: [-1, 0, 0], rt: [1, 0, 0], tp: [0, -1, 0], bt: [0, 1, 0] };
  const LIGHT = (() => { const v = [-0.45, -0.75, 0.55]; const l = Math.hypot(...v); return v.map((x) => x / l); })();
  const rad = (d) => (d * Math.PI) / 180;
  const rotX = (a) => { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, c, -s, 0, s, c]; };
  const rotY = (a) => { const c = Math.cos(a), s = Math.sin(a); return [c, 0, s, 0, 1, 0, -s, 0, c]; };
  const rotZ = (a) => { const c = Math.cos(a), s = Math.sin(a); return [c, -s, 0, s, c, 0, 0, 0, 1]; };
  const mul = (A, B) => { const o = []; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) o.push(A[i * 3] * B[j] + A[i * 3 + 1] * B[3 + j] + A[i * 3 + 2] * B[6 + j]); return o; };
  const apply = (M, v) => [M[0] * v[0] + M[1] * v[1] + M[2] * v[2], M[3] * v[0] + M[4] * v[1] + M[5] * v[2], M[6] * v[0] + M[7] * v[1] + M[8] * v[2]];
  // CSS applies rotateX then rotateY then rotateZ from the left, i.e. R = X·Y·Z.
  const rotOf = (rx, ry, rz) => mul(mul(rotX(rad(rx)), rotY(rad(ry))), rotZ(rad(rz || 0)));
  function light(box, R) {
    if (!box) return;
    for (const f of box.children) {
      const k = Object.keys(FACE_N).find((n) => f.classList.contains(n)); if (!k) continue;
      const n = apply(R, FACE_N[k]); const d = n[0] * LIGHT[0] + n[1] * LIGHT[1] + n[2] * LIGHT[2];
      f.style.filter = `brightness(${(0.58 + 0.62 * Math.max(0, d)).toFixed(3)})`;
    }
  }
  // Resting layout (scene units): the carton sits low, the product stands up out of it, a small box beside.
  const REST = { carton: [0, 95, 0], product: [0, -92, 0], small: [235, 118, 70] };
  const box3 = (el, x, y, z, rx, ry, rz, sx, sy) => { if (el) el.style.transform = `translate3d(${x}px,${y}px,${z}px) rotateX(${rx}deg) rotateY(${ry}deg) rotateZ(${rz}deg) scale3d(${sx || 1},${sy || 1},1)`; };
  const flaps = (open) => { // 0 closed .. 1 open
    const f = carton && carton.querySelector('.flap-f'); const b = carton && carton.querySelector('.flap-b');
    if (f) f.style.transform = `translateZ(85px) rotateX(${-90 - 150 * open}deg)`;
    if (b) b.style.transform = `translateZ(-85px) rotateX(${90 + 150 * open}deg)`;
  };
  const bez = (p0, p1, p2, p3, t) => { const u = 1 - t; return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3; };
  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  const ease = { out: (t) => 1 - Math.pow(1 - t, 3), inOut: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2), back: (t) => { const c = 1.6; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); } };
  const SCENE_RX = -10; const SCENE_RY = -26;
  const I = { t0: 0, raf: 0, done: false, last: null };
  const FLY = 1900; const LAND = 520; const OPEN = 850; const RISE = 950; const TOTAL = FLY + LAND + OPEN + 200;
  // The intro timeline, t in ms. Returns nothing; positions every element for that moment.
  function intro(t) {
    const R0 = rotOf(SCENE_RX, SCENE_RY, 0);
    // 1) flight: far top-left, tumbling, swoops toward the camera and brakes onto the floor
    const f = clamp01(t / FLY); const e = ease.inOut(f);
    // The path is drawn in camera space (left/up/far → toward the viewer → the floor), then turned into the
    // scene's rotated space so it reads the same from the camera.
    const RC = rotOf(SCENE_RX, SCENE_RY, 0); const RT = [RC[0], RC[3], RC[6], RC[1], RC[4], RC[7], RC[2], RC[5], RC[8]];
    const restCam = apply(RC, REST.carton);
    const cam = [bez(-1500, -700, 120, restCam[0], e), bez(-760, -560, -60, restCam[1], e), bez(-4200, -2000, 560, restCam[2], e)];
    let [x, y, z] = apply(RT, cam);
    const spin = Math.pow(1 - e, 1.6);
    let rx = 70 * spin + Math.sin(f * 9) * 10 * spin; let ry = -300 * spin; let rz = -40 * spin;
    let sx = 1; let sy = 1;
    // 2) landing: a short drop, squash and settle
    const l = clamp01((t - FLY) / LAND);
    if (t > FLY) { const b = Math.sin(l * Math.PI) * (1 - l); x = REST.carton[0]; y = REST.carton[1] - 16 * b; sy = 1 - 0.07 * Math.sin(l * Math.PI * 2) * (1 - l); sx = 1 + 0.04 * Math.sin(l * Math.PI * 2) * (1 - l); rx = ry = rz = 0; }
    if (carton) carton.style.opacity = '1';
    box3(carton, x, y, z, rx, ry, rz, sx, sy);
    light(carton, mul(R0, rotOf(rx, ry, rz)));
    // motion blur from speed, shadow from height above the floor
    if (I.last) { const v = Math.hypot(x - I.last[0], y - I.last[1], (z - I.last[2]) * 0.35); if (s3d) s3d.style.filter = v > 2 ? `blur(${Math.min(5, v * 0.09).toFixed(2)}px)` : ''; }
    I.last = [x, y, z];
    if (shadow) { const h = Math.max(0, REST.carton[1] - y); const near = clamp01(e * 1.4); shadow.style.opacity = (near * (0.25 + 0.75 * clamp01(1 - h / 500))).toFixed(3); shadow.style.transform = `translate3d(${x * 0.9}px, 0, ${z}px) rotateX(90deg) translateZ(-60px) scale(${(0.5 + 0.5 * clamp01(1 - h / 600)).toFixed(3)})`; }
    // 3) the flaps swing open, the product rises out of the carton, the small box slides in
    const o = ease.out(clamp01((t - FLY - LAND * 0.6) / OPEN));
    flaps(o);
    const r = ease.back(clamp01((t - FLY - LAND * 0.6 - OPEN * 0.35) / RISE));
    const py = REST.carton[1] + (REST.product[1] - REST.carton[1]) * r;
    if (product) { product.style.opacity = r > 0.02 ? '1' : '0'; box3(product, 0, py, 0, 0, -18 * (1 - r), 0); light(product, mul(R0, rotOf(0, -18 * (1 - r), 0))); }
    const sm = ease.out(clamp01((t - FLY - LAND) / 900));
    if (small) { small.style.opacity = sm > 0.01 ? '1' : '0'; box3(small, REST.small[0] + 260 * (1 - sm), REST.small[1], REST.small[2], 0, -28 - 60 * (1 - sm), 0); light(small, mul(R0, rotOf(0, -28 - 60 * (1 - sm), 0))); }
    if (t >= FLY + LAND * 0.4 && hero && !hero.classList.contains('landed')) land();
  }
  function land() { hero.classList.remove('pre'); hero.classList.add('landed'); countIn($('#heroCards')); }
  function finishIntro() {
    I.done = true; cancelAnimationFrame(I.raf); I.raf = 0;
    if (s3d) s3d.style.filter = '';
    intro(TOTAL + 1000);
    if (hero && !hero.classList.contains('landed')) land();
    kick();
  }
  function playIntro() {
    if (!hero || reduce()) { finishIntro(); return; }
    hero.classList.add('pre'); hero.classList.remove('landed');
    I.done = false; I.last = null; I.t0 = performance.now();
    const step = (now) => {
      const t = now - I.t0;
      intro(t);
      if (I.t0 === Infinity) return;
      if (t < TOTAL) I.raf = requestAnimationFrame(step); else finishIntro();
    };
    I.raf = requestAnimationFrame(step);
    // If the window isn't drawing (in the background), don't leave the page empty.
    setTimeout(() => { if (!I.done && I.t0 !== Infinity && performance.now() - I.t0 > TOTAL + 400) finishIntro(); }, TOTAL + 600);
  }
  A.replayHomeIntro = playIntro;
  // Draws one moment of the intro (used to check the animation frame by frame).
  A.homeIntroAt = (t) => { cancelAnimationFrame(I.raf); I.raf = 0; I.done = false; I.last = null; I.t0 = Infinity; hero.classList.add('pre'); hero.classList.remove('landed'); intro(t); };

  // After the landing: the camera follows the mouse a little and scroll turns the scene while the hero is pinned.
  let mx = 0; let my = 0; let cx = 0; let cy = 0; let raf = 0; let sy = 0;
  function frame() {
    raf = 0;
    const home = $('#tab-home');
    if (!home || home.hidden || !I.done) return;
    cx += (mx - cx) * 0.08; cy += (my - cy) * 0.08;
    const vh = window.innerHeight || 800;
    const pin = $('#heroPin');
    const span = pin ? Math.max(1, pin.offsetHeight - vh) : vh;
    const p = reduce() ? 0 : clamp01(sy / span); // 0 at the top, 1 when the pinned part has scrolled by
    const small2 = window.innerWidth <= 640 ? 0.62 : 1;
    const rx = SCENE_RX + cy * -5 + p * 14; const ry = SCENE_RY + cx * 12 + p * 62;
    if (scene) scene.style.transform = `translate3d(${cx * 16 - p * 260}px, ${cy * 12 - p * 20}px, ${p * 220}px) rotateX(${rx}deg) rotateY(${ry}deg) scale(${small2 * (1 + p * 0.12)})`;
    const R0 = rotOf(rx, ry, 0);
    light(carton, R0); light(product, R0); light(small, mul(R0, rotOf(0, -28, 0)));
    $$('.float-card', stage).forEach((c) => {
      const d = parseFloat(c.dataset.depth) || 1;
      c.style.transform = `translate3d(${cx * 24 * d + p * 140 * d * (c.classList.contains('fc-m0') || c.classList.contains('fc-m1') ? 1 : -1)}px, ${cy * 18 * d - p * 70 * d}px, 0)`;
      c.style.opacity = String(Math.max(0, 1 - p * 1.4));
    });
    const ghost = $('.hero-ghost'); if (ghost) ghost.style.transform = `translate3d(${-cx * 26 - p * 260}px, ${p * 40}px, 0)`;
    const copy = $('.hero-copy'); if (copy) { copy.style.transform = `translate3d(${-p * 120}px, ${-p * 30}px, 0)`; copy.style.opacity = String(Math.max(0, 1 - p * 1.6)); }
    const flow = $('#homeFlow'); const bar = $('#flowBar');
    if (flow && bar) {
      const r = flow.getBoundingClientRect();
      bar.style.transform = `scaleX(${clamp01((vh * 0.6 - r.top) / Math.max(1, r.height - vh * 0.3))})`;
      $$('.flow-step', flow).forEach((s) => { const rr = s.getBoundingClientRect(); s.classList.toggle('lit', rr.top < vh * 0.62 && rr.bottom > vh * 0.2); });
    }
    if (Math.abs(mx - cx) > 0.001 || Math.abs(my - cy) > 0.001) raf = requestAnimationFrame(frame);
  }
  const kick = () => { if (!raf) raf = requestAnimationFrame(frame); };
  window.addEventListener('mousemove', (e) => { mx = (e.clientX / window.innerWidth) * 2 - 1; my = (e.clientY / window.innerHeight) * 2 - 1; kick(); }, { passive: true });
  window.addEventListener('scroll', () => { sy = window.scrollY || 0; kick(); }, { passive: true });
  window.addEventListener('resize', kick, { passive: true });
  document.addEventListener('apd:tab', (e) => { sy = window.scrollY || 0; if (e.detail === 'home' && !I.done && !I.raf) finishIntro(); kick(); });

  // ---------------- start ----------------
  (A.storeReady || Promise.resolve()).then(() => {
    renderHome(); syncNav();
    // The flight plays when DealShelf opens on Home; returning to Home later shows the settled scene.
    if (!$('#tab-home').hidden) playIntro(); else finishIntro();
    let t = null;
    document.addEventListener('apd:store', () => { clearTimeout(t); t = setTimeout(() => { if (!$('#tab-home').hidden) { renderHeroCards(); renderSpark(); renderStats(); } }, 300); });
  });
})();
