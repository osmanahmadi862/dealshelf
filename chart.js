// Small dependency-free SVG step chart for price history: prices you recorded (dots, each with its
// source and date) and prices from a connected source such as Keepa (lines).
(function () {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';

  function el(tag, attrs, parent) {
    const n = document.createElementNS(NS, tag);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  }

  const fmtMoney = (v) => (v == null ? 'no offer' : '$' + v.toFixed(2));
  const fmtDate = (ms) => new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: '2-digit' });

  // Value of a step series at time t (last point at or before t).
  function valueAt(points, t) {
    let v;
    for (let i = 0; i < points.length; i++) {
      if (points[i][0] > t) break;
      v = points[i][1];
    }
    return v === undefined ? undefined : v;
  }

  // series: [{ key, label, color, points: [[ms, value|null], ...] }]
  // refLines: [{ value, label }]
  function render(container, { series, days, refLines = [] }) {
    container.innerHTML = '';
    const now = Date.now();
    const t0 = now - days * 86400000;
    const visible = series
      .map((s) => {
        // Include the last point before the window so the line starts at the left edge.
        const pts = [];
        let before = null;
        for (const p of s.points) {
          if (p[0] < t0) before = p;
          else pts.push(p);
        }
        if (before) pts.unshift([t0, before[1]]);
        return { ...s, pts };
      })
      .filter((s) => s.pts.some((p) => p[1] != null));

    if (!visible.length) {
      container.innerHTML = '<p class="muted chart-empty">No prices in this period. Pick a longer range, or record the Amazon price again.</p>';
      return;
    }

    const W = Math.max(container.clientWidth || 640, 320);
    const H = 260;
    const m = { l: 56, r: 16, t: 12, b: 28 };
    const iw = W - m.l - m.r;
    const ih = H - m.t - m.b;

    let lo = Infinity, hi = -Infinity;
    for (const s of visible) for (const p of s.pts) if (p[1] != null) { lo = Math.min(lo, p[1]); hi = Math.max(hi, p[1]); }
    for (const r of refLines) if (r.value != null && isFinite(r.value)) { lo = Math.min(lo, r.value); hi = Math.max(hi, r.value); }
    const pad = (hi - lo) * 0.08 || hi * 0.1 || 1;
    lo = Math.max(0, lo - pad);
    hi = hi + pad;

    const x = (t) => m.l + ((t - t0) / (now - t0)) * iw;
    const y = (v) => m.t + (1 - (v - lo) / (hi - lo)) * ih;

    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', height: H, role: 'img', 'aria-label': 'Price history chart' }, container);

    // Grid + y labels (recessive)
    const ticks = 4;
    for (let i = 0; i <= ticks; i++) {
      const v = lo + ((hi - lo) * i) / ticks;
      const yy = y(v);
      el('line', { x1: m.l, x2: W - m.r, y1: yy, y2: yy, class: 'grid' }, svg);
      const tx = el('text', { x: m.l - 8, y: yy + 4, 'text-anchor': 'end', class: 'axis' }, svg);
      tx.textContent = '$' + v.toFixed(v >= 100 ? 0 : 2);
    }
    // x labels
    const xt = 5;
    for (let i = 0; i <= xt; i++) {
      const t = t0 + ((now - t0) * i) / xt;
      const tx = el('text', { x: x(t), y: H - 8, 'text-anchor': i === 0 ? 'start' : i === xt ? 'end' : 'middle', class: 'axis' }, svg);
      tx.textContent = fmtDate(t);
    }

    // Reference lines (e.g. break-even)
    for (const r of refLines) {
      if (r.value == null || !isFinite(r.value)) continue;
      const yy = y(r.value);
      el('line', { x1: m.l, x2: W - m.r, y1: yy, y2: yy, class: 'refline' }, svg);
      const tx = el('text', { x: W - m.r - 4, y: yy - 5, 'text-anchor': 'end', class: 'reflabel' }, svg);
      tx.textContent = `${r.label} $${r.value.toFixed(2)}`;
    }

    // Step lines, broken where there was no offer.
    for (const s of visible) {
      let d = '';
      let pen = false;
      for (let i = 0; i < s.pts.length; i++) {
        const [t, v] = s.pts[i];
        const tNext = i + 1 < s.pts.length ? s.pts[i + 1][0] : now;
        if (v == null) { pen = false; continue; }
        const X1 = x(t).toFixed(1), X2 = x(tNext).toFixed(1), Y = y(v).toFixed(1);
        d += pen ? `L${X1},${Y}H${X2}` : `M${X1},${Y}H${X2}`;
        pen = true;
      }
      el('path', { d, class: 'series-line', stroke: s.color }, svg);
    }

    // Each price you recorded is a dot, with its source and date on hover.
    for (const s of visible) {
      if (!s.markers) continue;
      for (const pt of s.points) {
        if (pt[0] < t0 || pt[1] == null) continue;
        const c = el('circle', { cx: x(pt[0]).toFixed(1), cy: y(pt[1]).toFixed(1), r: 4.5, fill: '#fff', stroke: s.color, 'stroke-width': 2.5, class: 'rec-dot' }, svg);
        const meta = pt[2] || {};
        el('title', {}, c).textContent = `${fmtMoney(pt[1])} · ${meta.srcLabel || s.label} · ${new Date(pt[0]).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}${meta.note ? ' · ' + meta.note : ''}`;
      }
    }

    // Hover layer: crosshair + tooltip listing every series at that date.
    const cross = el('line', { y1: m.t, y2: m.t + ih, class: 'crosshair', visibility: 'hidden' }, svg);
    const dots = visible.map((s) => el('circle', { r: 4, fill: s.color, class: 'hover-dot', visibility: 'hidden' }, svg));
    const hit = el('rect', { x: m.l, y: m.t, width: iw, height: ih, fill: 'transparent', tabindex: 0 }, svg);
    const tip = document.createElement('div');
    tip.className = 'chart-tip';
    tip.hidden = true;
    container.style.position = 'relative';
    container.appendChild(tip);

    function show(clientX) {
      const rect = svg.getBoundingClientRect();
      const px = ((clientX - rect.left) / rect.width) * W;
      const t = Math.min(now, Math.max(t0, t0 + ((px - m.l) / iw) * (now - t0)));
      const X = x(t);
      cross.setAttribute('x1', X);
      cross.setAttribute('x2', X);
      cross.setAttribute('visibility', 'visible');
      let rows = '';
      visible.forEach((s, i) => {
        const v = valueAt(s.pts, t);
        if (v != null) {
          dots[i].setAttribute('cx', X);
          dots[i].setAttribute('cy', y(v));
          dots[i].setAttribute('visibility', 'visible');
        } else dots[i].setAttribute('visibility', 'hidden');
        let when = '';
        if (s.markers && v !== undefined) {
          let last = null;
          for (const pt of s.points) { if (pt[0] > t) break; last = pt; }
          if (last) when = `<span class="tip-when">${(last[2] && last[2].srcLabel) || ''} ${fmtDate(last[0])}</span>`;
        }
        rows += `<div class="tip-row"><span class="swatch" style="background:${s.color}"></span>${s.label}<b>${v === undefined ? '—' : fmtMoney(v)}</b>${when}</div>`;
      });
      tip.innerHTML = `<div class="tip-date">${new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</div>${rows}`;
      tip.hidden = false;
      const left = (X / W) * rect.width;
      tip.style.left = (left > rect.width / 2 ? left - tip.offsetWidth - 12 : left + 12) + 'px';
      tip.style.top = '8px';
    }
    function hide() {
      cross.setAttribute('visibility', 'hidden');
      dots.forEach((d) => d.setAttribute('visibility', 'hidden'));
      tip.hidden = true;
    }
    hit.addEventListener('pointermove', (e) => show(e.clientX));
    hit.addEventListener('pointerleave', hide);
    hit.addEventListener('focus', () => show(svg.getBoundingClientRect().right - 20));
    hit.addEventListener('blur', hide);

    // Legend (always present for >= 2 series)
    const legend = document.createElement('div');
    legend.className = 'chart-legend';
    legend.innerHTML = visible.map((s) => `<span><i class="swatch" style="background:${s.color}"></i>${s.label}</span>`).join('') +
      (refLines.some((r) => r.value != null) ? '<span><i class="swatch dashed"></i>Your break-even</span>' : '');
    container.appendChild(legend);
  }

  window.PriceChart = { render };
})();
