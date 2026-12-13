// Market history chart: one metric at a time (price, Best Sellers Rank, list position, ratings…), drawn from
// dated readings only. Every point is a real reading with its source and date; nothing is interpolated or
// estimated. With one reading it shows that reading and says a trend needs more; with none it says so.
(function () {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const FMT = {
    money: (v) => '$' + Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    rank: (v) => '#' + Math.round(v).toLocaleString('en-US'),
    int: (v) => Math.round(v).toLocaleString('en-US'),
    rating: (v) => Number(v).toFixed(1) + '★',
  };
  const day = (t) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const el = (tag, attrs, parent) => { const n = document.createElementNS(NS, tag); for (const k in attrs) n.setAttribute(k, attrs[k]); if (parent) parent.appendChild(n); return n; };

  // Metrics from saved readings. obs: [{at, src, price, bsr, listRank, reviews, rating}], recorded: [{at, value, src}]
  function metricsFrom(obs, recorded) {
    const pts = (f) => (obs || []).filter((o) => o[f] != null && isFinite(Date.parse(o.at))).map((o) => ({ t: Date.parse(o.at), v: +o[f], src: o.src || 'Collected' }));
    const price = pts('price').concat((recorded || []).filter((h) => h.value != null && isFinite(Date.parse(h.at))).map((h) => ({ t: Date.parse(h.at), v: +h.value, src: h.srcLabel || 'Price you recorded' })));
    return [
      { key: 'price', label: 'Amazon price', fmt: 'money', points: price },
      { key: 'bsr', label: 'Best Sellers Rank', fmt: 'rank', invert: true, points: pts('bsr'), note: 'Lower is better' },
      { key: 'listRank', label: 'List position', fmt: 'rank', invert: true, points: pts('listRank'), note: 'Position on a Best Sellers list you collected' },
      { key: 'reviews', label: 'Ratings', fmt: 'int', points: pts('reviews') },
    ].map((m) => Object.assign(m, { points: m.points.sort((a, b) => a.t - b.t) }));
  }

  function draw(box, m, ref) {
    box.innerHTML = '';
    const f = FMT[m.fmt] || FMT.int;
    if (!m.points.length) { box.innerHTML = `<p class="hc-empty">No ${esc(m.label.toLowerCase())} readings saved yet.</p>`; return; }
    const W = Math.max(box.clientWidth || 600, 300); const H = 220; const mg = { l: 62, r: 18, t: 16, b: 30 };
    const iw = W - mg.l - mg.r; const ih = H - mg.t - mg.b;
    const P = m.points;
    let t0 = P[0].t; let t1 = P[P.length - 1].t;
    if (t1 - t0 < 864e5) { t0 -= 864e5 * 3; t1 += 864e5 * 3; }
    let lo = Math.min(...P.map((p) => p.v)); let hi = Math.max(...P.map((p) => p.v));
    const refOk = ref && m.key === 'price' && ref.value != null && isFinite(ref.value);
    if (refOk) { lo = Math.min(lo, ref.value); hi = Math.max(hi, ref.value); }
    const pad = (hi - lo) * 0.12 || Math.abs(hi) * 0.08 || 1; lo -= pad; hi += pad; if (m.fmt !== 'rank') lo = Math.max(0, lo);
    const x = (t) => mg.l + ((t - t0) / (t1 - t0)) * iw;
    const y = (v) => { const k = (v - lo) / (hi - lo); return mg.t + (m.invert ? k : 1 - k) * ih; };
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', height: H, role: 'img', 'aria-label': `${m.label} history` }, box);
    const defs = el('defs', {}, svg);
    const gid = 'hcg' + Math.random().toString(36).slice(2, 8);
    const g = el('linearGradient', { id: gid, x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
    el('stop', { offset: '0%', 'stop-color': 'var(--teal)', 'stop-opacity': 0.22 }, g); el('stop', { offset: '100%', 'stop-color': 'var(--teal)', 'stop-opacity': 0 }, g);
    for (let i = 0; i <= 4; i++) {
      const v = lo + ((hi - lo) * i) / 4; const yy = y(v);
      el('line', { x1: mg.l, x2: W - mg.r, y1: yy, y2: yy, class: 'hc-grid' }, svg);
      el('text', { x: mg.l - 10, y: yy + 4, 'text-anchor': 'end', class: 'hc-axis' }, svg).textContent = f(v);
    }
    [t0, (t0 + t1) / 2, t1].forEach((t, i) => { el('text', { x: x(t), y: H - 9, 'text-anchor': ['start', 'middle', 'end'][i], class: 'hc-axis' }, svg).textContent = day(t); });
    if (refOk) { const yy = y(ref.value); el('line', { x1: mg.l, x2: W - mg.r, y1: yy, y2: yy, class: 'hc-ref' }, svg); el('text', { x: W - mg.r - 4, y: yy - 6, 'text-anchor': 'end', class: 'hc-reflabel' }, svg).textContent = `${ref.label} ${f(ref.value)}`; }
    if (P.length > 1) {
      const d = P.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ');
      const base = mg.t + ih;
      el('path', { d: `${d} L${x(P[P.length - 1].t).toFixed(1)},${base} L${x(P[0].t).toFixed(1)},${base} Z`, fill: `url(#${gid})`, class: 'hc-area' }, svg);
      el('path', { d, class: 'hc-line', pathLength: 1 }, svg);
    }
    P.forEach((p) => { const c = el('circle', { cx: x(p.t).toFixed(1), cy: y(p.v).toFixed(1), r: P.length > 40 ? 2.5 : 4, class: 'hc-dot' }, svg); el('title', {}, c).textContent = `${f(p.v)} · ${p.src} · ${day(p.t)}`; });
    // hover: nearest reading
    const cross = el('line', { y1: mg.t, y2: mg.t + ih, class: 'hc-cross', visibility: 'hidden' }, svg);
    const ring = el('circle', { r: 7, class: 'hc-ring', visibility: 'hidden' }, svg);
    const hit = el('rect', { x: mg.l, y: mg.t, width: iw, height: ih, fill: 'transparent' }, svg);
    const tip = document.createElement('div'); tip.className = 'chart-tip'; tip.hidden = true; box.style.position = 'relative'; box.appendChild(tip);
    hit.addEventListener('pointermove', (e) => {
      const r = svg.getBoundingClientRect(); const px = ((e.clientX - r.left) / r.width) * W;
      let best = P[0]; for (const p of P) if (Math.abs(x(p.t) - px) < Math.abs(x(best.t) - px)) best = p;
      const X = x(best.t); const Y = y(best.v);
      cross.setAttribute('x1', X); cross.setAttribute('x2', X); cross.setAttribute('visibility', 'visible');
      ring.setAttribute('cx', X); ring.setAttribute('cy', Y); ring.setAttribute('visibility', 'visible');
      tip.innerHTML = `<div class="tip-date">${esc(day(best.t))}</div><div class="tip-row"><b>${esc(f(best.v))}</b></div><div class="tip-when">${esc(best.src)}</div>`;
      tip.hidden = false; const left = (X / W) * r.width;
      tip.style.left = (left > r.width / 2 ? left - tip.offsetWidth - 14 : left + 14) + 'px'; tip.style.top = '6px';
    });
    hit.addEventListener('pointerleave', () => { cross.setAttribute('visibility', 'hidden'); ring.setAttribute('visibility', 'hidden'); tip.hidden = true; });
  }

  // container gets tabs (only metrics that have readings) + summary + chart.
  function render(container, metrics, opts = {}) {
    const have = metrics.filter((m) => m.points.length);
    if (!have.length) { container.innerHTML = `<div class="hc-none">${opts.empty || 'No dated readings saved for this product yet.'}</div>`; return; }
    let cur = have.find((m) => m.key === container.dataset.metric) || have[0];
    const paint = () => {
      container.dataset.metric = cur.key;
      const f = FMT[cur.fmt] || FMT.int; const P = cur.points; const a = P[0]; const b = P[P.length - 1];
      const chg = P.length > 1 ? b.v - a.v : null;
      const better = chg == null || chg === 0 ? '' : (cur.invert ? chg < 0 : chg > 0) ? 'up' : 'down';
      const chgTxt = chg == null ? '' : cur.fmt === 'money' ? (chg > 0 ? '+' : '−') + f(Math.abs(chg)) : (chg > 0 ? '+' : '−') + Math.abs(Math.round(chg)).toLocaleString('en-US');
      container.innerHTML = `<div class="hc-tabs" role="tablist">${have.map((m) => `<button type="button" role="tab" data-hm="${m.key}" class="${m === cur ? 'active' : ''}">${esc(m.label)} <span>${m.points.length}</span></button>`).join('')}</div>
        <div class="hc-sum"><div><span class="hc-k">Latest</span><b>${esc(f(b.v))}</b><span class="hc-s">${esc(day(b.t))} · ${esc(b.src)}</span></div>
        ${P.length > 1 ? `<div><span class="hc-k">Change since ${esc(day(a.t))}</span><b class="hc-chg ${better}">${esc(chgTxt)}</b><span class="hc-s">${P.length} readings${cur.note ? ' · ' + esc(cur.note) : ''}</span></div>` : `<div><span class="hc-k">Trend</span><b class="hc-na">Needs a second reading</b><span class="hc-s">Collect or record it again on another day</span></div>`}
        <div><span class="hc-k">Range</span><b>${esc(f(Math.min(...P.map((p) => p.v))))} – ${esc(f(Math.max(...P.map((p) => p.v))))}</b><span class="hc-s">lowest – highest seen</span></div></div>
        <div class="hc-plot"></div>`;
      draw(container.querySelector('.hc-plot'), cur, opts.ref);
    };
    container.onclick = (e) => { const b = e.target.closest('[data-hm]'); if (!b) return; cur = have.find((m) => m.key === b.dataset.hm) || cur; paint(); };
    paint();
  }
  window.TrendChart = { render, metricsFrom };
})();
