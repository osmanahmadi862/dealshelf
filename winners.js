// Winning Products: every product saved in DealShelf in one place.
//   Candidates needing work: anything not fully verified, with what it still needs and one next step.
//   Verified ranked deals: confirmed match, pack counts checked, Amazon price, cost and Amazon fee recorded —
//   ranked by a score built only from recorded data (Core.winnerAssess). Unprofitable verified deals stay visible.
// Sources: supplier lists, scanned barcodes, retailer products sent by the extension, saved calculations,
// Amazon products checked in Deal Check, the Buy List and the Test Buy Tracker. Nothing is invented and
// DealShelf does not discover products on Amazon by itself.
(() => {
  'use strict';
  const A = window.APD;
  const Core = window.Core;
  const { $, esc, money, pctFmt, signCls, ago, badge } = A;
  const WN = { rows: [], dirty: true, shown: [] };
  const St = () => A.Store;

  const SOURCE = {
    scan: 'Scanned barcode', retail: 'Retailer (extension)', list: 'Supplier list', saved: 'Saved calculation',
    checked: 'Checked Amazon product', buy: 'Buy List', testbuy: 'Test Buy Tracker',
  };
  const retailOf = (id) => (St().retail || []).find((it) => it.id === id) || null;
  const buyOf = (asin) => {
    if (!asin) return null;
    const all = (St().buyList || []).filter((e) => e.asin === asin);
    return all.find((e) => e.status === 'ready') || all.find((e) => e.status === 'review') || all[0] || null;
  };
  const round2 = (v) => Math.round(v * 100) / 100;

  // ---------- gather every product ----------
  // Money for a verified row: fees and expenses (everything except the purchase cost), margin, break-even.
  function finOf(x) {
    const r = x.r; const n = r && r.now;
    if (!n || x.profit == null) return null;
    const buy = r.buyCost ? r.buyCost.value : x.buy;
    return { profit: n.profit, roi: n.roi, margin: n.margin, expenses: buy != null ? round2(n.fees + n.costs - buy) : null, breakEven: r.breakEven != null ? r.breakEven : null };
  }
  // Rows Product Finder already builds: supplier lists, retailer and scanned items, saved calculations, checked Amazon products.
  function finderRows() {
    const out = [];
    for (const { x, a } of (A.finderData ? A.finderData() : [])) {
      const it = x.kind === 'retail' ? retailOf(x.retailId) : null;
      const kind = it ? (it.origin === 'scan' ? 'scan' : 'retail') : x.kind;
      const m = it && it.match ? it.match : null;
      let packsOk = null; let packConflict = false;
      const issues = it && A.retailIssuesOf ? A.retailIssuesOf(it) : [];
      if (it) {
        if (x.matchStatus === 'confirmed') packsOk = Boolean(m && !m.packsAssumed && m.amazonPack > 0 && m.retailPack > 0);
        else packConflict = issues.some((i) => i.code === 'pack');
      } else if (x.kind === 'list') {
        packConflict = x.matchStatus !== 'confirmed' && x.pack > 0 && x.rowPack > 0 && x.pack !== x.rowPack;
        if (x.ov && x.ov.buyCost && x.ov.buyCost.match && x.ov.buyCost.match.packsAssumed) packsOk = false;
      } else if (x.kind === 'saved') {
        packsOk = !(x.ov && x.ov.buyCost && x.ov.buyCost.match && x.ov.buyCost.match.packsAssumed);
      }
      const p = x.p || null;
      const leads = it && x.matchStatus !== 'confirmed' ? (it.candidates || []).filter((c) => !c.rejectedAt && c.asin) : [];
      // A confirmed listing without a store price yet: its recorded Amazon price still counts.
      const ap = x.sell == null && x.asin && p ? Core.amazonPrice(p) : null;
      const sell = (x.r && x.r.sell) || (ap ? { value: ap.value, src: ap.source, at: ap.checkedAt } : null);
      out.push({
        kind, id: x.retailId || (x.list ? x.list.id + ':' + x.row.n : x.saved ? x.saved.id : x.asin), x, a, it,
        title: x.title || (it && it.title) || (p && p.title) || null, upc: x.upc || null, asin: x.asin || null,
        image: (p && p.image) || (it && it.image) || null, store: x.store || x.source || null,
        category: x.category || (it && it.category) || '', pack: x.pack || (m && m.amazonPack) || null,
        buyPack: x.rowPack || (m && m.retailPack) || (it && it.packCount) || null,
        buy: x.buy, sell: x.sell != null ? x.sell : ap ? ap.value : null, sellSrc: sell ? sell.src : null, sellAt: sell ? (sell.src === 'keepa' ? p && p.keepaLastUpdate : sell.at || sell.checkedAt) || null : null,
        buyAt: x.buyAt || null, feeMissing: x.feeMissing || issues.some((i) => i.code === 'fee'), matchStatus: x.matchStatus, packsOk, packConflict, leads, fin: finOf(x),
        updatedAt: [x.buyAt, sell && sell.at, it && (it.updatedAt || it.checkedAt || it.readAt)].filter(Boolean).sort().pop() || null,
        stock: Core.stockState(x.stock || (x.ov && x.ov.buyCost && x.ov.buyCost.parts && x.ov.buyCost.parts.stock) || null),
      });
    }
    return out;
  }
  // Buy List deals and test buys whose product isn't already listed from another source.
  function extraRows(have) {
    const out = [];
    const s = A.settings();
    for (const e of St().buyList || []) {
      if (!e.asin || have.has('asin:' + e.asin)) continue;
      have.add('asin:' + e.asin);
      const c = e.calc || {};
      const sell = c.sell ? { value: c.sell.value, src: c.sell.src, at: c.sell.at } : null;
      const matchStatus = e.supplier && e.supplier.matchConfirmed ? 'confirmed' : 'review';
      const feeMissing = c.mode === 'FBA' && c.feeSrc === 'missing';
      const a = Core.finderAssess({ matchStatus, asin: e.asin, sell, buy: c.buyCost, buyAt: e.supplierPrice && e.supplierPrice.checkedAt, feeMissing, profit: c.profit, roi: c.roi },
        { targetProfit: s.targetProfit, targetRoi: s.targetRoi, staleDays: s.staleDays, now: Date.now() });
      out.push({
        kind: 'buy', id: e.id, x: { asin: e.asin, buyAt: e.supplierPrice && e.supplierPrice.checkedAt }, a, it: null,
        title: (e.amazon && e.amazon.title) || (e.supplier && e.supplier.title) || null, upc: e.amazon && e.amazon.upc, asin: e.asin,
        image: e.amazon && e.amazon.image, store: e.supplier && e.supplier.store, category: '',
        pack: c.amazonPack || (e.amazon && e.amazon.packCount) || null, buyPack: e.supplier && e.supplier.packCount,
        buy: c.buyCost != null ? c.buyCost : null, sell: sell ? sell.value : null, sellSrc: sell ? sell.src : null, sellAt: sell ? sell.at : null,
        buyAt: e.supplierPrice && e.supplierPrice.checkedAt, feeMissing, matchStatus, packsOk: Boolean(e.checks && e.checks.pack), packConflict: false, leads: [],
        fin: c.profit != null ? { profit: c.profit, roi: c.roi, margin: c.margin, expenses: c.fees != null ? round2(c.fees + (c.otherCosts || 0)) : null, breakEven: c.breakEven } : null,
        updatedAt: e.updatedAt || c.calcAt || null, stock: Core.stockState(e.supplier && e.supplier.stock),
      });
    }
    for (const t of St().testBuys || []) {
      // An empty "New test buy" with nothing filled in isn't a product yet.
      const blank = !t.title || t.title === 'New test buy';
      if (!t.asin && blank && !t.supplier && !(+t.qty > 0) && !(+t.totalCost > 0)) continue;
      const k = t.asin ? 'asin:' + t.asin : 'test:' + t.id;
      if (have.has(k)) continue;
      have.add(k);
      const a = { tier: 'missing', missing: [], review: [], warnings: [], reasons: [] };
      out.push({
        kind: 'testbuy', id: t.id, x: { asin: t.asin }, a, it: null, title: blank ? (t.asin ? null : 'Test buy — no product linked yet') : t.title, upc: null, asin: t.asin || null, image: null,
        store: t.supplier || null, category: '', pack: null, buyPack: null,
        buy: +t.qty > 0 && +t.totalCost > 0 ? round2(t.totalCost / t.qty) : null, sell: null, sellSrc: null, sellAt: null, buyAt: null,
        feeMissing: true, matchStatus: t.asin ? 'review' : 'notfound', packsOk: null, packConflict: false, leads: [], fin: null,
        updatedAt: t.updatedAt || t.createdAt || null, stock: null,
      });
    }
    return out;
  }

  function build() {
    const s = A.settings();
    const opts = { targetProfit: s.targetProfit, targetRoi: s.targetRoi };
    const rows = finderRows();
    const keyOf = (r) => Core.winnerKey({ asin: r.asin, upc: r.upc, pack: r.buyPack || r.pack, kind: r.kind, id: r.id });
    rows.forEach((r) => { r.key = keyOf(r); });
    const have = new Set(rows.map((r) => r.key));
    rows.push(...extraRows(have).map((r) => Object.assign(r, { key: keyOf(r) })));
    const canon = (u) => (u ? Core.canonCode(u) : null);
    // An Amazon product you only checked, whose barcode belongs to an unmatched scan, retailer or supplier product,
    // is the same product: it shows there as a possible listing (not confirmed) instead of as a second entry.
    const unmatched = new Map();
    rows.forEach((r) => { const c = !r.asin && canon(r.upc); if (c) { if (!unmatched.has(c)) unmatched.set(c, []); unmatched.get(c).push(r); } });
    for (const r of rows) {
      if (r.kind !== 'checked') continue;
      const c = canon(r.upc);
      // Same barcode, or the retailer/scan product already lists this ASIN as a possible listing.
      const to = (c && unmatched.get(c)) || (() => { const l = rows.filter((o) => !o.asin && o.leads.some((x) => x.asin === r.asin)); return l.length ? l : null; })();
      if (!to) continue;
      to.forEach((o) => { if (!o.leads.some((l) => l.asin === r.asin)) o.leads.push({ asin: r.asin, src: 'saved-upc' }); });
      r.joinTo = to[0];
    }
    // A barcode whose pack count is unknown on one record joins the record with that barcode when only one pack size exists.
    const packsByCode = new Map();
    rows.forEach((r) => { const m = /^upc:(\d+)\|(\d+)$/.exec(r.key); if (m) { if (!packsByCode.has(m[1])) packsByCode.set(m[1], new Set()); packsByCode.get(m[1]).add(m[2]); } });
    rows.forEach((r) => { const m = /^upc:(\d+)\|\?$/.exec(r.key); const ps = m && packsByCode.get(m[1]); if (ps && ps.size === 1) r.key = 'upc:' + m[1] + '|' + [...ps][0]; });
    const byKey = new Map();
    const better = (r, prev) => {
      const rank = (q) => [q.verified ? 1 : 0, q.w.score == null ? -1 : q.w.score, q.fin ? q.fin.profit : -1e9, -q.plan.missing.length];
      const ra = rank(r); const rb = rank(prev);
      for (let i = 0; i < ra.length; i++) { if (ra[i] !== rb[i]) return ra[i] > rb[i]; }
      return false;
    };
    const absorb = (keep, drop) => { for (const s2 of drop.sources) keep.sources.add(s2); keep.others += 1 + drop.others; };
    for (const r of rows) {
      r.sources = new Set([SOURCE[r.kind]]);
      r.others = 0;
      const kp = r.x.p && !r.x.p.manualOnly ? r.x.p : null;
      const drops = kp && kp.salesRankDrops ? kp.salesRankDrops : {};
      r.demand = { monthly: kp && kp.monthlySold > 0 ? kp.monthlySold : null, drops30: drops.d30 > 0 ? drops.d30 : null, rank: kp && kp.salesRank && kp.salesRank.value != null ? kp.salesRank.value : null };
      r.elig = r.asin ? A.eligibility(r.asin).code : null;
      const be = buyOf(r.asin);
      r.buyStatus = be ? be.status : null;
      if (be) r.sources.add(SOURCE.buy);
      if (r.asin && (St().testBuys || []).some((t) => t.asin === r.asin)) r.sources.add(SOURCE.testbuy);
      r.w = Core.winnerAssess({
        assess: r.a, profit: r.fin ? r.fin.profit : null, roi: r.fin ? r.fin.roi : null, margin: r.fin ? r.fin.margin : null, demand: r.demand,
        offers: kp && typeof kp.offerCountNew === 'number' && kp.offerCountNew >= 0 ? kp.offerCountNew : null,
        stability: r.x.p ? Core.priceStability(r.x.p) : null, stock: r.stock, packsOk: r.packsOk, eligibility: r.elig || 'unchecked',
        ready: r.buyStatus === 'ready',
      }, opts);
      r.verified = r.w.eligible;
      r.plan = Core.winnerPlan({
        kind: r.kind, hasName: Boolean(r.title), asin: r.asin, leads: r.leads.length, matchStatus: r.matchStatus, packsOk: r.packsOk, packConflict: r.packConflict,
        buy: r.buy, sell: r.sell, sellSrc: r.sellSrc, feeMissing: r.feeMissing, verified: r.verified, profitable: r.w.profitable, eligibility: r.elig, buyStatus: r.buyStatus,
      });
      // Duplicates: one entry per product. The verified one wins, then the higher score, then the higher profit, then the most complete.
      const prev = byKey.get(r.key);
      if (!prev) { byKey.set(r.key, r); continue; }
      const keep = better(r, prev) ? r : prev;
      absorb(keep, keep === r ? prev : r);
      byKey.set(r.key, keep);
    }
    for (const r of rows) {
      if (!r.joinTo || byKey.get(r.key) !== r) continue;
      const to = byKey.get(r.joinTo.key);
      if (!to) continue;
      absorb(to, r);
      byKey.delete(r.key);
    }
    WN.rows = [...byKey.values()];
    WN.dirty = false;
    const fill = (sel, vals, all) => {
      const el = $(sel); const cur = el.value;
      el.innerHTML = `<option value="">${all}</option>` + vals.map((v) => `<option ${v === cur ? 'selected' : ''}>${esc(v)}</option>`).join('');
      if (cur && !vals.includes(cur)) el.value = '';
    };
    fill('#wcat', [...new Set(WN.rows.map((r) => r.category).filter(Boolean))].sort(), 'All categories');
    fill('#wsrc', Object.values(SOURCE).filter((v) => WN.rows.some((r) => r.sources.has(v))), 'All sources');
  }

  // ---------- filters (all start clear) ----------
  const num = (sel) => { const v = parseFloat($(sel).value); return Number.isFinite(v) ? v : null; };
  const FILTER_INPUTS = ['#wq', '#wcost', '#wprofit', '#wroi', '#wmargin'];
  const FILTER_SELECTS = ['#wsrc', '#wstatus', '#wcat', '#wmissing'];
  const filtersOn = () => FILTER_INPUTS.some((s) => $(s).value.trim() !== '') || FILTER_SELECTS.some((s) => $(s).value !== '');
  function filtered() {
    const q = $('#wq').value.trim().toLowerCase();
    const src = $('#wsrc').value; const st = $('#wstatus').value; const cat = $('#wcat').value; const miss = $('#wmissing').value;
    const maxCost = num('#wcost'); const minProfit = num('#wprofit'); const minRoi = num('#wroi'); const minMargin = num('#wmargin');
    return WN.rows.filter((r) => {
      if (q && ![r.title, r.asin, r.upc, r.store, r.x.brand].filter(Boolean).join(' ').toLowerCase().includes(q)) return false;
      if (src && !r.sources.has(src)) return false;
      if (st === 'work' && r.verified) return false;
      if (st === 'verified' && !r.verified) return false;
      if (st === 'profitable' && !(r.verified && r.w.profitable)) return false;
      if (st === 'unprofitable' && !(r.verified && !r.w.profitable)) return false;
      if (st === 'ready' && !r.w.ready) return false;
      if (cat && r.category !== cat) return false;
      if (miss === 'any' && !r.plan.missing.length) return false;
      if (miss && miss !== 'any' && !r.plan.missing.some((m) => m.startsWith(miss))) return false;
      if (maxCost != null && !(r.buy != null && r.buy <= maxCost)) return false;
      if (minProfit != null && !(r.fin && r.fin.profit >= minProfit)) return false;
      if (minRoi != null && !(r.fin && r.fin.roi != null && r.fin.roi * 100 >= minRoi)) return false;
      if (minMargin != null && !(r.fin && r.fin.margin != null && r.fin.margin * 100 >= minMargin)) return false;
      return true;
    });
  }
  function resetFilters() {
    FILTER_INPUTS.forEach((s) => { $(s).value = ''; });
    FILTER_SELECTS.forEach((s) => { $(s).value = ''; });
    render();
  }
  const SORT = {
    score: (r) => (r.w.score == null ? -1 : r.w.score),
    profit: (r) => (r.fin ? r.fin.profit : -1e9),
    roi: (r) => (r.fin && r.fin.roi != null ? r.fin.roi : -1e9),
    margin: (r) => (r.fin && r.fin.margin != null ? r.fin.margin : -1e9),
    updated: (r) => (r.updatedAt ? Date.parse(r.updatedAt) || 0 : 0),
  };

  // ---------- actions: each opens the existing workflow that fixes it ----------
  function openRetail(it) { A.setActiveRetail(it.id); A.switchTab('single'); const s = $('#verifySection'); if (s) s.scrollIntoView({ block: 'start' }); }
  function openBuyList(asin) { A.switchTab('buy'); const q = $('#buyQ'); if (q) { q.value = asin || ''; q.dispatchEvent(new Event('input', { bubbles: true })); } }
  function openProduct(r) {
    if (r.it) return openRetail(r.it);
    if (r.kind === 'buy') return openBuyList(r.asin);
    if (r.kind === 'testbuy' && !r.asin) { A.switchTab('single'); const i = $('#lookupInput'); if (i) i.focus(); return null; }
    if (r.kind === 'list' && !r.asin && A.finderLinkRow) return A.finderLinkRow(r.x);
    if (r.asin) return A.openDealCheck(r.asin, r.x.ov);
    return null;
  }
  function act(r) {
    const k = r.plan.next.key;
    if (k === 'buy' && r.kind !== 'buy' && r.kind !== 'testbuy') return A.finderToBuyList(r.x);
    if (k === 'buylist' || k === 'open') return openBuyList(r.asin);
    if (r.kind === 'list' && r.asin && (k === 'verify' || k === 'pack') && A.scanList) return A.scanList(r.x.list.id);
    return openProduct(r);
  }

  // ---------- rendering ----------
  const na = (t = 'Unknown') => `<span class="na">${esc(t)}</span>`;
  const LEAD = { upcitemdb: 'UPCitemdb lead', 'saved-upc': 'saved product with this UPC', keepa: 'Keepa lead' };
  function productCell(r, i) {
    const img = r.image ? `<img class="win-img" src="${esc(r.image)}" alt="" referrerpolicy="no-referrer" loading="lazy">` : '<div class="win-img noimg">No picture</div>';
    const name = r.title ? esc(r.title) : r.upc ? `Barcode ${esc(r.upc)}` : r.asin ? `Amazon listing ${esc(r.asin)}` : 'Unnamed product';
    const ids = [r.upc ? 'UPC ' + esc(r.upc) : '', r.asin ? `ASIN <a href="https://www.amazon.com/dp/${esc(r.asin)}" target="_blank" rel="noopener noreferrer">${esc(r.asin)} ↗</a>` : ''].filter(Boolean).join(' · ');
    const leads = r.leads.length ? `<div class="sub muted">Possible listing${r.leads.length > 1 ? 's' : ''}: ${r.leads.slice(0, 3).map((c) => `${esc(c.asin)} (${esc(LEAD[c.src] || 'added by you')})`).join(', ')} — not confirmed</div>` : '';
    return `<div class="win-prod">${img}<div class="win-prod-text"><button type="button" class="linklike win-name" data-wopen="${i}" title="Open this product">${name}</button>
      <div class="sub muted">${ids || 'No UPC or ASIN yet'}</div>${leads}
      <div class="sub">${[...r.sources].map((s) => `<span class="win-src">${esc(s)}</span>`).join(' ')}${r.others ? ` <span class="muted">${r.others + 1} records combined</span>` : ''}</div>
      <button type="button" class="ghost small" data-wdetail="${i}">Details · where to buy · brand</button></div></div>`;
  }
  function candStatus(r) {
    if (r.matchStatus === 'notmatch') return 'Not a match';
    if (!r.asin && r.leads.length) return 'Possible listing — not confirmed';
    if (!r.asin) return r.title ? 'No Amazon listing yet' : 'Not identified';
    if (r.matchStatus !== 'confirmed') return r.kind === 'testbuy' ? 'Test buy — no deal check yet' : 'Match not confirmed';
    if (r.packConflict || r.packsOk === false) return 'Pack size not checked';
    if (r.plan.missing.length) return 'Missing information';
    return r.a.warnings && r.a.warnings.length ? 'Prices to recheck' : 'Needs a deal check';
  }
  function candidatesTable(list) {
    if (!list.length) return '';
    return `<section class="card win-section"><div class="card-head"><div><h2>Candidates needing work <span class="count">${list.length}</span></h2>
      <p class="muted small">Not verified yet, so no score. Each one shows what’s missing; its button is the next step.</p></div></div>
      <div class="table-wrap"><table class="data win-table"><thead><tr><th>Product</th><th class="num">Purchase price</th><th class="num">Amazon price</th><th>Missing information</th><th>Status</th><th></th></tr></thead><tbody>
      ${list.map((r) => { const i = WN.shown.indexOf(r); return `<tr>
        <td>${productCell(r, i)}</td>
        <td class="num">${r.buy != null ? `<b>${money(r.buy)}</b>${r.store ? `<span class="sub">${esc(r.store)}</span>` : ''}` : na('Not recorded')}</td>
        <td class="num">${r.sell != null ? `<b>${money(r.sell)}</b><span class="sub">${badge(r.sellSrc || 'manual')}</span>` : na('Not recorded')}</td>
        <td>${r.plan.missing.length ? `<ul class="win-miss">${r.plan.missing.map((m) => `<li>${esc(m)}</li>`).join('')}</ul>` : (r.a.warnings || []).map((w) => `<div class="small warn-text">${esc(w)}</div>`).join('') || '<span class="muted small">—</span>'}</td>
        <td><span class="vpill v-uncertain">${esc(candStatus(r))}</span></td>
        <td class="acts"><button type="button" class="primary" data-wact="${i}">${esc(r.plan.next.label)}</button></td>
      </tr>`; }).join('')}</tbody></table></div></section>`;
  }
  const PN = { profit: ['Profit', 25], roi: ['ROI', 20], margin: ['Margin', 10], freshness: ['Fresh prices', 10], stock: ['Supplier stock', 5], demand: ['Demand', 15], competition: ['Competition', 10], stability: ['Price stability', 5] };
  function scoreCell(r) {
    const w = r.w;
    const cls = w.score >= 70 ? '' : w.score >= 45 ? 'mid' : 'low';
    return `<div class="win-score ${cls}" title="Winning score out of 100">${w.score}</div><details class="why-score"><summary>Why</summary>
      <ul>${Object.entries(w.parts).map(([k, v]) => `<li>${esc(PN[k] ? PN[k][0] : k)}: <b>${v}</b>/${PN[k] ? PN[k][1] : '?'}</li>`).join('')}</ul>
      ${w.reasons.length ? `<div class="small"><b>Recorded:</b> ${w.reasons.map(esc).join(' · ')}</div>` : ''}
      ${w.unknown.length ? `<div class="small muted"><b>Unknown, scored 0:</b> ${w.unknown.map(esc).join(' · ')}</div>` : ''}</details>`;
  }
  function freshCell(r) {
    const warn = r.a.warnings || [];
    if (warn.length) return `<span class="sub neg">Prices: recheck</span>${warn.map((w) => `<span class="sub">${esc(w)}</span>`).join('')}`;
    const at = [r.sellAt, r.buyAt].filter(Boolean).sort()[0];
    return at ? `<span class="sub">Prices checked ${esc(ago(at))}</span>` : '<span class="sub na">Price dates unknown</span>';
  }
  function packText(r) {
    if (r.pack && r.buyPack) return `${esc(r.pack)}-pack<span class="sub">${r.pack === r.buyPack ? 'same as bought' : `bought as ${esc(r.buyPack)}`}</span>`;
    return r.pack ? `${esc(r.pack)}-pack` : '<span class="small">Checked</span>';
  }
  const eligText = (r) => (r.elig === 'eligible' ? '<span class="pos small">Can sell</span>' : r.elig === 'restricted' ? '<span class="neg small">Restricted</span>' : '<span class="na">Not checked</span>');
  function verifiedTable(list, anyShown) {
    if (!list.length) {
      return `<section class="card win-section"><div class="card-head"><div><h2>Verified ranked deals <span class="count">0</span></h2></div></div>
        <p class="muted small">${anyShown ? 'None of the products shown is verified yet. A verified deal needs a confirmed Amazon match, checked pack counts, the Amazon price, your purchase cost and the Amazon fee. The candidates below show what each one is missing.' : 'No verified deals in this view.'}</p></section>`;
    }
    return `<section class="card win-section"><div class="card-head"><div><h2>Verified ranked deals <span class="count">${list.length}</span></h2>
      <p class="muted small">Every number recorded and checked. Unprofitable ones stay listed so you know not to buy them.</p></div></div>
      <div class="table-wrap"><table class="data win-table win-verified"><thead><tr><th>#</th><th>Product</th><th class="num">Cost · Amazon</th><th class="num">Fees &amp; expenses</th><th class="num">Net profit</th><th class="num">ROI · margin</th><th class="num">Break-even</th><th>Pack</th><th>Score</th><th>Eligibility · prices</th><th>Status</th><th></th></tr></thead><tbody>
      ${list.map((r, n) => {
        const f = r.fin; const i = WN.shown.indexOf(r);
        const stCls = r.w.ready ? 'v-confirmed' : !r.w.profitable || r.elig === 'restricted' ? 'v-different' : 'v-uncertain';
        return `<tr class="${r.w.profitable ? '' : 'win-loss'}">
          <td class="rank">${n + 1}</td>
          <td>${productCell(r, i)}${r.store ? `<div class="sub">Buy at ${esc(r.store)}</div>` : ''}</td>
          <td class="num"><span class="sub">cost</span><b>${money(r.buy)}</b><span class="sub">Amazon</span><b>${money(r.sell)}</b> ${badge(r.sellSrc || 'manual')}</td>
          <td class="num">${f.expenses != null ? money(f.expenses) : na()}</td>
          <td class="num"><b class="${signCls(f.profit)}">${money(f.profit)}</b></td>
          <td class="num">${f.roi != null ? pctFmt(f.roi) : na()}<span class="sub">${f.margin != null ? pctFmt(f.margin) + ' margin' : ''}</span></td>
          <td class="num">${f.breakEven != null ? money(f.breakEven) : na()}</td>
          <td>${packText(r)}</td>
          <td class="score-cell">${scoreCell(r)}</td>
          <td>${eligText(r)}${freshCell(r)}</td>
          <td><span class="vpill ${stCls}">${esc(r.w.status)}</span>${r.w.flags.filter((x) => x.code !== 'eligibility' && x.code !== 'stale').map((x) => `<span class="sub warn-text">${esc(x.text)}</span>`).join('')}</td>
          <td class="acts"><button type="button" class="primary" data-wact="${i}">${esc(r.plan.next.label)}</button></td>
        </tr>`;
      }).join('')}</tbody></table></div></section>`;
  }

  function render() {
    if (!A.Store || !$('#tab-winners')) return;
    if (WN.dirty) build();
    const all = WN.rows;
    const verified = all.filter((r) => r.verified);
    const counts = { all: all.length, work: all.length - verified.length, verified: verified.length, profitable: verified.filter((r) => r.w.profitable).length, ready: verified.filter((r) => r.w.ready).length };
    const st = $('#wstatus').value;
    const chip = (key, n, label, cls = '') => `<button type="button" class="win-count ${cls} ${st === key ? 'active' : ''}" data-wchip="${key}"><b>${n}</b><span>${label}</span></button>`;
    $('#winCounts').innerHTML = chip('', counts.all, 'Total products') + chip('work', counts.work, 'Candidates needing work', 'flag') + chip('verified', counts.verified, 'Verified deals') +
      chip('profitable', counts.profitable, 'Profitable verified', 'good') + chip('ready', counts.ready, 'Ready to buy', 'good');
    const list = filtered();
    const f = SORT[$('#wsort').value] || SORT.profit;
    const ver = list.filter((r) => r.verified).sort((a, b) => f(b) - f(a) || SORT.score(b) - SORT.score(a));
    const cand = list.filter((r) => !r.verified).sort((a, b) => a.plan.missing.length - b.plan.missing.length || SORT.updated(b) - SORT.updated(a));
    WN.shown = ver.concat(cand);
    $('#winShown').textContent = `Showing ${WN.shown.length} of ${all.length} product${all.length === 1 ? '' : 's'}`;
    $('#winReset').disabled = !filtersOn();
    if (!all.length) {
      $('#winBody').innerHTML = `<section class="card win-empty"><h3>No products saved in DealShelf yet</h3>
        <p>This page lists everything you add: scanned barcodes, supplier lists, retailer products sent by the Edge extension, Amazon products you check, saved calculations, Buy List deals and test buys. DealShelf doesn’t search Amazon for products by itself.</p>
        <div class="win-empty-acts"><button type="button" class="primary" data-wgo="scan">Scan a barcode</button><button type="button" class="primary" data-wgo="import">Import a supplier list</button></div></section>`;
      return;
    }
    if (!WN.shown.length) {
      $('#winBody').innerHTML = `<section class="card win-empty"><h3>Your filters hide all ${all.length} product${all.length === 1 ? '' : 's'}</h3>
        <p>Your products are still saved. The filters above don’t match any of them.</p><div class="win-empty-acts"><button type="button" class="primary" data-wreset>Reset filters</button></div></section>`;
      return;
    }
    $('#winBody').innerHTML = verifiedTable(ver, WN.shown.length) + candidatesTable(cand);
  }

  // ---------- events ----------
  $('#winBody').addEventListener('click', (e) => {
    if (e.target.closest('[data-wreset]')) return resetFilters();
    const go = e.target.closest('[data-wgo]');
    if (go) {
      if (go.dataset.wgo === 'scan') { A.switchTab('single'); const b = $('#startBarcodeScan'); if (b) b.click(); }
      else A.switchTab('import');
      return null;
    }
    const det = e.target.closest('[data-wdetail]');
    if (det) {
      const r = WN.shown[+det.dataset.wdetail];
      return r && A.openProductDetail ? A.openProductDetail({ asin: r.asin, upc: r.upc, title: r.title, image: r.image, category: r.category, brand: r.x.brand || (r.it && r.it.brand) || null, key: r.key, from: 'research' }) : null;
    }
    const a = e.target.closest('[data-wact]'); const o = e.target.closest('[data-wopen]');
    const r = WN.shown[+((a && a.dataset.wact) || (o && o.dataset.wopen))];
    if (!r) return null;
    WN.dirty = true;
    return a ? act(r) : openProduct(r);
  });
  $('#winCounts').addEventListener('click', (e) => {
    const c = e.target.closest('[data-wchip]');
    if (!c) return;
    $('#wstatus').value = c.dataset.wchip;
    render();
  });
  $('#winReset').addEventListener('click', resetFilters);
  FILTER_INPUTS.forEach((s) => $(s).addEventListener('input', render));
  FILTER_SELECTS.concat(['#wsort']).forEach((s) => $(s).addEventListener('change', render));
  $('#winRefresh').addEventListener('click', () => { WN.dirty = true; render(); A.showBanner('My Research recalculated from your latest data.'); });
  // Anything saved anywhere (a scan, a price, a fee, a match, the Buy List) updates this page.
  let tm = null;
  const refresh = () => { WN.dirty = true; if ($('#tab-winners').hidden) return; clearTimeout(tm); tm = setTimeout(render, 150); };
  document.addEventListener('apd:tab', (e) => { if (e.detail === 'winners') { WN.dirty = true; render(); } });
  ['apd:store', 'apd:settings', 'apd:eligibility'].forEach((ev) => document.addEventListener(ev, refresh));
  A.winnersData = () => { if (WN.dirty) build(); return WN.rows; };
})();
