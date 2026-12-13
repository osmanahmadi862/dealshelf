// DealShelf Buy List: deals you plan to buy, with a status, a short checklist and a recalculation
// from the latest prices before you order. Saved in data/buy-list.json on this computer.
(function () {
  'use strict';
  const A = window.APD;
  const { $, $$, esc, money, pctFmt, signCls, nowIso, fmtTime, when, badge, num, Store } = A;
  const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
  const safeUrl = (u) => (u && /^https?:\/\//i.test(u) ? u : null);
  const staleLimit = () => A.settings().staleDays || 7;
  const STATUS = { review: 'Review', ready: 'Ready to buy', skip: 'Skip' };
  const CHECKS = [
    ['match', 'Exact product match', 'Same brand, product, size, color and variant on Amazon and at the supplier.'],
    ['pack', 'Pack count checked', 'You know how many supplier units make one Amazon unit.'],
    ['stock', 'In stock at the supplier', 'Enough stock for the units you plan to buy.'],
    ['cost', 'Final delivered cost checked', 'The price with tax and shipping matches what is used here.'],
    ['eligible', 'Selling eligibility confirmed in Seller Central', 'You can list this ASIN (no brand, category or hazmat restriction).'],
  ];
  // Older deals had three checks: "exact product and pack count" and "stock and delivered cost". Keep what you ticked.
  function migrateChecks(e) {
    // An entry from an old or hand-edited backup may lack these: fill them instead of failing.
    e.supplier = e.supplier || { kind: 'manual', store: 'Supplier not recorded' };
    e.supplierPrice = e.supplierPrice || {};
    e.checks = e.checks || {};
    if (e.checks.pack === undefined) e.checks.pack = Boolean(e.checks.match);
    if (e.checks.stock === undefined) e.checks.stock = Boolean(e.checks.cost);
    syncEligibility(e);
    return e;
  }
  // Selling eligibility lives on the Amazon product, so Deal Check, the scan result and every Buy List row agree.
  // An older Buy List tick ("eligibility confirmed") is carried over to the product once.
  function syncEligibility(e) {
    if (!A.eligibility || !e.asin) return;
    const el = A.eligibility(e.asin).code;
    if (el === 'unchecked' && e.checks.eligible) {
      const it = A.ensureItem(e.asin);
      it.eligibility = { status: 'eligible', at: e.updatedAt || e.createdAt || nowIso(), by: 'buy-list' };
      Store.save('amazon-items');
      return;
    }
    e.checks.eligible = el === 'eligible';
  }
  const isStale = (at) => Core.isStale(at, staleLimit());
  const SEL = new Set(); // deals ticked "Select for order" (this session only)

  // How you plan to order: Amazon units wanted, and the supplier's minimum order and case rules.
  function orderOf(e) {
    const s = e.supplier || {};
    if (!e.order) {
      const cq = s.caseQty > 1 ? s.caseQty : 0;
      e.order = { units: 1, minUnits: cq, minDollars: 0, byCase: Boolean(cq && s.kind === 'csv') };
    }
    return e.order;
  }
  function planFor(e, ratio, netPerUnit) {
    const o = orderOf(e);
    const sp = e.supplierPrice || {};
    const s = e.supplier || {};
    return Core.orderPlan({
      amazonUnits: o.units, ratio, unitPrice: sp.value, shipping: sp.shipping, taxPct: sp.taxPct,
      minUnits: o.minUnits, minDollars: o.minDollars, caseQty: s.caseQty || 0, byCase: o.byCase, netPerUnit, discount: sp.discount || 0,
    });
  }

  // ---------- one order with several deals from the same supplier ----------
  // Shared shipping and the order discount are applied once and split by each deal's share of the goods.
  const groupMembers = (id) => Store.buyList.filter((x) => x.group && x.group.id === id);
  function orderItems(entries, unitsFor) {
    return entries.map((e) => {
      const p = productOf(e.asin);
      const ratio = ratioFor(e, p);
      const o = orderOf(e);
      const units = unitsFor ? unitsFor(e) : o.units;
      const sp = e.supplierPrice || {};
      const pl = Core.orderPlan({ amazonUnits: units, ratio, unitPrice: sp.value, minUnits: o.minUnits, minDollars: o.minDollars, caseQty: (e.supplier || {}).caseQty || 0, byCase: o.byCase });
      const c = e.calc || {};
      return { key: e.id, e, units, pl, supplierUnits: pl.supplierUnits, unitPrice: sp.value || 0, taxPct: sp.taxPct || 0, ratio,
        netPerUnit: c.profit != null && c.buyCost != null ? c.profit + c.buyCost : null };
    });
  }
  // Re-split a saved order's shipping and discount after a quantity or price changes.
  function regroup(id) {
    const members = groupMembers(id);
    if (!members.length) return null;
    const g = members[0].group;
    if (members.length === 1) { // an order of one: it keeps the whole shipping and discount
      const sp = members[0].supplierPrice;
      sp.shipping = g.shipping || 0; sp.discount = 0;
    }
    const t = Core.orderTotals({ items: orderItems(members), shipping: g.shipping, discount: g.discount, discountPct: g.discountPct });
    for (const it of t.items) {
      it.e.supplierPrice.shipping = it.shipping;
      it.e.supplierPrice.discount = it.discount;
      it.e.calc = calc(it.e);
    }
    return t;
  }
  function staleInfo(e) {
    const v = lastVerified(e);
    return { amazon: Boolean(e.calc && e.calc.sell) && isStale(v.amazon), supplier: isStale(v.supplier) };
  }

  function productOf(asin) {
    return A.productFor(asin) || Core.productFromItem({ asin, upcs: [], fieldSrc: {} }, null);
  }

  // Supplier units needed for one Amazon unit. A cost taken from Deal Check is already per Amazon unit.
  function ratioFor(e, p) {
    e.supplier = e.supplier || { kind: 'manual', store: 'Supplier not recorded' };
    if (e.supplier.perAmazonUnit) return 1;
    return Core.packRatio(p.packCount || (e.amazon && e.amazon.packCount), e.supplier.packCount);
  }

  // Recalculate a deal from the latest recorded prices and your Settings. Uses the same calculator as Deal Check.
  function calc(e) {
    const p = productOf(e.asin);
    const ratio = ratioFor(e, p);
    const sp = e.supplierPrice || {};
    // Shipping is spread over the supplier units you actually order, so per-unit and total profit agree.
    if (sp.value != null && !e.supplier.perAmazonUnit) sp.buyQty = Math.max(1, planFor(e, ratio, null).supplierUnits || 1);
    else if (sp.value != null) sp.buyQty = Math.max(1, orderOf(e).units || 1);
    // An order discount (its share) comes off the goods before tax, like a coupon.
    const unit = sp.value != null ? Core.deliveredUnitCost({ price: sp.value - (sp.discount || 0) / Math.max(1, sp.buyQty || 1), shipping: sp.shipping, taxPct: sp.taxPct, buyQty: sp.buyQty }) : null;
    const buyCost = unit != null ? round2(unit * ratio) : null;
    const ov = A.freshOverrides();
    if (buyCost != null) ov.buyCost = { value: buyCost, src: sp.src || 'manual', at: sp.checkedAt, note: e.supplier.store };
    const r = A.resolve(p, ov);
    const has = Boolean(r.sell && r.now && buyCost != null);
    const plan = sp.value != null ? planFor(e, ratio, has ? r.now.profit + buyCost : null) : null;
    return {
      plan,
      calcAt: nowIso(), ratio, unitDelivered: unit != null ? round2(unit) : null, buyCost, base: sp.value != null ? round2(sp.value * ratio) : null,
      sell: r.sell ? { value: r.sell.value, src: r.sell.src, at: r.sell.at || r.sell.checkedAt || (r.sell.src === 'keepa' ? p.keepaLastUpdate : null) } : null,
      mode: r.mode, feeSrc: r.fee.missing ? 'missing' : r.fee.src, feeAt: r.fee.at || null, refPct: r.refPct.value, refSrc: r.refPct.src,
      fees: r.now ? r.now.fees : null, referral: r.now ? r.now.referral : null, fulfillment: r.now ? r.now.fulfillment : null,
      otherCosts: r.otherCosts,
      profit: has ? r.now.profit : null, roi: has ? r.now.roi : null, margin: has ? r.now.margin : null,
      maxBuy: r.maxBuy ? r.maxBuy.value : null, breakEven: r.breakEven,
      amazonPack: p.packCount || null,
    };
  }

  const supplierKey = (s) => [s.kind, s.listId || '', s.rowN || '', s.offerId || '', s.perAmazonUnit ? 'dc' : ''].join('|');

  async function addToBuyList(d) {
    await A.storeReady;
    if (!d || !d.asin) return;
    const p = productOf(d.asin);
    const now = nowIso();
    const supplier = Object.assign({}, d.supplier || {});
    let e = Store.buyList.find((x) => x.asin === d.asin && supplierKey(x.supplier) === supplierKey(supplier));
    const isNew = !e;
    if (!e) {
      e = { id: 'B' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), asin: d.asin, createdAt: now, status: 'review', checks: { match: false, pack: false, stock: false, cost: false, eligible: A.eligibility(d.asin).code === 'eligible' }, notes: '' };
      Store.buyList.push(e);
    }
    e.amazon = {
      title: p.title || null, brand: p.brand || null, size: p.size || null, variant: p.variant || null, packCount: p.packCount || null,
      upc: (p.upcList || [])[0] || null, image: p.image || null,
    };
    e.supplier = supplier;
    e.supplierPrice = Object.assign({ shipping: 0, taxPct: 0, buyQty: 1, src: 'manual' }, d.supplierPrice || {});
    if (!e.supplierPrice.checkedAt) e.supplierPrice.checkedAt = now;
    e.calc = calc(e);
    if (e.group) regroup(e.group.id);
    e.updatedAt = now;
    if (e.status === 'ready') e.status = 'review'; // new prices: check again before buying
    Store.save('buy-list');
    A.showBanner(`${isNew ? 'Added' : 'Updated'} <b>${esc(p.title || d.asin)}</b> from ${esc(supplier.store || 'your supplier')} ${isNew ? 'to' : 'in'} the Buy List${e.calc.profit != null ? ` — ${money(e.calc.profit)} profit per unit` : ''}. <button type="button" id="goBuyList">Open Buy List</button>`);
    const g = $('#goBuyList');
    if (g) g.addEventListener('click', () => { A.showBanner(''); A.switchTab('buy'); });
    renderCount();
    return e;
  }

  function renderCount() {
    const n = Store.buyList.filter((e) => e.status !== 'skip').length;
    $('#buyCount').textContent = n || '';
  }

  function lastVerified(e) {
    const c = e.calc || {};
    const a = c.sell && c.sell.at;
    const s = e.supplierPrice && e.supplierPrice.checkedAt;
    return { amazon: a, supplier: s, oldest: [a, s].filter(Boolean).sort()[0] || null };
  }

  function feeText(c) {
    if (c.mode === 'FBM') return `FBM shipping ${money(c.fulfillment)} ${badge('manual')}`;
    if (c.feeSrc === 'missing') return `FBA fee ${badge('missing')} <span class="neg">not entered — profit leaves it out</span>`;
    return `FBA ${money(c.fulfillment)} ${badge(c.feeSrc)}${c.feeAt ? ' ' + when(c.feeAt) : ''}`;
  }

  function card(e) {
    const c = e.calc || {};
    const a = e.amazon || {};
    const s = e.supplier || {};
    const sp = e.supplierPrice || {};
    const p = productOf(e.asin);
    const cur = Core.amazonPrice(p);
    const newer = cur && c.sell && (cur.value !== c.sell.value || (cur.checkedAt && c.sell.at && cur.checkedAt > c.sell.at));
    const v = lastVerified(e);
    const stale = (at) => (isStale(at) ? ` <span class="stale">— over ${staleLimit()} days old, recheck</span>` : '');
    const st = staleInfo(e);
    const o = orderOf(e);
    const pl = c.plan;
    const budget = A.settings().budget || 0;
    const allChecked = CHECKS.every(([k]) => e.checks && e.checks[k]);
    const surl = safeUrl(s.url);
    const meets = c.profit != null && c.profit >= A.settings().targetProfit && c.roi * 100 >= A.settings().targetRoi;
    const room = c.maxBuy != null && c.buyCost != null ? round2(c.maxBuy - c.buyCost) : null;
    const nums = [
      ['Amazon price', c.sell ? `${money(c.sell.value)}` : '<span class="neg">none</span>', c.sell ? `${badge(c.sell.src)} ${c.sell.at ? 'checked ' + esc(fmtTime(c.sell.at)) : ''}` : 'Record it in Deal Check or below'],
      ['Cost for 1 Amazon unit', c.buyCost != null ? money(c.buyCost) : '<span class="neg">none</span>',
        `${badge(sp.src || 'manual')} ${c.ratio && c.ratio !== 1 ? `${c.ratio} × ${money(sp.value)} = ${money(c.base)}` : `${money(sp.value)} per unit`}${sp.taxPct ? ` + ${sp.taxPct}% tax` : ''}${sp.discount ? ` − ${money(round2(sp.discount))} discount ÷ ${sp.buyQty || 1}` : ''}${sp.shipping ? ` + ${money(round2(sp.shipping))} ship ÷ ${sp.buyQty || 1}` : ''}`],
      ['Amazon fees', c.fees != null ? money(c.fees) : '—', `${feeText(c)}<br>Referral ${c.refPct}% ${badge(c.refSrc || 'default')} · ship/prep ${money(c.otherCosts)}`],
      ['Profit / unit', `<span class="${signCls(c.profit)}">${c.profit != null ? money(c.profit) : '—'}</span>`, c.profit == null ? 'needs both prices' : c.mode === 'FBA' && c.feeSrc === 'missing' ? '<span class="neg">not final — FBA fee missing</span>' : meets ? '<span class="pos">meets your target</span>' : 'below your target'],
      ['ROI', c.roi != null ? pctFmt(c.roi) : '—', c.margin != null ? `margin ${pctFmt(c.margin)} · break-even ${c.breakEven != null ? money(c.breakEven) : '—'}` : ''],
      ['Max buy price', c.maxBuy != null ? (c.maxBuy > 0 ? money(c.maxBuy) : '<span class="neg">none</span>') : '—', room != null ? `<span class="${room >= 0 ? 'pos' : 'neg'}">${room >= 0 ? money(room) + ' under' : money(-room) + ' over'}</span> per Amazon unit` : 'per Amazon unit'],
    ];
    return `<div class="deal st-${e.status}" data-id="${esc(e.id)}">
      <div class="deal-head">
        ${a.image ? `<img class="thumb" src="${esc(a.image)}" alt="" referrerpolicy="no-referrer">` : ''}
        <div class="grow">
          <div class="t">${esc(a.title || p.title || 'Amazon ' + e.asin)}${st.amazon || st.supplier ? ` <span class="recheck-tag" title="Older than your ${staleLimit()}-day limit in Settings">Recheck prices</span>` : ''}</div>
          <div class="small muted">Amazon: <a href="https://www.amazon.com/dp/${esc(e.asin)}" target="_blank" rel="noopener noreferrer">${esc(e.asin)} ↗</a>${a.upc ? ' · UPC ' + esc(a.upc) : ''} · ${esc([a.brand, a.size, a.variant].filter(Boolean).join(' · ') || 'brand/size not recorded')} · pack <b>${c.amazonPack || a.packCount || '?'}</b></div>
          <div class="small">Supplier: <b>${esc(s.store || '—')}</b>${s.listName && s.listName !== s.store ? ` (${esc(s.listName)} row ${s.rowN})` : s.rowN ? ` (row ${s.rowN})` : ''}
            ${surl ? ` · <a href="${esc(surl)}" target="_blank" rel="noopener noreferrer">Supplier page ↗</a>` : ' · <span class="muted">no supplier link</span>'}
            ${s.perAmazonUnit ? '' : ` · pack <b>${s.packCount || '?'}</b>`}${s.caseQty ? ` · case of ${s.caseQty}${s.casePrice != null ? ` for ${money(s.casePrice)}` : ''}` : ''}${s.title && !s.perAmazonUnit ? `<span class="sub muted">${esc(s.title)}</span>` : ''}</div>
          <div class="small muted">Prices last checked: Amazon ${c.sell ? badge(c.sell.src) + ' ' : ''}${v.amazon ? esc(fmtTime(v.amazon)) : '—'}${c.sell ? stale(v.amazon) : ''} · supplier ${badge(sp.src || 'manual')} ${v.supplier ? esc(fmtTime(v.supplier)) : '—'}${stale(v.supplier)} · calculated ${c.calcAt ? esc(A.ago(c.calcAt)) : '—'}</div>
        </div>
        <label class="small sel-order" title="Select deals from the same supplier, then click Preview order"><input type="checkbox" data-sel ${SEL.has(e.id) ? 'checked' : ''}> Select for order</label>
        <label class="small"><b>Status</b><br><select data-status aria-label="Status">${Object.entries(STATUS).map(([k, l]) => `<option value="${k}" ${e.status === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      </div>
      ${s.matchIssues && s.matchIssues.length && !s.matchConfirmed ? `<div class="warn">Needs review: ${esc(s.matchIssues.join(' · '))}</div>` : ''}
      ${e.reviewReason && e.status === 'review' ? `<div class="warn">Back in Review: ${esc(e.reviewReason)}</div>` : ''}
      ${e.group ? groupNote(e) : ''}
      ${newer ? `<div class="warn">A newer Amazon price is recorded (${money(cur.value)}, ${esc(fmtTime(cur.checkedAt))}). Click <b>Recalculate</b> to use it.</div>` : ''}
      <div class="deal-nums">${nums.map(([k, val, sub]) => `<div><div class="k">${k}</div><div class="v">${val}</div><div class="cost-sub">${sub}</div></div>`).join('')}</div>
      ${orderBlock(e, c, o, pl, budget)}
      <details class="deal-more"${e.status === 'review' && !allChecked ? ' open' : ''}><summary><span>Before you buy</span><span class="deal-progress"><i style="--p:${Math.round(100 * CHECKS.filter(([k]) => k !== 'eligible' && e.checks && e.checks[k]).length / Math.max(1, CHECKS.filter(([k]) => k !== 'eligible').length))}%"></i></span><span class="muted small">${CHECKS.filter(([k]) => k !== 'eligible' && e.checks && e.checks[k]).length} of ${CHECKS.filter(([k]) => k !== 'eligible').length} checked · update prices</span></summary>
      <div class="deal-grid">
        <div class="checklist">
          <h4>Before you buy ${allChecked ? '<span class="ok-tag">All checked</span>' : ''}</h4>
          ${CHECKS.filter(([k]) => k !== 'eligible').map(([k, label, tip]) => `<label class="check" title="${esc(tip)}"><input type="checkbox" data-check="${k}" ${e.checks && e.checks[k] ? 'checked' : ''}> ${label}</label>`).join('')}
          ${A.eligibilityControl(e.asin)}
          <p class="hint">“Ready to buy” needs these four ticked, selling eligibility you checked in Seller Central, a confirmed match and complete numbers.</p>
        </div>
        <div class="deal-update">
          <h4>Update prices, then recalculate</h4>
          <div class="grid">
            <div><label>Amazon price now $</label><input type="number" min="0" step="0.01" data-f="amz" value="${cur ? cur.value : ''}"></div>
            <div><label>Supplier price $ (1 unit)</label><input type="number" min="0" step="0.01" data-f="sup" value="${sp.value != null ? sp.value : ''}"></div>
            <div><label>Shipping per order $</label><input type="number" min="0" step="0.01" data-f="ship" value="${e.group ? round2(sp.shipping || 0) : sp.shipping || ''}" ${e.group ? 'disabled title="Shared shipping is set in the order preview"' : ''}></div>
            <div><label>Sales tax %</label><input type="number" min="0" step="0.1" data-f="tax" value="${sp.taxPct || ''}"></div>
            <div><button class="primary" data-act="recalc">Recalculate</button></div>
          </div>
          <p class="hint">A changed Amazon price is saved to its price history with today's time; a changed supplier price is labelled Manual.</p>
        </div>
      </div></details>
      <div class="row" style="margin-top:8px">
        <button data-act="deal">Open in Deal Check</button>
        <button data-act="testbuy" title="Record a small test purchase and track its real sales">Record a test buy</button>
        <input type="text" data-f="notes" placeholder="Notes (e.g. order number, limit per customer)" value="${esc(e.notes || '')}" style="flex:1;min-width:200px">
        <button class="ghost" data-act="remove">Remove</button>
      </div>
    </div>`;
  }

  function groupNote(e) {
    const g = e.group;
    const m = groupMembers(g.id);
    const sp = e.supplierPrice || {};
    return `<div class="group-note">Part of one order from <b>${esc(g.store || 'this supplier')}</b> with ${m.length} deal${m.length === 1 ? '' : 's'}: shipping ${money(g.shipping || 0)}${g.discount ? `, ${money(g.discount)} off` : ''}${g.discountPct ? `, ${g.discountPct}% off` : ''} for the whole order. This deal's share: shipping ${money(round2(sp.shipping || 0))}${sp.discount ? `, discount ${money(round2(sp.discount))}` : ''}.
      <button type="button" class="link" data-act="openorder">Open order</button> <button type="button" class="link" data-act="ungroup">Remove from order</button></div>`;
  }

  function orderBlock(e, c, o, pl, budget) {
    const s = e.supplier || {};
    const perUnit = s.perAmazonUnit;
    const cq = s.caseQty > 1 ? s.caseQty : 0;
    let out = '';
    if (pl && pl.supplierUnits) {
      const casesTxt = pl.cases != null ? ` (${Number.isInteger(pl.cases) ? pl.cases : pl.cases.toFixed(2)} case${pl.cases === 1 ? '' : 's'} of ${cq})` : '';
      const tp = pl.totalProfit;
      out = `<div class="order-nums">
        <div><div class="k">${perUnit ? 'Amazon units to buy' : 'Supplier units to order'}</div><div class="v">${pl.supplierUnits}${casesTxt ? `<span class="cost-sub">${casesTxt}</span>` : ''}</div>
          <div class="cost-sub">${perUnit ? 'cost entered per Amazon unit' : `${pl.supplierUnitsNeeded} needed for ${pl.amazonUnits} Amazon unit${pl.amazonUnits === 1 ? '' : 's'}${c.ratio !== 1 ? ` (${c.ratio} per Amazon unit)` : ''}`}</div></div>
        <div><div class="k">Amazon units you get</div><div class="v">${pl.yieldUnits}</div><div class="cost-sub">${pl.extraAmazonUnits ? `${pl.extraAmazonUnits} more than planned` : 'as planned'}${pl.leftoverSupplier > 0 ? ` · ${pl.leftoverSupplier} supplier unit(s) left over` : ''}</div></div>
        <div><div class="k">Total delivered cost</div><div class="v">${money(pl.total)}</div><div class="cost-sub">${money(pl.goods)} goods${pl.discount ? ` − ${money(pl.discount)} discount` : ''}${pl.tax ? ` + ${money(pl.tax)} tax` : ''}${pl.shipping ? ` + ${money(pl.shipping)} shipping` : ''}</div></div>
        <div><div class="k">Estimated total profit</div><div class="v ${signCls(tp)}">${tp != null ? money(tp) : '—'}</div><div class="cost-sub">${tp != null ? `${money(pl.profitPerUnit)} per Amazon unit after selling all ${pl.yieldUnits}` : 'needs the Amazon price'}${tp != null && c.mode === 'FBA' && c.feeSrc === 'missing' ? ' · <span class="neg">FBA fee missing</span>' : ''}</div></div>
      </div>
      ${pl.notes.length ? `<div class="hint">Order ${esc(pl.notes.join(', '))}.</div>` : ''}
      ${budget > 0 && pl.total > budget ? `<div class="warn">This order (${money(pl.total)}) is over your ${money(budget)} budget on its own.</div>` : ''}`;
    }
    return `<div class="order-box">
      <h4>Order quantity &amp; budget</h4>
      <div class="grid">
        <div><label>Amazon units to buy</label><input type="number" min="1" step="1" data-f="units" value="${o.units || 1}"></div>
        ${perUnit ? '' : `<div><label>Supplier minimum order (units)</label><input type="number" min="0" step="1" data-f="minu" value="${o.minUnits || ''}" placeholder="none"></div>
        <div><label>Supplier minimum order $</label><input type="number" min="0" step="1" data-f="mind" value="${o.minDollars || ''}" placeholder="none"></div>
        <div><label class="check" style="margin-top:16px"><input type="checkbox" data-f="bycase" ${o.byCase ? 'checked' : ''} ${cq ? '' : 'disabled'}> Whole cases only${cq ? ` (${cq} per case)` : ' (no case size)'}</label></div>`}
      </div>
      ${out}
    </div>`;
  }

  function saveOrder(e, box) {
    const o = orderOf(e);
    const val = (f) => { const el = box.querySelector(`[data-f="${f}"]`); return el ? (el.type === 'checkbox' ? el.checked : el.value.trim()) : null; };
    o.units = Math.max(1, Math.round(num(val('units')) || 1));
    if (val('minu') != null) o.minUnits = Math.max(0, Math.round(num(val('minu')) || 0));
    if (val('mind') != null) o.minDollars = Math.max(0, num(val('mind')) || 0);
    if (val('bycase') != null) o.byCase = Boolean(val('bycase'));
    e.calc = calc(e);
    if (e.group) regroup(e.group.id);
    e.updatedAt = nowIso();
    Store.save('buy-list');
    render();
  }

  function filtered() {
    const show = $('#buyShow').value;
    const q = $('#buyQ').value.trim().toLowerCase();
    return Store.buyList.filter((e) => {
      if (show === 'stale') { const st = staleInfo(e); if (!(st.amazon || st.supplier)) return false; } else if (show !== 'all' && e.status !== show) return false;
      if (q && ![e.asin, e.amazon && e.amazon.title, e.supplier && e.supplier.store, e.supplier && e.supplier.title].some((v) => v && String(v).toLowerCase().includes(q))) return false;
      return true;
    });
  }

  function render() {
    renderCount();
    renderOrderBtn();
    const L = Store.buyList;
    const show = $('#buyShow').value;
    const count = (st) => L.filter((e) => e.status === st).length;
    const ready = L.filter((e) => e.status === 'ready');
    const plans = ready.map((e) => e.calc && e.calc.plan).filter(Boolean);
    const readyCost = round2(plans.reduce((t, pl) => t + (pl.total || 0), 0));
    const readyProfit = round2(plans.reduce((t, pl) => t + (pl.totalProfit || 0), 0));
    const staleN = L.filter((e) => e.status !== 'skip' && (staleInfo(e).amazon || staleInfo(e).supplier)).length;
    const budget = A.settings().budget || 0;
    const stat = (key, n, label, flag) => `<button type="button" class="stat ${flag && n ? 'flag' : ''} ${show === key ? 'active' : ''}" data-buyshow="${key}"><b>${n}</b><span>${label}</span></button>`;
    $('#buySummary').innerHTML = stat('all', L.length, 'deals') + stat('review', count('review'), 'to review') +
      stat('ready', ready.length, `ready to buy · ${money(readyCost)} total cost · ${money(readyProfit)} est. profit`) +
      stat('stale', staleN, `recheck prices (over ${staleLimit()} days)`, true) + stat('skip', count('skip'), 'skipped') +
      (budget > 0 ? `<div class="stat budget ${readyCost > budget ? 'over' : ''}"><b>${money(round2(Math.abs(budget - readyCost)))}</b><span>${readyCost > budget ? `over your ${money(budget)} budget` : `left of your ${money(budget)} budget`} (Ready to buy deals)</span></div>` : '');
    const list = filtered().slice().sort((a, b) => {
      const o = { ready: 0, review: 1, skip: 2 };
      return o[a.status] - o[b.status] || ((b.calc && b.calc.profit) || -1e9) - ((a.calc && a.calc.profit) || -1e9);
    });
    $('#buyItems').innerHTML = list.length ? list.map(card).join('')
      : `<div class="card"><p class="muted">${L.length ? 'No deals in this view.' : 'Your Buy List is empty. Add deals from <b>Deal Check</b> (Add to Buy List or Find Where to Buy) or from <b>Scan Supplier List</b> in Product Finder.'}</p></div>`;
  }

  function entryOf(el) {
    const box = el.closest('.deal');
    return box ? Store.buyList.find((e) => e.id === box.dataset.id) : null;
  }

  function recalc(e, box) {
    const val = (f) => { const el = box.querySelector(`[data-f="${f}"]`); return el ? el.value.trim() : ''; };
    const before = e.calc && e.calc.profit;
    const p = productOf(e.asin);
    const cur = Core.amazonPrice(p);
    const amz = num(val('amz'));
    const amzChanged = amz > 0 && (!cur || cur.value !== amz);
    // Recalculating counts as rechecking: the Amazon price you typed is saved with today's date even if it's the same.
    if (amz > 0) A.recordAmazonPrice(e.asin, amz, amzChanged ? 'Updated from the Buy List' : 'Rechecked from the Buy List');
    const sp = e.supplierPrice;
    let supChanged = false;
    const sup = num(val('sup'));
    const next = {
      value: sup >= 0 && val('sup') !== '' ? sup : sp.value,
      shipping: e.group ? sp.shipping || 0 : num(val('ship')) || 0, taxPct: num(val('tax')) || 0,
    };
    if (next.value !== sp.value || next.shipping !== (sp.shipping || 0) || next.taxPct !== (sp.taxPct || 0)) {
      Object.assign(sp, next, { src: 'manual', checkedAt: nowIso() });
      e.checks.cost = false; // the delivered cost changed: check it again
      supChanged = true;
    } else sp.checkedAt = nowIso(); // same supplier price, checked again today
    if (!amzChanged && !supChanged) e.reviewReason = null;
    else e.reviewReason = [amzChanged ? `Amazon price changed to ${money(amz)}` : '', supChanged ? 'supplier price changed' : ''].filter(Boolean).join(' and ');
    let backToReview = false;
    if ((amzChanged || supChanged) && e.status === 'ready') { e.status = 'review'; backToReview = true; }
    e.calc = calc(e);
    if (e.group) regroup(e.group.id);
    e.updatedAt = nowIso();
    Store.save('buy-list');
    render();
    const after = e.calc.profit;
    A.showBanner(`Recalculated ${esc(e.asin)}: profit ${after != null ? money(after) : '—'} per unit${before != null && after != null && before !== after ? ` (was ${money(before)})` : ''}, ROI ${e.calc.roi != null ? pctFmt(e.calc.roi) : '—'}.${backToReview ? ' Prices changed, so it is back to <b>Review</b> — check it again before buying.' : ''}`);
  }

  // Everything that keeps a deal in Review.
  function readyBlockers(e) {
    const out = [];
    const el = A.eligibility(e.asin).code;
    const miss = CHECKS.filter(([k]) => k !== 'eligible' && !(e.checks && e.checks[k])).map(([, l]) => l);
    if (miss.length) out.push('tick the checks — ' + miss.join('; '));
    if (el === 'restricted') out.push('it is restricted in Seller Central — you can’t sell it');
    else if (el !== 'eligible') out.push('check selling eligibility in Seller Central (it is Not checked)');
    const c = e.calc || {};
    const s0 = e.supplier || {};
    if (!s0.matchConfirmed) out.push('confirm the Amazon match');
    if (!c.sell) out.push('record the Amazon price');
    if (c.buyCost == null) out.push('enter the supplier price');
    if (c.mode === 'FBA' && c.feeSrc === 'missing') out.push('enter the FBA fee (Deal Check or the scanner)');
    const st = staleInfo(e);
    if (st.amazon || st.supplier) out.push(`recheck the ${[st.amazon ? 'Amazon' : '', st.supplier ? 'supplier' : ''].filter(Boolean).join(' and ')} price (older than ${staleLimit()} days) — type the current prices and click Recalculate`);
    if (s0.stock && /out of stock/i.test(s0.stock)) out.push('the supplier shows it out of stock');
    if (s0.matchIssues && s0.matchIssues.length && !s0.matchConfirmed && !(e.checks && e.checks.match)) out.push('resolve the match issue');
    return out;
  }

  const items = $('#buyItems');
  items.addEventListener('change', (ev) => {
    const e = entryOf(ev.target);
    if (!e) return;
    const t = ev.target;
    if (t.matches('[data-status]')) {
      const want = t.value;
      const block = want === 'ready' ? readyBlockers(e) : [];
      if (block.length) {
        t.value = e.status;
        A.showBanner('Not Ready yet: ' + block.map(esc).join(' · '), 'error');
        return;
      }
      e.status = want;
      if (want === 'ready') e.reviewReason = null;
    } else if (t.matches('[data-f="units"], [data-f="minu"], [data-f="mind"], [data-f="bycase"]')) {
      saveOrder(e, t.closest('.deal'));
      return;
    } else if (t.matches('[data-check]')) {
      e.checks[t.dataset.check] = t.checked;
      if (!t.checked && e.status === 'ready') e.status = 'review';
    } else if (t.matches('[data-sel]')) {
      if (t.checked) SEL.add(e.id); else SEL.delete(e.id);
      renderOrderBtn();
      return;
    } else if (t.matches('[data-f="notes"]')) {
      e.notes = t.value.trim();
      Store.save('buy-list');
      return;
    } else return;
    e.updatedAt = nowIso();
    Store.save('buy-list');
    render();
  });
  items.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-act]');
    if (!b) return;
    const e = entryOf(b);
    if (!e) return;
    if (b.dataset.act === 'recalc') recalc(e, b.closest('.deal'));
    else if (b.dataset.act === 'testbuy') newTest(e);
    else if (b.dataset.act === 'deal') {
      const c = e.calc || {};
      const sp = e.supplierPrice || {};
      A.openDealCheck(e.asin, c.buyCost != null ? { buyCost: { value: c.buyCost, src: sp.src || 'manual', at: sp.checkedAt, note: e.supplier.store,
        parts: { store: e.supplier.store || null, url: e.supplier.url || null, price: sp.value, shipping: sp.shipping || 0, taxPct: sp.taxPct || 0, buyQty: sp.buyQty || 1, ratio: c.ratio || 1, stock: e.supplier.stock || sp.stock || null, checkedAt: sp.checkedAt || null, priceSrc: sp.src || 'manual', caseQty: e.supplier.caseQty || 0, minUnits: (e.order && e.order.minUnits) || 0, minDollars: (e.order && e.order.minDollars) || 0, ref: e.supplier.store, perAmazonUnit: Boolean(e.supplier.perAmazonUnit) },
        match: e.supplier.matchConfirmed ? { confirmed: true, by: 'you', store: e.supplier.store, url: e.supplier.url || null, ref: e.supplier.store } : undefined }, plannedUnits: (e.order && e.order.units) || null } : null);
    } else if (b.dataset.act === 'remove') {
      if (!confirm('Remove this deal from the Buy List?')) return;
      Store.buyList.splice(Store.buyList.indexOf(e), 1);
      SEL.delete(e.id);
      if (e.group) regroup(e.group.id);
      Store.save('buy-list');
      render();
    } else if (b.dataset.act === 'ungroup') {
      const id = e.group.id;
      e.group = null;
      e.supplierPrice.shipping = 0;
      e.supplierPrice.discount = 0;
      e.calc = calc(e);
      regroup(id);
      e.updatedAt = nowIso();
      Store.save('buy-list');
      render();
      A.showBanner('Removed from the combined order. Enter this deal’s own shipping under Update prices if it ships separately.');
    } else if (b.dataset.act === 'openorder') {
      SEL.clear();
      for (const m of groupMembers(e.group.id)) SEL.add(m.id);
      openOrder();
    }
  });
  $('#buyShow').addEventListener('change', render);
  $('#buyQ').addEventListener('input', render);
  $('#buySummary').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-buyshow]');
    if (!b) return;
    $('#buyShow').value = b.dataset.buyshow;
    render();
  });

  $('#buyExport').addEventListener('click', () => {
    const cols = ['status', 'asin', 'amazon_title', 'amazon_pack_count', 'supplier', 'supplier_link', 'supplier_pack_count', 'case_qty', 'case_price',
      'supplier_price', 'shipping', 'tax_pct', 'buy_qty', 'supplier_price_checked', 'cost_per_amazon_unit', 'amazon_price', 'amazon_price_source', 'amazon_price_checked',
      'fulfillment', 'fee_source', 'total_amazon_fees', 'profit', 'roi_pct', 'max_buy_price',
      'order_id', 'order_shipping_share', 'order_discount_share', 'amazon_units_planned', 'supplier_units_to_order', 'amazon_units_you_get', 'total_delivered_cost', 'est_total_profit', 'recheck_prices', 'check_exact_match', 'check_pack_count', 'check_stock', 'check_delivered_cost', 'check_eligibility', 'notes', 'calculated_at'];
    const q = (v) => {
      let s = v == null ? '' : String(v);
      if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s;
      return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    const lines = [cols.join(',')];
    for (const e of filtered()) {
      const c = e.calc || {};
      const s = e.supplier || {};
      const sp = e.supplierPrice || {};
      lines.push([STATUS[e.status], e.asin, e.amazon && e.amazon.title, c.amazonPack, s.store, safeUrl(s.url) || '', s.packCount, s.caseQty, s.casePrice,
        sp.value, sp.shipping, sp.taxPct, sp.buyQty, sp.checkedAt, c.buyCost, c.sell && c.sell.value, c.sell && c.sell.src, c.sell && c.sell.at,
        c.fulfillment, c.feeSrc, c.fees, c.profit, c.roi != null ? (c.roi * 100).toFixed(1) : '', c.maxBuy,
        e.group ? e.group.id : '', e.group ? round2(sp.shipping || 0) : '', e.group ? round2(sp.discount || 0) : '', c.plan ? c.plan.amazonUnits : '', c.plan ? c.plan.supplierUnits : '', c.plan ? c.plan.yieldUnits : '', c.plan ? round2(c.plan.total) : '',
        c.plan && c.plan.totalProfit != null ? round2(c.plan.totalProfit) : '', staleInfo(e).amazon || staleInfo(e).supplier ? 'yes' : 'no',
        e.checks.match ? 'yes' : 'no', e.checks.pack ? 'yes' : 'no', e.checks.stock ? 'yes' : 'no', e.checks.cost ? 'yes' : 'no', e.checks.eligible ? 'yes' : 'no', e.notes, c.calcAt].map(q).join(','));
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([lines.join('\r\n')], { type: 'text/csv' }));
    a.download = 'dealshelf-buy-list.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  });

  document.addEventListener('apd:settings', () => { if (onBuy) render(); });
  document.addEventListener('apd:eligibility', () => { for (const e of Store.buyList) if (e.checks) syncEligibility(e); if (onBuy) render(); });
  let onBuy = false;
  document.addEventListener('apd:tab', (ev) => { onBuy = ev.detail === 'buy'; if (onBuy) { syncPrices(); render(); } });
  document.addEventListener('apd:store', () => {
    syncPrices();
    renderCount();
    // Re-render when data changes elsewhere, but not while you're typing in a deal.
    if (onBuy && !(document.activeElement && items.contains(document.activeElement) && document.activeElement.matches('input'))) render();
  });

  // ================= Order preview: several deals from one supplier =================
  const storeKey = (e) => String((e.supplier && e.supplier.store) || '').trim().toLowerCase();
  const OD = { entries: [], units: new Map() };
  function renderOrderBtn() {
    for (const id of [...SEL]) if (!Store.buyList.some((e) => e.id === id)) SEL.delete(id);
    const b = $('#buyOrder');
    b.textContent = SEL.size ? `Preview order (${SEL.size} selected)` : 'Preview order';
    b.disabled = !SEL.size;
  }
  function openOrder() {
    const entries = Store.buyList.filter((e) => SEL.has(e.id));
    if (!entries.length) { A.showBanner('Tick “Select for order” on the deals you want to order together.', 'error'); return; }
    const stores = [...new Set(entries.map(storeKey))];
    if (stores.length > 1) {
      A.showBanner(`An order preview combines deals from one supplier. You selected ${stores.length}: ${esc([...new Set(entries.map((e) => e.supplier.store || '—'))].join(', '))}.`, 'error');
      return;
    }
    for (const e of entries) e.calc = calc(e);
    OD.entries = entries;
    OD.units = new Map(entries.map((e) => [e.id, orderOf(e).units || 1]));
    const groups = [...new Set(entries.map((e) => e.group && e.group.id))];
    const g = groups.length === 1 && groups[0] ? entries[0].group : null;
    $('#odShip').value = g ? g.shipping || '' : Math.max(0, ...entries.filter((e) => !e.group).map((e) => e.supplierPrice.shipping || 0)) || '';
    $('#odDisc').value = g && g.discount ? g.discount : '';
    $('#odDiscPct').value = g && g.discountPct ? g.discountPct : '';
    $('#odHead').textContent = `Order preview — ${entries[0].supplier.store || 'supplier'}`;
    renderOD();
    $('#orderDialog').showModal();
  }
  function odTotals() {
    const n = (id) => Math.max(0, num($(id).value) || 0);
    return Core.orderTotals({ items: orderItems(OD.entries, (e) => OD.units.get(e.id)), shipping: n('#odShip'), discount: n('#odDisc'), discountPct: n('#odDiscPct') });
  }
  function renderOD() {
    const t = odTotals();
    const rows = t.items.map((it) => {
      const e = it.e;
      const c = e.calc || {};
      const cq = (e.supplier || {}).caseQty > 1 ? e.supplier.caseQty : 0;
      return `<tr>
        <td><b>${esc((e.amazon && e.amazon.title) || e.asin)}</b><span class="sub">${esc(e.asin)} · ${esc(e.supplier.title || '')}</span>${c.mode === 'FBA' && c.feeSrc === 'missing' ? '<span class="sub neg">FBA fee missing — profit leaves it out</span>' : ''}</td>
        <td class="num"><input type="number" min="1" step="1" data-odu="${esc(e.id)}" value="${it.units}" aria-label="Amazon units to buy"></td>
        <td class="num">${it.supplierUnits}${cq ? `<span class="sub">${(it.supplierUnits / cq) % 1 ? (it.supplierUnits / cq).toFixed(2) : it.supplierUnits / cq} case(s) of ${cq}</span>` : ''}${it.pl.notes.length ? `<span class="sub">${esc(it.pl.notes.join(', '))}</span>` : ''}</td>
        <td class="num">${money(it.unitPrice)}</td>
        <td class="num">${money(round2(it.goods))}</td>
        <td class="num">${it.discount ? '−' + money(round2(it.discount)) : '—'}</td>
        <td class="num">${it.tax ? money(round2(it.tax)) : '—'}</td>
        <td class="num">${it.shipping ? money(round2(it.shipping)) : '—'}</td>
        <td class="num"><b>${money(round2(it.total))}</b></td>
        <td class="num">${it.yieldUnits}${it.yieldUnits > it.units ? `<span class="sub">${it.yieldUnits - it.units} extra</span>` : ''}</td>
        <td class="num">${it.costPerAmazonUnit != null ? money(round2(it.costPerAmazonUnit)) : '—'}</td>
        <td class="num ${signCls(it.totalProfit)}">${it.totalProfit != null ? money(round2(it.totalProfit)) : '—'}${it.profitPerUnit != null ? `<span class="sub">${money(round2(it.profitPerUnit))} / unit</span>` : ''}</td>
      </tr>`;
    }).join('');
    $('#odTable').innerHTML = `<table class="data od-table"><thead><tr><th>Deal</th><th class="num">Amazon units to buy</th><th class="num">Supplier units to order</th><th class="num">Unit price</th><th class="num">Goods</th><th class="num">Discount</th><th class="num">Tax</th><th class="num">Shipping share</th><th class="num">Line total</th><th class="num">Amazon units you get</th><th class="num">Cost / Amazon unit</th><th class="num">Est. profit</th></tr></thead><tbody>${rows}</tbody></table>`;
    const budget = A.settings().budget || 0;
    const others = Store.buyList.filter((e) => e.status === 'ready' && !OD.units.has(e.id)).reduce((a, e) => a + ((e.calc && e.calc.plan && e.calc.plan.total) || 0), 0);
    const left = budget - others - t.total;
    $('#odTotals').innerHTML = `<div class="od-sum">
      <div><span>Goods</span><b>${money(round2(t.goods))}</b></div>
      <div><span>Order discount</span><b>${t.discount ? '−' + money(round2(t.discount)) : '—'}</b></div>
      <div><span>Sales tax</span><b>${t.tax ? money(round2(t.tax)) : '—'}</b></div>
      <div><span>Shipping (charged once)</span><b>${money(round2(t.shipping))}</b></div>
      <div class="big"><span>Order total</span><b>${money(round2(t.total))}</b></div>
      <div class="big"><span>Estimated total profit</span><b class="${signCls(t.totalProfit)}">${t.totalProfit != null ? money(round2(t.totalProfit)) : '—'}</b>${t.profitMissing ? `<span class="sub neg">${t.profitMissing} deal(s) without an Amazon price aren't counted</span>` : ''}</div>
      ${budget > 0 ? `<div class="${left < 0 ? 'over' : ''}"><span>Budget ${money(budget)}${others ? ` − ${money(round2(others))} other Ready deals` : ''}</span><b>${left < 0 ? money(round2(-left)) + ' over' : money(round2(left)) + ' left'}</b></div>` : ''}
    </div>`;
  }
  function saveOD() {
    const n = (id) => Math.max(0, num($(id).value) || 0);
    const id = 'O' + Date.now().toString(36);
    const g = { id, store: OD.entries[0].supplier.store || '', shipping: n('#odShip'), discount: n('#odDisc'), discountPct: n('#odDiscPct'), at: nowIso() };
    const before = new Map(OD.entries.map((e) => [e.id, (e.calc && e.calc.buyCost)]));
    const oldGroups = new Set(OD.entries.map((e) => e.group && e.group.id).filter(Boolean));
    for (const e of OD.entries) {
      orderOf(e).units = Math.max(1, OD.units.get(e.id) || 1);
      e.group = Object.assign({}, g);
    }
    regroup(id);
    for (const old of oldGroups) regroup(old);
    let back = 0;
    for (const e of OD.entries) {
      e.updatedAt = nowIso();
      if (e.calc.buyCost !== before.get(e.id)) {
        e.checks.cost = false; // delivered cost per unit changed: check it again
        if (e.status === 'ready') { e.status = 'review'; e.reviewReason = 'the order’s shipping or discount changed the delivered cost'; back++; }
      }
    }
    Store.save('buy-list');
    $('#orderDialog').close();
    render();
    const t = Core.orderTotals({ items: orderItems(OD.entries), shipping: g.shipping, discount: g.discount, discountPct: g.discountPct });
    A.showBanner(`Saved one order from <b>${esc(g.store || 'your supplier')}</b>: ${OD.entries.length} deals, order total ${money(round2(t.total))}, estimated profit ${t.totalProfit != null ? money(round2(t.totalProfit)) : '—'}. Shipping and discount are split across the deals.${back ? ` ${back} Ready deal(s) went back to Review because the delivered cost changed.` : ''}`);
  }
  $('#buyOrder').addEventListener('click', openOrder);
  $('#odTable').addEventListener('change', (ev) => {
    const t = ev.target.closest('[data-odu]');
    if (!t) return;
    OD.units.set(t.dataset.odu, Math.max(1, Math.round(num(t.value) || 1)));
    renderOD();
  });
  for (const id of ['#odShip', '#odDisc', '#odDiscPct']) $(id).addEventListener('input', renderOD);
  $('#odSave').addEventListener('click', (ev) => { ev.preventDefault(); saveOD(); });
  $('#odCancel').addEventListener('click', (ev) => { ev.preventDefault(); $('#orderDialog').close(); });

  // ================= keep deals in step with prices recorded elsewhere =================
  // A price you record in Deal Check or the scanner (or a supplier price you correct) recalculates the
  // deal. If the price or cost changed on a Ready deal, it goes back to Review.
  let syncing = false;
  function syncPrices() {
    if (syncing) return;
    syncing = true;
    try {
      let dirty = false;
      for (const e of Store.buyList) {
        if (e.status === 'skip') continue;
        const s = e.supplier || {};
        const sp = e.supplierPrice || {};
        let supChanged = false;
        if (s.kind === 'csv' && s.listId) {
          const list = Store.lists.find((l) => l.id === s.listId);
          const row = list && list.rows.find((r) => r.n === s.rowN);
          if (row && row.checkedAt && (!sp.checkedAt || row.checkedAt > sp.checkedAt)) {
            if (row.unitCost !== sp.value) { sp.value = row.unitCost; sp.src = 'csv'; supChanged = true; }
            sp.checkedAt = row.checkedAt;
            dirty = true;
          }
        }
        let matchLost = false;
        if (s.offerId) {
          const f = Store.offers.find((o) => o.id === s.offerId);
          if (f && f.checkedAt && (!sp.checkedAt || f.checkedAt > sp.checkedAt)) {
            if (f.price !== sp.value) { sp.value = f.price; supChanged = true; }
            if (!e.group && (f.shipping || 0) !== (sp.shipping || 0)) { sp.shipping = f.shipping || 0; supChanged = true; }
            sp.checkedAt = f.checkedAt; sp.src = f.priceSrc === 'page' ? 'page' : 'manual';
            if (f.stock) s.stock = f.stock;
            dirty = true;
          }
          // The store name or link set later on the scan result (or the extension) follows to the Buy List row.
          if (f && f.store && !/^Scanned item/.test(f.store) && f.store !== s.store) { s.store = f.store; dirty = true; }
          if (f && f.url && f.url !== s.url) { s.url = f.url; dirty = true; }
          const stillYours = f && f.matchConfirmedAt && f.asin === e.asin;
          if (f && f.retailId && !stillYours && s.matchConfirmed) { s.matchConfirmed = false; matchLost = true; dirty = true; }
          else if (stillYours && !s.matchConfirmed) { s.matchConfirmed = true; if (/no longer confirmed/.test(e.reviewReason || '')) e.reviewReason = 'you confirmed the Amazon match again — tick the checks to make it Ready'; dirty = true; }
        }
        const old = e.calc || {};
        const nc = calc(e);
        const sv = (c) => (c.sell ? c.sell.value : null);
        const changed = supChanged || sv(nc) !== sv(old) || nc.buyCost !== old.buyCost || nc.fees !== old.fees;
        const dateOnly = !changed && ((nc.sell && nc.sell.at) !== (old.sell && old.sell.at));
        if (changed || dateOnly) {
          e.calc = nc;
          if (e.group && changed) regroup(e.group.id);
          dirty = true;
        }
        if (matchLost && e.status !== 'skip') {
          e.status = 'review'; e.checks.match = false;
          e.reviewReason = 'the Amazon match is no longer confirmed';
        }
        if (changed && e.status === 'ready') {
          e.status = 'review';
          e.reviewReason = [sv(nc) !== sv(old) ? `Amazon price changed from ${sv(old) != null ? money(sv(old)) : '—'} to ${sv(nc) != null ? money(sv(nc)) : '—'}` : '',
            supChanged || nc.buyCost !== old.buyCost ? 'supplier cost changed' : '', nc.fees !== old.fees && sv(nc) === sv(old) ? 'Amazon fees changed' : ''].filter(Boolean).join(' and ') + '. Profit was recalculated';
          if (supChanged) e.checks.cost = false;
        } else if (changed && e.status === 'review' && old.calcAt) {
          e.reviewReason = 'prices or fees changed — profit was recalculated';
        }
      }
      if (dirty) Store.save('buy-list');
    } finally { syncing = false; }
  }

  // ================= Test Buy Tracker =================
  // Record a small test purchase, then each sale as it happens. Manual entries only; saved in data/test-buys.json.
  const localDay = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
  const DECISIONS = { '': 'Not decided', reorder: 'Reorder', watch: 'Watch', skip: 'Skip' };
  const tbBox = $('#tbItems');
  function newTest(e, fromForm) {
    Store.testBuys = Store.testBuys || [];
    const c = (e && e.calc) || {};
    const pl = c.plan || {};
    const t = {
      id: 'T' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), createdAt: nowIso(),
      asin: e ? e.asin : (fromForm && fromForm.asin) || null, buyId: e ? e.id : null,
      title: e ? ((e.amazon && e.amazon.title) || (e.supplier && e.supplier.title) || e.asin) : (fromForm && fromForm.title) || 'Test buy',
      supplier: e ? (e.supplier && e.supplier.store) || '' : (fromForm && fromForm.supplier) || '',
      boughtAt: localDay(), qty: e ? pl.yieldUnits || (e.order && e.order.units) || null : null,
      totalCost: e && pl.total != null ? pl.total : null, shipping: null, other: null,
      estPerUnit: c.profit != null ? c.profit : null, estFrom: c.profit != null ? 'Buy List estimate ' + (c.calcAt ? fmtTime(c.calcAt) : '') : null,
      sales: [], decision: '', notes: '',
    };
    Store.testBuys.unshift(t);
    Store.save('test-buys');
    A.switchTab('buy');
    renderTests();
    const el = tbBox && tbBox.querySelector(`[data-tb="${t.id}"]`);
    if (el) el.scrollIntoView({ block: 'center' });
    A.showBanner('Test buy started. Check the purchase date, quantity and total cost you actually paid, then add each sale as it happens.');
  }
  function tbStats(t) {
    const sum = Core.testBuySummary({ boughtAt: t.boughtAt, qty: t.qty, totalCost: t.totalCost, sales: t.sales }, t.estPerUnit, Date.now());
    const extra = (+t.shipping || 0) + (+t.other || 0); // inbound shipping and other costs for the whole batch
    const qty = +t.qty || 0;
    const extraForSold = qty ? extra * Math.min(1, sum.netSold / qty) : 0;
    const actual = sum.missingCost ? null : sum.actualProfit - extraForSold;
    return Object.assign(sum, { extra, actual, actualPerUnit: actual != null && sum.netSold ? actual / sum.netSold : null, diffPerUnit: actual != null && sum.netSold && t.estPerUnit != null ? actual / sum.netSold - t.estPerUnit : null });
  }
  function tbCard(t) {
    const x = tbStats(t);
    const v = (n) => (t[n] != null ? esc(t[n]) : '');
    const dd = (d) => (d != null ? `${d} day${d === 1 ? '' : 's'}` : '—');
    return `<div class="tb card" data-tb="${esc(t.id)}">
      <div class="card-head"><h3>${esc(t.title || 'Test buy')}${t.asin ? ` <a class="small" href="https://www.amazon.com/dp/${esc(t.asin)}" target="_blank" rel="noopener noreferrer">${esc(t.asin)} ↗</a>` : ''}</h3>
        <label class="small"><b>Decision</b> <select data-tbf="decision">${Object.entries(DECISIONS).map(([k, l]) => `<option value="${k}" ${t.decision === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
      <div class="dlg-grid tb-grid">
        <div><label>Supplier</label><input data-tbf="supplier" value="${v('supplier')}"></div>
        <div><label>Purchase date</label><input data-tbf="boughtAt" type="date" value="${v('boughtAt')}"></div>
        <div><label>Quantity purchased</label><input data-tbf="qty" type="number" min="0" step="1" value="${v('qty')}"></div>
        <div><label>Total purchase cost $</label><input data-tbf="totalCost" type="number" min="0" step="0.01" value="${v('totalCost')}"></div>
        <div><label>Shipping to Amazon $ (batch)</label><input data-tbf="shipping" type="number" min="0" step="0.01" value="${v('shipping')}"></div>
        <div><label>Other costs $ (batch)</label><input data-tbf="other" type="number" min="0" step="0.01" value="${v('other')}"></div>
        <div><label>Estimated profit / unit $</label><input data-tbf="estPerUnit" type="number" step="0.01" value="${v('estPerUnit')}"><span class="fld-src">${t.estFrom ? esc(t.estFrom) : 'typed by you'}</span></div>
        <div class="wide"><label>Notes</label><input data-tbf="notes" value="${v('notes')}"></div>
      </div>
      <h4>Sales</h4>
      <table class="data compact"><thead><tr><th>Date</th><th class="num">Units</th><th class="num">Sale price each</th><th class="num">Amazon fees (total)</th><th class="num">Refunds $</th><th class="num">Returned units</th><th></th></tr></thead><tbody>
        ${(t.sales || []).map((sl, i) => `<tr><td>${esc(sl.at || '')}</td><td class="num">${esc(sl.qty)}</td><td class="num">${money(+sl.price || 0)}</td><td class="num">${money(+sl.fees || 0)}</td><td class="num">${money(+sl.refund || 0)}</td><td class="num">${esc(sl.returned || 0)}</td><td><button type="button" class="ghost" data-tbdel="${i}">Delete</button></td></tr>`).join('')}
        <tr class="tb-add"><td><input data-sale="at" type="date" value="${localDay()}"></td><td><input data-sale="qty" type="number" min="0" step="1" placeholder="units"></td><td><input data-sale="price" type="number" min="0" step="0.01" placeholder="$ each"></td><td><input data-sale="fees" type="number" min="0" step="0.01" placeholder="$ total"></td><td><input data-sale="refund" type="number" min="0" step="0.01" placeholder="$"></td><td><input data-sale="returned" type="number" min="0" step="1" placeholder="0"></td><td><button type="button" class="primary" data-tbadd>Add sale</button></td></tr>
      </tbody></table>
      ${x.oversold ? `<div class="warn">You recorded ${x.netSold} units sold but only ${x.qty} purchased. Check <b>Quantity purchased</b> and <b>Total purchase cost</b> — the cost per unit comes from them.</div>` : ''}
      <div class="deal-nums tb-nums">
        <div><div class="k">Units sold</div><div class="v">${x.netSold}</div><div class="cost-sub">${x.returned ? `${x.sold} sold, ${x.returned} returned` : ''}</div></div>
        <div><div class="k">Units remaining</div><div class="v">${x.left}</div></div>
        <div><div class="k">Days to sell</div><div class="v">${x.daysToSell != null ? dd(x.daysToSell) : '—'}</div><div class="cost-sub">${x.daysToSell == null && x.daysSoFar != null ? `${dd(x.daysSoFar)} so far${x.estDaysLeft != null ? ` · about ${dd(x.estDaysLeft)} left at this pace` : ''}` : ''}</div></div>
        <div><div class="k">Revenue</div><div class="v">${money(round2(x.revenue))}</div><div class="cost-sub">fees ${money(round2(x.fees))} · refunds ${money(round2(x.refunds))}</div></div>
        <div><div class="k">Actual profit so far</div>${x.actual == null ? `<div class="v"><span class="na">Not calculated</span></div><div class="cost-sub">Enter the ${[!(+t.qty > 0) ? 'quantity purchased' : '', !(+t.totalCost > 0) ? 'total purchase cost' : ''].filter(Boolean).join(' and ')} — the cost of what sold depends on ${!(+t.qty > 0) && !(+t.totalCost > 0) ? 'both' : 'it'}.</div>` : `<div class="v ${signCls(x.actual)}">${money(round2(x.actual))}</div><div class="cost-sub">${x.actualPerUnit != null ? money(round2(x.actualPerUnit)) + ' per unit sold' : 'no sales yet'} ${badge('calc')}</div>`}</div>
        <div><div class="k">Estimated vs actual / unit</div><div class="v">${t.estPerUnit != null ? money(t.estPerUnit) : '—'} → ${x.actualPerUnit != null ? money(round2(x.actualPerUnit)) : '—'}</div><div class="cost-sub ${x.diffPerUnit != null ? signCls(x.diffPerUnit) : ''}">${x.diffPerUnit != null ? (x.diffPerUnit >= 0 ? '+' : '') + money(round2(x.diffPerUnit)) + ' per unit vs estimate' : ''}</div></div>
      </div>
      <p class="hint">Actual profit = sales − Amazon fees − refunds − the cost of the units sold (total cost ÷ quantity) − their share of the batch shipping and other costs. Every number here is what you typed.</p>
      <div class="row"><span class="grow"></span><button type="button" class="ghost" data-tbremove>Delete test buy</button></div>
    </div>`;
  }
  function renderTests() {
    if (!tbBox) return;
    const L = Store.testBuys || [];
    const by = (d) => L.filter((t) => t.decision === d).length;
    $('#tbSummary').textContent = L.length ? `${L.length} test buy${L.length === 1 ? '' : 's'} · ${by('reorder')} reorder · ${by('watch')} watch · ${by('skip')} skip` : '';
    if (tbBox.contains(document.activeElement) && document.activeElement.matches('input, select')) return;
    tbBox.innerHTML = L.length ? L.map(tbCard).join('') : '<p class="muted">No test buys yet. Click <b>Record a test buy</b> on a Buy List deal, or start one here.</p>';
  }
  const tbOf = (el) => { const c = el.closest('[data-tb]'); return c ? (Store.testBuys || []).find((t) => t.id === c.dataset.tb) : null; };
  if (tbBox) {
    tbBox.addEventListener('change', (ev) => {
      const el = ev.target;
      if (!el.matches('[data-tbf]')) return;
      const t = tbOf(el);
      if (!t) return;
      const f = el.dataset.tbf;
      const isNum = ['qty', 'totalCost', 'shipping', 'other', 'estPerUnit'].includes(f);
      t[f] = isNum ? (el.value.trim() === '' ? null : num(el.value)) : el.value.trim();
      if (f === 'estPerUnit') t.estFrom = null;
      t.updatedAt = nowIso();
      Store.save('test-buys');
      const card = el.closest('[data-tb]');
      el.blur();
      card.outerHTML = tbCard(t);
      renderTests();
    });
    tbBox.addEventListener('click', (ev) => {
      const t = tbOf(ev.target);
      if (!t) return;
      if (ev.target.closest('[data-tbadd]')) {
        const row = ev.target.closest('tr');
        const g = (n) => row.querySelector(`[data-sale="${n}"]`).value.trim();
        const qty = Math.round(num(g('qty')) || 0);
        const price = num(g('price'));
        if (!(qty > 0) || !(price >= 0) || g('price') === '') { A.showBanner('Enter the units sold and the sale price each.', 'error'); return; }
        t.sales = t.sales || [];
        t.sales.push({ at: g('at') || localDay(), qty, price: round2(price), fees: round2(num(g('fees')) || 0), refund: round2(num(g('refund')) || 0), returned: Math.round(num(g('returned')) || 0) });
        t.sales.sort((a, b) => String(a.at).localeCompare(String(b.at)));
      } else if (ev.target.closest('[data-tbdel]')) {
        t.sales.splice(+ev.target.closest('[data-tbdel]').dataset.tbdel, 1);
      } else if (ev.target.closest('[data-tbremove]')) {
        if (!confirm('Delete this test buy and its sales?')) return;
        Store.testBuys.splice(Store.testBuys.indexOf(t), 1);
      } else return;
      t.updatedAt = nowIso();
      Store.save('test-buys');
      if (document.activeElement) document.activeElement.blur();
      renderTests();
    });
  }
  const tbNew = $('#tbNew');
  if (tbNew) tbNew.addEventListener('click', () => newTest(null, { title: 'New test buy' }));
  document.addEventListener('apd:store', () => { if (Store.loaded) renderTests(); });

  A.addToBuyList = addToBuyList;
  A.buyCalc = calc;
  A.storeReady.then(() => { for (const e of Store.buyList) migrateChecks(e); syncPrices(); renderCount(); renderOrderBtn(); renderTests(); });
})();
