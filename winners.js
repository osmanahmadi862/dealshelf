// Winning Products: ranks your products by verified profit, ROI, demand evidence, competition, price
// stability, stock and data completeness (Core.winnerAssess). Uses the same rows and checks as Product
// Finder: your supplier lists, retailer and scanned items, saved calculations and Keepa data when connected.
// A product gets a score only when its profit can be verified; anything unknown scores 0 and is listed.
(() => {
  'use strict';
  const A = window.APD;
  const Core = window.Core;
  const { $, esc, money, pctFmt, signCls, fmtTime, badge } = A;
  const PHONE = Boolean(window.DEALSHELF_PHONE);
  const WN = { rows: [], dirty: true };

  // One entry per Amazon product: its best-scoring source (the others are counted).
  function build() {
    const s = A.settings();
    const opts = { targetProfit: s.targetProfit, targetRoi: s.targetRoi };
    const data = A.finderData ? A.finderData() : [];
    const byKey = new Map();
    for (const { x, a } of data) {
      if (a.tier === 'notmatch') continue;
      const p = x.p || null;
      const kp = p && !p.manualOnly ? p : null;
      const drops = kp && kp.salesRankDrops ? kp.salesRankDrops : {};
      const demand = { monthly: kp && kp.monthlySold > 0 ? kp.monthlySold : null, drops30: drops.d30 > 0 ? drops.d30 : null, rank: kp && kp.salesRank && kp.salesRank.value != null ? kp.salesRank.value : null };
      const parts = x.ov && x.ov.buyCost && x.ov.buyCost.parts;
      const stock = Core.stockState(x.stock || (parts && parts.stock) || null);
      const w = Core.winnerAssess({
        assess: a, profit: x.profit, roi: x.roi, demand,
        offers: kp && typeof kp.offerCountNew === 'number' && kp.offerCountNew >= 0 ? kp.offerCountNew : null,
        stability: p ? Core.priceStability(p) : null, stock,
      }, opts);
      // Packs assumed after an automatic UPC match: flag it before buying.
      if (x.ov && x.ov.buyCost && x.ov.buyCost.match && x.ov.buyCost.match.packsAssumed) {
        w.flags.push({ code: 'packs', text: 'Matched by UPC — pack counts not checked yet', blocking: true });
        if (/^(Recommended|Promising)/.test(w.status)) w.status = 'Promising — fix flags first';
      }
      const sales = p ? Core.salesEstimate(p) : null;
      const e = { x, a, w, stock, demand, sales, key: x.asin || x.upc || x.retailId || Math.random().toString(36), others: 0 };
      const prev = byKey.get(e.key);
      if (!prev) byKey.set(e.key, e);
      else {
        const better = (e.w.score || -1) > (prev.w.score || -1) || (e.w.score === prev.w.score && (e.x.profit || -1e9) > (prev.x.profit || -1e9));
        const keep = better ? e : prev;
        keep.others = prev.others + 1 + (better ? 0 : e.others);
        byKey.set(e.key, keep);
      }
    }
    WN.rows = [...byKey.values()];
    WN.dirty = false;
    const fill = (sel, vals) => {
      const el = $(sel); const cur = el.value;
      el.innerHTML = '<option value="">All</option>' + vals.map((v) => `<option ${v === cur ? 'selected' : ''}>${esc(v)}</option>`).join('');
    };
    fill('#wcat', [...new Set(WN.rows.map((r) => r.x.category).filter(Boolean))].sort());
    fill('#wsrc', [...new Set(WN.rows.map((r) => r.x.store || r.x.source).filter(Boolean))].sort());
  }

  const n = (sel) => { const v = parseFloat($(sel).value); return Number.isFinite(v) ? v : null; };
  function filtered() {
    const q = $('#wq').value.trim().toLowerCase();
    const show = $('#wshow').value;
    const minScore = n('#wscore'); const minProfit = n('#wprofit'); const minRoi = n('#wroi');
    const cat = $('#wcat').value; const src = $('#wsrc').value;
    const needDemand = $('#wdemand').checked; const noFlags = $('#wnoflags').checked;
    return WN.rows.filter((r) => {
      if (show !== 'all' && !r.w.eligible) return false;
      if (show === 'recommended' && r.w.status !== 'Recommended') return false;
      if (q && ![r.x.title, r.x.brand, r.x.asin, r.x.upc, r.x.store].filter(Boolean).join(' ').toLowerCase().includes(q)) return false;
      if (minScore != null && !(r.w.score >= minScore)) return false;
      if (minProfit != null && !(r.x.profit >= minProfit)) return false;
      if (minRoi != null && !(r.x.roi * 100 >= minRoi)) return false;
      if (cat && r.x.category !== cat) return false;
      if (src && (r.x.store || r.x.source) !== src) return false;
      if (needDemand && !(r.demand.monthly || r.demand.drops30)) return false;
      if (noFlags && r.w.flags.length) return false;
      return true;
    });
  }
  const demandOf = (r) => r.demand.monthly || r.demand.drops30 || 0;
  const SORT = {
    score: (r) => (r.w.score == null ? -1 : r.w.score),
    profit: (r) => (r.x.profit == null ? -1e9 : r.x.profit),
    roi: (r) => (r.x.roi == null ? -1e9 : r.x.roi),
    demand: (r) => demandOf(r),
    total: (r) => (r.x.profit != null && demandOf(r) ? r.x.profit * demandOf(r) : -1e9),
  };

  function sourcesLine() {
    const keepaOn = !PHONE && A.canKeepa();
    const parts = [
      `Profit, ROI and stock: ${badge('csv')} supplier lists, ${badge('page')} retailer pages, ${badge('manual')} what you enter`,
      keepaOn ? `Demand, sellers and price history: ${badge('keepa')} connected` : `<span class="warn-inline">Demand, sellers and price history need Keepa${PHONE ? ' (computer version)' : ' — connect it in Settings'}; without it they show as unknown and nothing is guessed.</span>`,
    ];
    return parts.join(' · ');
  }

  function card(r, i) {
    const { x, w } = r;
    const p = x.p || {};
    const sc = w.score;
    const scCls = sc == null ? 'low' : sc >= 70 ? '' : sc >= 45 ? 'mid' : 'low';
    const statusCls = w.status === 'Recommended' ? 'v-confirmed' : w.eligible && !/Not profitable|Below/.test(w.status) ? 'v-uncertain' : 'v-different';
    const s30 = r.sales && r.sales.periods.month.units;
    const metrics = [
      ['Profit', x.profit != null ? `<b class="${signCls(x.profit)}">${money(x.profit)}</b>` : '—'],
      ['ROI', x.roi != null ? `<b>${pctFmt(x.roi)}</b>` : '—'],
      ['Amazon', x.sell != null ? money(x.sell) : '—'],
      ['Cost', x.buy != null ? money(x.buy) : '—'],
      ['Sold / month', s30 && s30.value != null ? `${s30.min ? '≥' : ''}${Number(s30.value).toLocaleString('en-US')} <span class="kind-${s30.kind}">${esc(s30.kind)}</span>` : '<span class="na">unknown</span>'],
      ['Sellers', typeof p.offerCountNew === 'number' && !p.manualOnly ? esc(p.offerCountNew) : '<span class="na">unknown</span>'],
      ['Stock', r.stock ? esc(r.stock) : '<span class="na">unknown</span>'],
    ].map(([k, v]) => `<span>${k} ${v}</span>`).join('');
    const PN = { profit: 'Profit /25', roi: 'ROI /20', demand: 'Demand /20', competition: 'Competition /10', stability: 'Stability /10', stock: 'Stock /5', completeness: 'Data /10' };
    const partsHtml = w.eligible ? `<div class="win-parts">${Object.entries(w.parts).map(([k, v]) => `<span>${esc(PN[k] || k)}: <b>${v}</b></span>`).join('')}</div>` : '';
    const packs = w.flags.some((f) => f.code === 'packs');
    const canBuy = r.a.canBuy && r.stock !== 'Out of stock' && !packs;
    const img = p.image ? `<img class="win-img" src="${esc(p.image)}" alt="" referrerpolicy="no-referrer" loading="lazy">` : '<div class="win-img"></div>';
    const head = `<h3>${esc(x.title || p.title || x.asin || 'Untitled product')}</h3>
      <div class="small muted">${x.asin ? 'ASIN ' + esc(x.asin) : 'No Amazon match yet'}${x.upc ? ' · UPC ' + esc(x.upc) : ''} · ${esc(x.store || x.source || '')}${r.others ? ` · ${r.others} other source${r.others === 1 ? '' : 's'}` : ''}${x.buyAt ? ' · cost ' + esc(x.buyVerb || 'checked') + ' ' + esc(fmtTime(x.buyAt)) : ''}</div>
      <div class="verdict-line"><span class="vpill ${statusCls}">${esc(w.status)}</span></div>`;
    if (!w.eligible) {
      return `<article class="win-card insufficient">${img}<div class="win-body">${head}
        <div class="small"><b>Not enough data to score:</b> ${w.insufficient.map(esc).join(' · ')}</div></div>
        <div class="win-actions">${x.asin ? `<button type="button" data-wdeal="${i}">Open Deal Check</button>` : x.kind === 'retail' ? `<button type="button" data-wfix="${i}">Find Amazon match</button>` : ''}</div></article>`;
    }
    return `<article class="win-card">
      <div class="win-score ${scCls}" title="Score out of 100">${sc}</div>${img}
      <div class="win-body">${head}
        <div class="win-metrics">${metrics}</div>
        ${w.reasons.length ? `<ul class="win-reasons">${w.reasons.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}
        ${w.flags.length ? `<ul class="win-flags">${w.flags.map((f) => `<li>${esc(f.text)}</li>`).join('')}</ul>` : ''}
        ${partsHtml}
      </div>
      <div class="win-actions">
        <button type="button" data-wdeal="${i}">Open Deal Check</button>
        <button type="button" class="primary" data-wbuy="${i}" ${canBuy ? '' : `disabled title="${packs ? 'Check the pack counts first (Open Deal Check → scan result)' : 'Only verified products that aren’t out of stock can be added'}"`}>Add verified product to Buy List</button>
      </div></article>`;
  }

  function render() {
    if (!A.Store || !$('#tab-winners')) return;
    if (WN.dirty) build();
    $('#winSources').innerHTML = sourcesLine();
    const list = filtered();
    const key = $('#wsort').value || 'score';
    const f = SORT[key] || SORT.score;
    list.sort((a, b) => (b.w.eligible - a.w.eligible) || f(b) - f(a));
    WN.shown = list;
    const scored = WN.rows.filter((r) => r.w.eligible);
    const rec = scored.filter((r) => r.w.status === 'Recommended').length;
    const noData = WN.rows.length - scored.length;
    $('#winSummary').innerHTML = WN.rows.length
      ? `<b>${scored.length}</b> scored · <b>${rec}</b> recommended · <b>${noData}</b> without enough data to score${list.length !== WN.rows.length ? ` · showing ${list.length}` : ''}`
      : '';
    if (!WN.rows.length) {
      $('#winList').innerHTML = `<div class="win-empty"><b>No products yet.</b><br>Import a supplier list (Product Finder), scan or type a barcode in Deal Check, or check an Amazon product. Products appear here once they have a confirmed match and a cost.</div>`;
      return;
    }
    if (!list.length) {
      $('#winList').innerHTML = `<div class="win-empty">${scored.length ? 'No products match these filters.' : `<b>No product can be scored yet.</b> A score needs a confirmed Amazon match, an Amazon price, a cost and the Amazon fee. Choose “Also products without enough data” to see what each one is missing.`}</div>`;
      return;
    }
    let rank = 0;
    $('#winList').innerHTML = list.slice(0, 200).map((r, i) => {
      if (r.w.eligible) rank++;
      return card(r, i).replace('<article class="win-card">', `<article class="win-card"><div class="win-rank">#${rank}</div>`).replace('<div class="win-score', '<div class="win-score');
    }).join('') + (list.length > 200 ? `<div class="win-empty">Showing the first 200 of ${list.length} — narrow the filters.</div>` : '');
  }

  $('#winList').addEventListener('click', (e) => {
    const d = e.target.closest('[data-wdeal]'); const b = e.target.closest('[data-wbuy]'); const fx = e.target.closest('[data-wfix]');
    const el = d || b || fx;
    const r = el && WN.shown && WN.shown[+(el.dataset.wdeal || el.dataset.wbuy || el.dataset.wfix)];
    if (!r) return;
    if (d) A.openDealCheck(r.x.asin, r.x.ov);
    else if (b && r.w.flags.some((f) => f.code === 'packs')) { A.showBanner('Check the pack counts first: open the scan result and confirm how many items are in each listing.', 'error'); return; }
    else if (fx && A.setActiveRetail) { A.setActiveRetail(r.x.retailId); A.switchTab('single'); const s = $('#verifySection'); if (s) s.scrollIntoView({ block: 'start' }); }
    else if (b) {
      if (r.stock === 'Out of stock') { A.showBanner('This product is out of stock at the supplier.', 'error'); return; }
      A.finderToBuyList(r.x);
      WN.dirty = true;
    }
  });
  ['#wq', '#wscore', '#wprofit', '#wroi'].forEach((s) => $(s).addEventListener('input', render));
  ['#wshow', '#wcat', '#wsrc', '#wsort', '#wdemand', '#wnoflags'].forEach((s) => $(s).addEventListener('change', render));
  $('#winRefresh').addEventListener('click', () => { WN.dirty = true; render(); A.showBanner('Winning Products recalculated from your latest data.'); });
  document.addEventListener('apd:tab', (e) => { if (e.detail === 'winners') { WN.dirty = true; render(); } });
  document.addEventListener('apd:settings', () => { WN.dirty = true; if (!$('#tab-winners').hidden) render(); });
})();
