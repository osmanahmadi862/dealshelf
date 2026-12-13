(function () {
  'use strict';

  // ---------------- helpers ----------------
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (v) => (v == null || !isFinite(v) ? '—' : (v < 0 ? '−$' : '$') + Math.abs(v).toFixed(2));
  const pctFmt = (v) => (v == null || !isFinite(v) ? '—' : (v * 100).toFixed(1) + '%');
  const signCls = (v) => (v == null ? '' : v >= 0 ? 'pos' : 'neg');
  const nowIso = () => new Date().toISOString();
  const fmtTime = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—');
  function ago(iso) {
    if (!iso) return '—';
    const s = (Date.now() - new Date(iso).getTime()) / 1000;
    if (s < 60) return 'just now';
    if (s < 3600) return Math.round(s / 60) + ' min ago';
    if (s < 86400) return Math.round(s / 3600) + ' h ago';
    return Math.round(s / 86400) + ' days ago';
  }
  const when = (iso) => (iso ? `<span title="${esc(fmtTime(iso))}">${esc(ago(iso))}</span>` : '—');
  const SRC_LABEL = { keepa: 'Keepa', manual: 'Manual', csv: 'Imported', est: 'Estimated', default: 'Default', missing: 'Missing', upcitemdb: 'UPCitemdb', 'open-catalog': 'Open catalog', 'saved-upc': 'Saved product', scan: 'Scanned', page: 'Read from page', 'amazon-page': 'Amazon page', calc: 'Calculated', confirmed: 'Confirmed', review: 'Needs review', notfound: 'Not found', notmatch: 'Not a match', offer: 'Retailer offer', unavailable: 'Unavailable' };
  const SRC_TIP = { keepa: 'From Keepa, a connected data source', manual: 'Entered or verified by you', csv: 'From a supplier CSV you imported', est: 'Calculated estimate — check it', default: 'Your default from Settings', missing: 'Not recorded yet', upcitemdb: 'From the free UPCitemdb lookup (a connected source) — check it', 'open-catalog': 'From a free public catalog (Open Facts) — check it against the package', 'saved-upc': 'From an Amazon product you saved with this UPC',
    page: 'Read by the DealShelf Link extension from the retailer page you opened, at the time shown', 'amazon-page': 'Read by the DealShelf Link extension from the Amazon page you opened, at the time shown', calc: 'Calculated by DealShelf from the numbers above',
    confirmed: 'You confirmed this is the same product', review: 'Not confirmed by you yet', notfound: 'You searched Amazon and found no listing', notmatch: 'You said it is not the same product', offer: 'From a saved retailer offer', unavailable: 'No source has this value' };
  const badge = (src) => `<span class="src src-${src}" title="${SRC_TIP[src] || ''}">${SRC_LABEL[src] || src}</span>`;
  const num = (v) => { const n = parseFloat(v); return isFinite(n) ? n : null; };

  function load(key, fallback) {
    try { const v = JSON.parse(localStorage.getItem(key)); return v == null ? fallback : v; } catch { return fallback; }
  }
  function store(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); return true; }
    catch (e) { showBanner('Could not save in this browser (storage full?): ' + e.message, 'error'); return false; }
  }

  function showBanner(msg, type) {
    const b = $('#banner');
    if (!msg) { b.hidden = true; return; }
    b.className = 'banner' + (type === 'error' ? ' error' : '');
    b.innerHTML = msg;
    b.hidden = false;
  }

  async function api(path, opts) {
    const r = await fetch(path, opts);
    let body = {};
    try { body = await r.json(); } catch { /* ignore */ }
    if (body.tokens && typeof body.tokens.tokensLeft === 'number') setTokens(body.tokens);
    if (!r.ok) throw Object.assign(new Error(body.error || 'Request failed (HTTP ' + r.status + ')'), { status: r.status, body });
    return body;
  }

  // ---------------- settings ----------------
  const DEFAULTS = { inbound: 0.5, inboundUnit: 'lb', prep: 0, other: 0, fbm: 5, refPct: 15, fuel: true, peak: 'auto', buybox: true, days: 365, targetProfit: 3, targetRoi: 30, taxPct: 0, staleDays: 7, budget: 0 };
  let settings = Object.assign({}, DEFAULTS, load('apd.settings', {}));
  const feeOpts = () => ({ fuelSurcharge: settings.fuel, peak: settings.peak === 'auto' ? undefined : settings.peak === 'on' });

  // ---------------- local data store (./data on this computer) ----------------
  const Store = {
    items: {},   // ASIN -> Amazon item (Keepa snapshot and/or your verified price & details)
    lists: [],   // imported supplier price lists
    offers: [],  // retailer offers you added by hand
    buyList: [], // deals you plan to buy
    decisions: {}, // your match checks for supplier rows: "listId:row" -> { asin, supplierPack, at } or { reject: true }
    retail: [],  // Walmart/Target products you sent or added, with their Amazon verification
    testBuys: [], // Test Buy Tracker batches
    discover: [], // Amazon products from Best Sellers / search pages you sent with the Edge extension
    suppliers: { business: {}, list: [] }, // your business details and the supplier directory
    observations: [], // dated readings of Discover products (price, ranks, ratings) from pages you collected, files and APIs
    loaded: false,
    timers: {},
    async load() {
      const get = async (name, fallback) => {
        try { const b = await api('/api/store/' + name); return b && b.data != null ? b.data : fallback; } catch { return fallback; }
      };
      [this.items, this.lists, this.offers, this.buyList, this.decisions, this.retail, this.testBuys, this.discover, this.suppliers, this.observations] = await Promise.all([
        get('amazon-items', {}), get('supplier-lists', []), get('offers', []), get('buy-list', []), get('match-decisions', {}), get('retail-items', []), get('test-buys', []),
        get('discover', []), get('suppliers', { business: {}, list: [] }), get('observations', []),
      ]);
      if (!Array.isArray(this.observations)) this.observations = [];
      if (!Array.isArray(this.discover)) this.discover = [];
      if (!this.suppliers || typeof this.suppliers !== 'object' || Array.isArray(this.suppliers)) this.suppliers = { business: {}, list: [] };
      this.suppliers.business = this.suppliers.business || {};
      this.suppliers.list = Array.isArray(this.suppliers.list) ? this.suppliers.list : [];
      for (const it of Object.values(this.items)) Core.migrateItem(it); // older saves: start price history from the last verified price
      // Match checks used to live in this browser only; move them to the data folder once.
      const old = load('apd:scanDecisions', null);
      if (old && typeof old === 'object' && Object.keys(old).length) {
        this.decisions = Object.assign({}, old, this.decisions);
        localStorage.removeItem('apd:scanDecisions');
        this.save('match-decisions');
      }
      this.loaded = true;
      this.rebuildIndex();
      document.dispatchEvent(new CustomEvent('apd:store'));
    },
    rebuildIndex() {
      this.byUpc = new Map();
      for (const it of Object.values(this.items)) for (const c of it.upcs || []) { const k = Core.canonCode(c); if (k && !this.byUpc.has(k)) this.byUpc.set(k, it.asin); }
    },
    itemByCode(code) { const k = Core.canonCode(code); const a = k && this.byUpc && this.byUpc.get(k); return a ? this.items[a] : null; },
    save(name) {
      const data = { 'amazon-items': this.items, 'supplier-lists': this.lists, offers: this.offers, 'buy-list': this.buyList, 'match-decisions': this.decisions, 'retail-items': this.retail, 'test-buys': this.testBuys, discover: this.discover, suppliers: this.suppliers, observations: this.observations }[name];
      clearTimeout(this.timers[name]);
      this.timers[name] = setTimeout(async () => {
        try { await api('/api/store/' + name, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data }) }); }
        catch (e) { showBanner('Could not save ' + esc(name) + ' to the data folder: ' + esc(e.message), 'error'); }
      }, 300);
      if (name === 'amazon-items') this.rebuildIndex();
      document.dispatchEvent(new CustomEvent('apd:store'));
    },
    upsertFromKeepa(p) {
      if (!p || !p.found || !p.asin) return null;
      this.items[p.asin] = Core.itemFromKeepa(this.items[p.asin], p, nowIso());
      this.save('amazon-items');
      return this.items[p.asin];
    },
  };
  const storeReady = Store.load();

  // Product object for the calculator: stored item merged with a fresh Keepa product if we have one.
  function productFor(asin) {
    const item = Store.items[asin] || null;
    const kp = productCache.get(asin) || null;
    if (!item && !kp) return null;
    return Core.productFromItem(item, kp);
  }

  // ---------------- Keepa status ----------------
  let keepaState = { hasKey: false };
  const PHONE = Boolean(window.DEALSHELF_PHONE); // the phone app build (public/phone-api.js)
  function setTokens(t) {
    keepaState.tokens = Object.assign({}, keepaState.tokens, t);
    renderKeepaPill();
  }
  function renderKeepaPill() {
    const p = $('#keepaStatus');
    if (PHONE) { p.className = 'pill ok'; p.textContent = 'Phone app · data on this phone'; p.title = 'Your data is saved on this phone only. Keepa needs DealShelf on a computer.'; }
    else if (!keepaState.hasKey) { p.className = 'pill off keepa-only'; p.textContent = 'Keepa key not set'; }
    else if (keepaState.keyError) { p.className = 'pill off'; p.textContent = 'Keepa error: ' + keepaState.keyError; }
    else {
      p.className = 'pill ok';
      const t = keepaState.tokens && keepaState.tokens.tokensLeft;
      p.textContent = 'Keepa connected' + (typeof t === 'number' ? ` · ${t.toLocaleString()} tokens left` : '');
    }
    // No Keepa key: hide every Keepa control and prompt. They come back when a key is saved in Settings.
    const noKeepa = !keepaState.hasKey;
    document.body.classList.toggle('no-keepa', noKeepa);
    const ks = $('#keepaSettings'); if (ks && !noKeepa) ks.open = true;
    if (noKeepa) ['#sellRef', '#feeSource'].forEach((id) => { const s = $(id); if (s && s.selectedOptions[0] && s.selectedOptions[0].classList.contains('keepa-only')) { s.value = id === '#sellRef' ? 'auto' : 'manual'; s.dispatchEvent(new Event('change')); } });
    if ($('#sourcesInfo')) renderSources();
    $('#keyState').innerHTML = keepaState.hasKey
      ? `Key saved on this computer (ends in <b>${esc((keepaState.keyHint || '').replace('…', ''))}</b>)${keepaState.keyError ? ' — <span class="neg">' + esc(keepaState.keyError) + '</span>' : ''}`
      : 'No key saved yet.';
  }
  async function refreshStatus(force) {
    try {
      const s = await api('/api/status' + (force ? '?force=1' : ''));
      keepaState = { hasKey: s.hasKey, keyHint: s.keyHint, keyError: s.keyError, tokens: s.tokens };
    } catch (e) {
      keepaState = { hasKey: false, keyError: 'server not reachable' };
    }
    renderKeepaPill();
  }

  // ---------------- input resolution (shared by single + CSV) ----------------
  const PRICE_NAMES = { buyBox: 'Buy Box', amazon: 'Amazon', newLowest: 'Lowest New', newFba: 'Lowest New FBA', newFbm: 'Lowest New FBM', used: 'Used', listPrice: 'List price' };

  function freshOverrides() {
    return { sellRef: 'auto', sellManual: null, buyCost: null, inbound: null, prep: null, other: null, feeSource: null, feeManual: null, refPct: null, mode: null, fbmShip: null };
  }

  function pickSell(product, ov) {
    const ref = ov.sellRef || 'auto';
    if (ref === 'manual') {
      return ov.sellManual
        ? { value: ov.sellManual.value, src: ov.sellManual.src || 'manual', label: ov.sellManual.src === 'csv' ? 'From your CSV' : 'Entered by you', at: ov.sellManual.at, note: ov.sellManual.note }
        : null;
    }
    if (!product) return null;
    const P = product.prices || {};
    if (ref === 'verified') {
      const m = product.manualAmazonPrice;
      return m && m.value > 0 ? { value: m.value, src: 'manual', label: 'Amazon price you verified', at: m.checkedAt, verb: 'verified on Amazon' } : null;
    }
    if (ref === 'auto') {
      const a = Core.amazonPrice(product);
      if (!a) return null;
      if (a.source === 'manual') return { value: a.value, src: 'manual', label: 'Amazon price you verified (latest)', at: a.checkedAt, verb: 'verified on Amazon', other: a.other };
      return { value: a.value, src: 'keepa', label: a.label + ' (auto)', since: a.since, key: a.key, checkedAt: a.checkedAt, other: a.other };
    }
    if (ref === 'bb90') {
      const s = P.buyBox && P.buyBox.avg90;
      return s ? { value: s.avg, src: 'keepa', label: 'Buy Box 90-day average', key: 'buyBox' } : null;
    }
    const order = ref === 'auto' ? ['buyBox', 'newFba', 'newLowest', 'amazon'] : [ref];
    for (const k of order) {
      if (P[k] && P[k].value != null) {
        return { value: P[k].value, src: 'keepa', label: PRICE_NAMES[k] + (ref === 'auto' ? ' (auto)' : ''), since: P[k].since, key: k, fromStats: P[k].fromStats };
      }
    }
    return null;
  }

  function resolve(product, ov) {
    const r = { warnings: [] };
    const dims = product && product.dims;
    const tier = Fees.sizeTier(dims);
    r.tier = tier;
    r.sell = pickSell(product, ov);

    // An empty buy cost is MISSING, never $0: profit, ROI and the target verdict wait until it's entered.
    const bc = ov.buyCost;
    r.buyCost = bc && typeof bc.value === 'number' && isFinite(bc.value) && bc.value >= 0 ? { value: bc.value, src: bc.src || 'manual', at: bc.at, note: bc.note, parts: bc.parts || null } : null;

    // Inbound shipping
    if (ov.inbound) r.inbound = { value: ov.inbound.value, src: 'manual', at: ov.inbound.at };
    else if (settings.inboundUnit === 'unit') r.inbound = { value: settings.inbound, src: 'default', note: `$${settings.inbound.toFixed(2)} per unit` };
    else if (dims && dims.weightLb > 0) {
      const lb = dims.weightLb;
      r.inbound = { value: Fees.round2(settings.inbound * lb), src: 'default', note: `$${settings.inbound.toFixed(2)}/lb × ${lb.toFixed(2)} lb (${dims.from === 'manual' ? 'weight you entered' : 'Keepa weight'})` };
    } else {
      r.inbound = { value: 0, src: 'default', note: 'No item weight — type your cost' };
      if (settings.inbound > 0) r.warnings.push('Shipping to Amazon is $0 because there is no weight for this item. Type a per-unit cost, or add the weight in “Edit Amazon details”.');
    }
    r.prep = ov.prep ? { value: ov.prep.value, src: 'manual', at: ov.prep.at } : { value: settings.prep, src: 'default' };
    r.other = ov.other ? { value: ov.other.value, src: 'manual', at: ov.other.at } : { value: settings.other, src: 'default' };

    r.mode = ov.mode || 'FBA';
    r.fbmShip = ov.fbmShip ? { value: ov.fbmShip.value, src: 'manual', at: ov.fbmShip.at } : { value: settings.fbm, src: 'default' };

    // Referral %
    if (ov.refPct) r.refPct = { value: ov.refPct.value, src: 'manual', at: ov.refPct.at };
    else if (product && product.manualReferralPct) r.refPct = { value: product.manualReferralPct.value, src: 'manual', at: product.manualReferralPct.checkedAt };
    else if (product && product.keepaReferralPct) r.refPct = { value: product.keepaReferralPct, src: 'keepa' };
    else r.refPct = { value: settings.refPct, src: 'default' };

    // FBA fee
    const keepaFee = product && product.keepaFbaFee;
    const itemFee = product && product.manualFbaFee;
    let source = ov.feeSource || (itemFee ? 'manual' : keepaFee ? 'keepa' : tier ? 'ratecard' : 'manual');
    if (source === 'keepa' && !keepaFee) source = tier ? 'ratecard' : 'manual';
    if (source === 'ratecard' && !tier) source = keepaFee ? 'keepa' : 'manual';
    r.feeSource = source;
    if (source === 'keepa') r.fee = { value: keepaFee, src: 'keepa' };
    else if (source === 'ratecard') r.fee = { value: null, src: 'est' }; // price dependent, filled below
    else if (ov.feeManual) r.fee = { value: ov.feeManual.value, src: 'manual', at: ov.feeManual.at };
    else if (itemFee) r.fee = { value: itemFee.value, src: 'manual', at: itemFee.checkedAt };
    else r.fee = { value: 0, src: 'manual', missing: true };
    if (r.mode === 'FBA' && r.fee.missing) r.warnings.push('Enter the FBA fee (from Amazon’s Revenue Calculator) — there is no Keepa fee or package size for this item.');

    r.cfg = {
      unitCost: r.buyCost ? r.buyCost.value : 0,
      inboundPerUnit: r.inbound.value,
      prepPerUnit: r.prep.value,
      otherPerUnit: r.other.value,
      referralPct: r.refPct.value,
      referralMin: Fees.DEFAULT_REFERRAL_MIN,
      mode: r.mode,
      fbmShipPerUnit: r.fbmShip.value,
      fbaFeeSource: source,
      fbaFeeFixed: r.fee.value,
      dims,
      feeOpts: feeOpts(),
    };
    r.model = Fees.model(r.cfg);
    r.rateCardAt = (price) => Fees.rateCardFee(price, dims, feeOpts());
    r.ready = Boolean(r.sell && r.sell.value > 0 && r.buyCost);
    // What's still needed before DealShelf gives a profit verdict.
    r.missing = [];
    if (ov.needMatch) r.missing.push('confirmed Amazon match');
    if (!(r.sell && r.sell.value > 0)) r.missing.push('Amazon price');
    if (!r.buyCost) r.missing.push('buy cost');
    if (r.mode === 'FBA' && r.fee.missing) r.missing.push('FBA fee');
    if (r.mode === 'FBM' && !(r.fbmShip.value > 0) && r.fbmShip.src === 'default') r.missing.push('FBM shipping cost');
    r.verdictReady = r.missing.length === 0;
    r.now = r.sell ? r.model.at(r.sell.value) : null;
    if (source === 'ratecard' && r.now) r.fee.value = r.now.fulfillment;
    r.breakEven = r.model.breakEven();
    r.otherCosts = Fees.round2(r.inbound.value + r.prep.value + r.other.value);
    r.maxBuyAt = (price) => {
      const x = r.model.at(price);
      return Core.maxBuyCost({ net: price - x.fees, otherCosts: r.otherCosts, targetProfit: settings.targetProfit, targetRoiPct: settings.targetRoi });
    };
    r.maxBuy = r.sell && r.sell.value > 0 ? r.maxBuyAt(r.sell.value) : null;
    return r;
  }

  // ---------------- single product ----------------
  const S = { product: null, ov: freshOverrides(), chartDays: 90, savedFrom: null };
  const productCache = new Map();

  function parseLookup(input) {
    const s = input.trim();
    if (!s) return { error: 'Paste an Amazon URL or ASIN.' };
    if (/^[A-Z0-9]{10}$/i.test(s)) return { asin: s.toUpperCase() };
    if (/^\d{8}$|^\d{11,14}$/.test(s.replace(/[\s-]/g, ''))) return { code: s.replace(/[\s-]/g, '') };
    let u;
    try { u = new URL(/^https?:\/\//i.test(s) ? s : 'https://' + s); } catch { return { error: 'That is not a URL or a 10-character ASIN.' }; }
    const host = u.hostname.toLowerCase();
    if (['amzn.to', 'a.co', 'amzn.com', 'www.amzn.com'].includes(host)) return { short: u.href };
    if (/(^|\.)amazon\.[a-z.]+$/.test(host) && !/(^|\.)amazon\.com$/.test(host)) return { error: 'This dashboard is set up for amazon.com (US). That link is for ' + esc(host) + '.' };
    const m = u.pathname.match(/\/(?:dp|gp\/product|gp\/aw\/d|product|exec\/obidos\/ASIN|o\/ASIN)\/([A-Z0-9]{10})(?:[/?]|$)/i) || u.search.match(/[?&]asin=([A-Z0-9]{10})/i);
    if (m) return { asin: m[1].toUpperCase() };
    return { error: 'Could not find an ASIN in that link.' };
  }

  async function fetchProducts(params) {
    const q = new URLSearchParams(Object.assign({ buybox: settings.buybox ? '1' : '0', days: String(settings.days) }, params));
    return api('/api/products?' + q.toString());
  }

  const canKeepa = () => keepaState.hasKey && !keepaState.keyError;

  function ensureItem(asin) {
    if (!Store.items[asin]) Store.items[asin] = { asin, upcs: [], fieldSrc: {}, createdAt: nowIso() };
    return Store.items[asin];
  }

  // Selling eligibility: only Seller Central can tell you. DealShelf records what you found there, nothing else.
  function eligibility(asin) { return Core.eligibilityOf(asin ? Store.items[asin] : null); }
  function setEligibility(asin, status, by = 'you') {
    if (!asin) return;
    const it = ensureItem(asin);
    if (status === 'eligible' || status === 'restricted') it.eligibility = { status, at: nowIso(), by };
    else delete it.eligibility;
    Store.save('amazon-items');
    let changed = false;
    for (const e of Store.buyList || []) {
      if (e.asin !== asin) continue;
      e.checks = e.checks || {};
      const want = status === 'eligible';
      if (e.checks.eligible !== want) { e.checks.eligible = want; changed = true; }
      if (!want && e.status === 'ready') { e.status = 'review'; e.reviewReason = status === 'restricted' ? 'Restricted in Seller Central' : 'Selling eligibility not checked'; changed = true; }
    }
    if (changed) Store.save('buy-list');
    document.dispatchEvent(new CustomEvent('apd:eligibility', { detail: { asin, status } }));
  }
  function eligibilityControl(asin) {
    if (!asin) return '';
    const e = eligibility(asin);
    const cls = { unchecked: 'elig-no', eligible: 'elig-ok', restricted: 'elig-bad' }[e.code];
    return `<div class="elig ${cls}" data-elig-asin="${esc(asin)}"><b>Selling eligibility:</b> ${esc(e.label)}${e.at ? ` <span class="muted small">${esc(fmtTime(e.at))}</span>` : ''}
      <span class="row tight wrap"><a class="btn" href="${esc(Core.SELLER_CENTRAL_SEARCH(asin))}" target="_blank" rel="noopener noreferrer">Check in Seller Central ↗</a>
      ${e.code !== 'eligible' ? '<button type="button" data-elig="eligible">I can sell it</button>' : ''}
      ${e.code !== 'restricted' ? '<button type="button" data-elig="restricted">It’s restricted</button>' : ''}
      ${e.code !== 'unchecked' ? '<button type="button" class="ghost" data-elig="unchecked">Clear</button>' : ''}</span>
      ${e.code === 'unchecked' ? '<span class="sub muted">DealShelf can’t see your Seller Central account. Look up the ASIN there (Catalog → Add products) and mark what it says.</span>' : ''}</div>`;
  }
  // Any eligibility control on the page: buttons marked data-elig inside an element with data-elig-asin.
  document.addEventListener('click', (ev) => {
    const b = ev.target.closest && ev.target.closest('[data-elig]');
    if (!b) return;
    const box = b.closest('[data-elig-asin]');
    if (!box) return;
    ev.preventDefault();
    setEligibility(box.dataset.eligAsin, b.dataset.elig);
    const lbl = { eligible: 'you can sell it', restricted: 'restricted', unchecked: 'not checked' }[b.dataset.elig];
    showBanner(`Selling eligibility for ${esc(box.dataset.eligAsin)} saved as <b>${esc(lbl)}</b>.`);
  });
  document.addEventListener('apd:eligibility', () => { if (S.product) recompute(); });
  // A sale added in the Test Buy Tracker shows up in Deal Check's sales card straight away.
  document.addEventListener('apd:store', () => { if (S.product && S.product.asin) renderSales(); });

  // Record the Amazon price you see on the listing: becomes the latest price and is kept in its price history.
  function recordAmazonPrice(asin, value, note) {
    const it = ensureItem(asin);
    Core.addPriceHistory(it, value, nowIso(), 'manual', note || null);
    it.updatedAt = nowIso();
    Store.save('amazon-items');
    return it;
  }

  async function lookup(refresh) {
    const input = $('#lookupInput').value;
    let parsed = parseLookup(input);
    if (parsed.error) return showBanner(parsed.error, 'error');
    showBanner('');
    await storeReady;
    // A barcode (UPC/EAN/GTIN) opens the scan result: product details and the possible Amazon listings.
    if (parsed.code && window.APD.scanCode) {
      const btn = $('#lookupBtn');
      btn.disabled = true; btn.textContent = 'Looking up…';
      try { await window.APD.scanCode(parsed.code, { source: 'typed' }); }
      catch (e) { showBanner('Barcode lookup failed: ' + esc(e.message), 'error'); }
      finally { btn.disabled = false; btn.textContent = 'Check deal'; }
      return;
    }
    const btn = $('#lookupBtn');
    btn.disabled = true;
    btn.textContent = 'Looking up…';
    try {
      if (parsed.short) {
        const r = await api('/api/resolve?url=' + encodeURIComponent(parsed.short));
        parsed = parseLookup(r.url);
        if (parsed.error || parsed.short) throw new Error(parsed.error || 'Could not resolve the short link.');
      }
      let asin = parsed.asin || null;
      if (!asin && parsed.code) { const it = Store.itemByCode(parsed.code); if (it) asin = it.asin; }
      if (canKeepa() && (refresh || !(asin && productCache.get(asin)))) {
        try {
          const res = await fetchProducts(asin ? { asins: asin, refresh: refresh ? '1' : '0' } : { codes: parsed.code });
          const kp = res.products.find((p) => p.found);
          if (kp) {
            productCache.set(kp.asin, kp);
            Store.upsertFromKeepa(kp);
            asin = kp.asin;
            if (parsed.code && res.products.length > 1) showBanner(`UPC ${esc(parsed.code)} matched ${res.products.length} listings; showing ${esc(kp.asin)}. Check brand, size and pack count.`);
          } else if (asin) showBanner('Keepa has no data for ' + esc(asin) + '. You can enter the Amazon price and details by hand.');
        } catch (e) {
          if (!asin) throw e;
          showBanner('Keepa lookup failed (' + esc(e.message) + '). Showing what is saved on this computer.', 'error');
        }
      }
      if (!asin) {
        // UPC we have never seen and no connected source: ask which Amazon listing it is.
        showBanner(`UPC ${esc(parsed.code)} isn't linked to an Amazon listing yet. Enter the ASIN from the Amazon listing to link it.`);
        window.APD.editItem({ upc: parsed.code }, (item) => { $('#lookupInput').value = item.asin; lookup(false); });
        return;
      }
      const product = productFor(asin) || Core.productFromItem({ asin, upcs: parsed.code ? [parsed.code] : [], fieldSrc: {} }, null);
      // A different product starts with an empty buy cost (never the last product's cost).
      const keepOv = S.product && S.product.asin === asin ? S.ov : freshOverrides();
      setProduct(product, keepOv);
      $('#lookupInput').value = asin;
      if (product.manualOnly && !canKeepa() && !Core.amazonPrice(product)) showBanner('No connected data source. Open the listing on Amazon, record the price you see, and enter the FBA fee. Everything you type is labelled Manual with the time.');
    } catch (e) {
      showBanner(esc(e.message), 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Check deal';
    }
  }

  // Open an ASIN in Deal Check, optionally with a buy cost (used by Find Where to Buy and Product Finder).
  async function openDealCheck(asin, ov) {
    await storeReady;
    const product = productFor(asin) || Core.productFromItem({ asin, upcs: [], fieldSrc: {} }, null);
    setProduct(product, Object.assign(freshOverrides(), ov || {}));
    $('#lookupInput').value = asin;
    switchTab('single');
    window.scrollTo(0, 0);
  }

  function refreshCurrentProduct() {
    if (!S.product || !S.product.asin) return;
    const keep = S.ov;
    S.product = productFor(S.product.asin) || S.product;
    S.ov = keep;
    renderProduct();
    recompute();
  }

  // The Amazon product you're researching (Deal Check / Find Where to Buy), so offers sent from
  // the Edge extension can be attached to it. Kept in this browser.
  const RESEARCH_KEY = 'apd:research';
  function research() { const r = load(RESEARCH_KEY, null) || {}; return { current: r.current || null, recent: Array.isArray(r.recent) ? r.recent : [], at: r.at || null }; }
  function noteResearch(asin) {
    if (!asin || !/^[A-Z0-9]{10}$/.test(asin)) return;
    const r = research();
    store(RESEARCH_KEY, { current: asin, recent: [asin, ...r.recent.filter((a) => a !== asin)].slice(0, 10), at: nowIso() });
  }

  function setProduct(product, ov, savedFrom) {
    S.product = product;
    if (product && product.asin) noteResearch(product.asin);
    S.ov = Object.assign(freshOverrides(), ov || {});
    S.savedFrom = savedFrom || null;
    $('#refreshBtn').disabled = !product || !canKeepa();
    $('#wtbBtn').disabled = !product;
    $('#addBuyBtn').disabled = !product;
    $('#saveBtn').disabled = false;
    syncForm();
    renderProduct();
    recompute();
    document.dispatchEvent(new CustomEvent('apd:product', { detail: product }));
  }

  function renderProduct() {
    const p = S.product;
    const card = $('#productCard');
    if (!p) {
      card.innerHTML = '<p class="muted">Paste an Amazon US link, ASIN or UPC and click <b>Check deal</b>. Then open the listing, record the price you see, and enter the FBA fee.</p>';
      $('#pricesCard').hidden = true;
      $('#chartCard').hidden = true;
      return;
    }
    const tier = Fees.sizeTier(p.dims);
    const d = p.dims;
    const fsrc = (f) => (p.fieldSrc && p.fieldSrc[f] ? ' ' + (p.fieldSrc[f] === 'title' ? '<span class="src src-est" title="Read from the title — check it">From title</span>' : badge(p.fieldSrc[f])) : '');
    const dimTxt = d && d.lengthIn
      ? `${d.lengthIn.toFixed(1)}×${d.widthIn.toFixed(1)}×${d.heightIn.toFixed(1)} in · ${d.weightLb.toFixed(2)} lb${d.from === 'item' ? ' (item, no package data)' : d.from === 'manual' ? ' (weight you entered)' : ''}`
      : d && d.weightLb ? `${d.weightLb.toFixed(2)} lb (${d.from === 'manual' ? 'you entered' : 'Keepa'})` : 'unknown';
    const v = p.manualAmazonPrice;
    const live = !p.manualOnly && !p.fromSnapshot;
    card.innerHTML = `
      ${S.savedFrom ? `<div class="warn">Saved snapshot from ${esc(fmtTime(S.savedFrom))}. Prices are not current — click <b>Look up</b> for today's data.</div>` : ''}
      ${p.manualOnly && !v ? `<div class="warn">No price recorded yet. Open the listing on Amazon, then record the price you see and check the details below.</div>` : ''}
      ${p.fromSnapshot ? `<p class="hint">Keepa data saved on this computer ${when(p.fetchedAt)} (Keepa checked Amazon ${when(p.keepaLastUpdate)}) — not live.${canKeepa() ? ' Click <b>Refresh live</b> for current data.' : ''}</p>` : ''}
      <div class="prod">
        ${p.image ? `<img src="${esc(p.image)}" alt="" referrerpolicy="no-referrer">` : ''}
        <div class="grow">
          <div class="title">${esc(p.title || 'No title yet')}${p.title ? fsrc('title') : ''}</div>
          <dl class="kv">
            <dt>ASIN</dt><dd><a href="https://www.amazon.com/dp/${esc(p.asin)}" target="_blank" rel="noopener noreferrer">${esc(p.asin)}</a></dd>
            <dt>Brand</dt><dd>${esc(p.brand || '—')}${p.brand ? fsrc('brand') : ''}</dd>
            <dt>Size</dt><dd>${esc(p.size || '—')}${p.size ? fsrc('size') : ''}</dd>
            ${p.model ? `<dt>Model</dt><dd>${esc(p.model)}${fsrc('model')}</dd>` : ''}
            <dt>Color</dt><dd>${esc(p.color || '—')}${p.color ? fsrc('color') : ''}</dd>
            <dt>Variant</dt><dd>${esc(p.variant || '—')}${p.variant ? fsrc('variant') : ''}</dd>
            <dt>Pack count</dt><dd>${p.packCount || '—'}${p.packCount ? fsrc('packCount') : ''}</dd>
            <dt>UPC/EAN</dt><dd>${esc((p.upcList || []).slice(0, 3).join(', ') || '—')}</dd>
            <dt>Category</dt><dd>${esc(p.rootCategory || p.category || '—')}${p.rootCategory && p.category && p.category !== p.rootCategory ? ' › ' + esc(p.category) : ''}</dd>
            ${p.manualOnly ? '<dt>Demand</dt><dd><span class="muted">Data unavailable</span> <span class="muted small">(needs a connected source such as Keepa)</span></dd><dt>Competition</dt><dd><span class="muted">Data unavailable</span></dd>' : `<dt>Sales rank</dt><dd>${p.salesRank && p.salesRank.value != null ? '#' + p.salesRank.value.toLocaleString() + ' ' + badge('keepa') : '—'}</dd>
            <dt>Bought/month</dt><dd>${p.monthlySold ? esc(p.monthlySold.toLocaleString()) + '+ ' + badge('keepa') : '—'}</dd>
            <dt>New offers</dt><dd>${p.offerCountNew != null ? p.offerCountNew + ' ' + badge('keepa') : '—'}</dd>`}
            <dt>Package</dt><dd>${tier ? esc(tier.tier) + ' · ' : ''}${esc(dimTxt)}</dd>
          </dl>
          <div class="verify-box">
            <div><b>Amazon price you recorded:</b> ${v ? `${money(v.value)} ${badge('manual')} checked ${esc(fmtTime(v.checkedAt))} <span class="muted">(${esc(ago(v.checkedAt))})</span>` : '<span class="neg">none yet</span>'}</div>
            <div class="row">
              <a class="btn" href="https://www.amazon.com/dp/${esc(p.asin)}" target="_blank" rel="noopener noreferrer">1. Open listing on Amazon ↗</a>
              <input id="verifyPrice" type="number" min="0" step="0.01" placeholder="$ price you see" aria-label="Amazon price you see now">
              <button type="button" id="verifyBtn" class="primary">2. Record price</button>
              <button type="button" id="editItemBtn" class="ghost">Edit title, brand, size, UPC, pack…</button>
            </div>
          </div>
        </div>
      </div>`;
    $('#verifyBtn').addEventListener('click', () => {
      const val = num($('#verifyPrice').value);
      if (!(val > 0)) return showBanner('Type the price you see on Amazon right now.', 'error');
      recordAmazonPrice(p.asin, val);
      if (S.ov.sellRef !== 'manual') S.ov.sellRef = 'auto';
      refreshCurrentProduct();
      showBanner(`Recorded Amazon price ${money(val)} for ${esc(p.asin)} (checked ${esc(fmtTime(nowIso()))}). It's saved in the price history.`);
    });
    $('#editItemBtn').addEventListener('click', () => window.APD.editItem({ asin: p.asin }, refreshCurrentProduct));

    const pc = $('#pricesCard');
    const hist = p.priceHistory || [];
    const keepaHist = !p.manualOnly && p.history && ((p.history.buyBox || []).length || (p.history.amazon || []).length || (p.history.newLowest || []).length);
    $('#chartCard').hidden = !keepaHist; // recorded prices are drawn in Market history
    $('#chartTitle').innerHTML = `Price history ${hist.length ? badge('manual') : ''}${keepaHist ? ' ' + badge('keepa') : ''}`;
    renderPriceLog(p);
    if (p.manualOnly) { pc.hidden = true; return; }
    const rows = ['buyBox', 'amazon', 'newLowest', 'newFba', 'newFbm', 'listPrice'].map((k) => {
      const x = p.prices[k];
      const cur = x ? (x.value == null ? '<span class="muted">no offer now</span>' : money(x.value)) : '<span class="muted">no data</span>';
      return `<tr><td>${PRICE_NAMES[k]}</td><td class="num">${cur}</td><td class="num">${x && x.avg90 ? money(x.avg90.avg) : '—'}</td><td class="num">${x && x.avg90 ? money(x.avg90.min) : '—'}</td><td>${x && x.since ? when(x.since) : x && x.fromStats ? 'Keepa stats' : '—'}</td></tr>`;
    }).join('');
    pc.hidden = false;
    pc.innerHTML = `
      <div class="card-head"><h3>Latest Amazon prices ${badge('keepa')}${live ? '' : ' <span class="muted small">saved snapshot</span>'}</h3></div>
      <table class="data">
        <thead><tr><th>Price</th><th class="num">Current</th><th class="num">90-day avg</th><th class="num">90-day low</th><th>Price set</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <p class="hint">
        <b>Keepa last checked Amazon:</b> ${when(p.keepaLastUpdate)} (${esc(fmtTime(p.keepaLastUpdate))}) ·
        ${p.keepaLastPriceChange ? `<b>Last price change seen:</b> ${when(p.keepaLastPriceChange)} · ` : ''}
        <b>You fetched from Keepa:</b> ${esc(fmtTime(p.fetchedAt))}<br>
        “Price set” = when Keepa first saw the current price. Prices include shipping where noted. ${settings.buybox ? '' : 'Buy Box is off in Settings.'}
      </p>`;
  }

  // Recorded Amazon prices (newest first), with where each came from and when it was checked.
  function renderPriceLog(p) {
    const hist = (p.priceHistory || []).slice().reverse();
    const box = $('#priceLog');
    if (!hist.length) { box.innerHTML = ''; return; }
    const keepaHist = !p.manualOnly && p.history && ((p.history.buyBox || []).length || (p.history.amazon || []).length);
    box.innerHTML = `<div class="price-log">
      ${hist.length < 2 && !keepaHist ? '<p class="hint">Each price you record is a dot on the chart with its source and date. Record it again on another day to see the trend.</p>' : ''}
      <table class="data"><thead><tr><th>Amazon price you recorded</th><th>Source</th><th>Checked</th></tr></thead><tbody>
      ${hist.slice(0, 8).map((h) => `<tr><td class="num" style="text-align:left">${money(h.value)}</td><td>${badge(h.src || 'manual')}${h.note ? ' <span class="muted small">' + esc(h.note) + '</span>' : ''}</td><td>${esc(fmtTime(h.at))} <span class="muted">(${esc(ago(h.at))})</span></td></tr>`).join('')}
      </tbody></table>${hist.length > 8 ? `<p class="hint">Showing the latest 8 of ${hist.length}.</p>` : ''}</div>`;
  }

  // Market history: price, Best Sellers Rank, list position and ratings from dated readings of this ASIN.
  function renderMarket(p, r) {
    const card = $('#marketCard'); if (!card || !window.TrendChart) return;
    card.hidden = false;
    const obs = (Store.observations || []).filter((o) => o.asin === p.asin);
    const rec = (p.priceHistory || []).map((h) => ({ at: h.at, value: h.value, srcLabel: (SRC_LABEL[h.src || 'manual'] || 'Manual') + ' price you recorded' }));
    window.TrendChart.render($('#marketChart'), window.TrendChart.metricsFrom(obs, rec), {
      ref: r && r.buyCost && r.breakEven ? { value: r.breakEven, label: 'Your break-even' } : null,
      empty: 'No dated readings for this product yet. Record the Amazon price you see (above), or collect its Amazon page from Edge — each reading is added here with its date, so the trend builds over time.',
    });
  }
  function renderChart(r) {
    const p = S.product;
    if (!p) return;
    renderMarket(p, r);
    const css = getComputedStyle(document.documentElement);
    const H = p.history || {};
    const mine = (p.priceHistory || []).map((h) => [new Date(h.at).getTime(), h.value, { srcLabel: SRC_LABEL[h.src || 'manual'] || 'Manual', note: h.note || '' }]).filter((x) => isFinite(x[0])).sort((a, b) => a[0] - b[0]);
    const series = [
      { key: 'buyBox', label: 'Buy Box (Keepa)', color: css.getPropertyValue('--series-1').trim(), points: H.buyBox || [] },
      { key: 'amazon', label: 'Amazon (Keepa)', color: css.getPropertyValue('--series-2').trim(), points: H.amazon || [] },
      { key: 'newLowest', label: 'Lowest New (Keepa)', color: css.getPropertyValue('--series-3').trim(), points: H.newLowest || [] },
    ].filter((x) => x.points.length);
    if (mine.length) series.push({ key: 'mine', label: 'Prices you recorded (Manual)', color: css.getPropertyValue('--series-4').trim(), points: mine, markers: true });
    if (!series.length) { $('#chart').innerHTML = ''; return; }
    window.PriceChart.render($('#chart'), {
      days: S.chartDays,
      series,
      refLines: r && r.buyCost && r.breakEven ? [{ value: r.breakEven, label: 'Break-even' }] : [],
    });
  }

  // Put effective values into inputs (only for fields the user hasn't typed, unless force).
  const FIELD_MAP = { buyCost: '#buyCost', inbound: '#inbound', prep: '#prep', other: '#other', feeManual: '#feeManual', refPct: '#refPct', fbmShip: '#fbmShip' };
  function syncForm() {
    for (const [key, sel] of Object.entries(FIELD_MAP)) $(sel).value = S.ov[key] ? S.ov[key].value : '';
    $('#sellRef').value = S.ov.sellRef || 'auto';
    $('#sellManual').value = S.ov.sellManual ? S.ov.sellManual.value : '';
    $('#feeSource').value = S.ov.feeSource || '';
    $$('#modeSeg button').forEach((b) => b.classList.toggle('active', b.dataset.mode === (S.ov.mode || 'FBA')));
  }

  function syncDefaults(r) {
    const set = (sel, key, val) => {
      const el = $(sel);
      if (S.ov[key] || document.activeElement === el) return;
      el.value = val == null ? '' : (+val).toFixed(2).replace(/\.00$/, '.00');
    };
    set('#inbound', 'inbound', r.inbound.value);
    set('#prep', 'prep', r.prep.value);
    set('#other', 'other', r.other.value);
    set('#fbmShip', 'fbmShip', r.fbmShip.value);
    if (!S.ov.refPct && document.activeElement !== $('#refPct')) $('#refPct').value = r.refPct.value;
    if (!S.ov.feeManual && document.activeElement !== $('#feeManual')) $('#feeManual').value = r.feeSource === 'manual' ? '' : r.fee.value != null ? r.fee.value.toFixed(2) : '';
    $('#feeSource').value = r.feeSource;
    if (!S.ov.sellManual && document.activeElement !== $('#sellManual')) $('#sellManual').value = r.sell && S.ov.sellRef !== 'manual' ? r.sell.value.toFixed(2) : '';
  }

  function srcLine(v, extra) {
    if (!v) return '';
    let s = badge(v.src);
    if (v.src === 'manual' && v.at) s += ` ${esc(v.verb || 'entered')} ${esc(fmtTime(v.at))}`;
    if (v.src === 'csv' && v.note) s += ` ${esc(v.note)}`;
    if (v.note && v.src !== 'csv') s += ` ${esc(v.note)}`;
    if (extra) s += ' ' + extra;
    return s;
  }

  // Is the item you're buying confirmed to be this exact Amazon product? Profit waits until it is.
  function dealMatch() {
    const bc = S.ov.buyCost;
    const asin = S.product && S.product.asin;
    if (!asin) return { ok: true, text: '' };
    if (bc && bc.match) {
      const m = bc.match;
      return m.confirmed
        ? { ok: true, src: 'confirmed', text: m.by === 'upc' ? `Matched by UPC${m.at ? ' ' + when(m.at) : ''}: ${esc(m.ref || 'the item')} carries the same UPC as this Amazon listing.${m.packsAssumed ? ' <b>Pack counts not checked yet.</b>' : ''}` : `Confirmed by you${m.at ? ' ' + when(m.at) : ''}: ${esc(m.ref || 'the offer')} is this Amazon product.` }
        : { ok: false, src: 'review', text: `${esc(m.ref || 'This offer')} is not a confirmed match yet — confirm it in the Amazon Verification panel or with <b>Check match…</b> in Where to Buy.` };
    }
    const it = Store.items[asin];
    if (it && it.manualMatch && it.manualMatch.at) return { ok: true, src: 'manual', manual: true, text: `You confirmed ${when(it.manualMatch.at)} that the item you’re buying is this exact Amazon product.` };
    return { ok: false, src: 'review', manual: true, text: 'Confirm that the item you’re buying is this exact Amazon product (same brand, size, color/variant and pack count).' };
  }
  function renderMatchField(dm) {
    const box = $('#matchMeta');
    if (!box) return;
    const asin = S.product && S.product.asin;
    box.innerHTML = !asin ? '<span class="muted">Look up a product first.</span>'
      : `${badge(dm.ok ? 'confirmed' : 'review')} ${dm.text}${dm.manual ? `<label class="check"><input type="checkbox" id="manualMatch" ${dm.ok ? 'checked' : ''}> I checked: the item I’m buying is this exact Amazon product</label>` : ''}`;
    const cb = $('#manualMatch');
    if (cb) cb.addEventListener('change', () => {
      const it = ensureItem(asin);
      it.manualMatch = cb.checked ? { at: nowIso() } : null;
      Store.save('amazon-items');
      recompute();
    });
  }

  function recompute() {
    const dm = dealMatch();
    S.ov.needMatch = Boolean(S.product && S.product.asin && !dm.ok);
    const r = resolve(S.product, S.ov);
    renderMatchField(dm);
    syncDefaults(r);
    $('#fbaFeeField').hidden = r.mode === 'FBM';
    $('#fbmField').hidden = r.mode !== 'FBM';

    // Meta lines
    if (r.sell) {
      let extra = esc(r.sell.label);
      if (r.sell.since) extra += ` · price set ${when(r.sell.since)}`;
      if (r.sell.src === 'keepa' && S.product) extra += ` · Keepa checked ${when(S.product.keepaLastUpdate)}`;
      if (r.sell.other) extra += `<br>Also: ${badge(r.sell.other.source)} ${money(r.sell.other.value)} ${esc(r.sell.other.label)}, checked ${when(r.sell.other.checkedAt)}`;
      $('#sellMeta').innerHTML = srcLine({ src: r.sell.src, at: r.sell.at, verb: r.sell.verb, note: r.sell.src === 'csv' ? r.sell.note : null }, extra);
    } else {
      $('#sellMeta').innerHTML = S.ov.sellRef === 'manual' ? 'Type a what-if selling price.' : S.product ? '<span class="neg">No Amazon price yet.</span> Record the price you verified on Amazon (left), or type a what-if price.' : 'Look up a product, or type a what-if price.';
    }
    $('#buyCostMeta').innerHTML = r.buyCost ? srcLine(r.buyCost, r.buyCost.note ? esc(r.buyCost.note) : '') : `${badge('missing')} <span class="neg">Required — enter what you pay per Amazon unit (blank is not $0).</span>`;
    $('#buyCost').classList.toggle('need', !r.buyCost && Boolean(S.product || r.sell));
    for (const [sel, v] of [['#inbound', r.inbound], ['#prep', r.prep], ['#other', r.other], ['#fbmShip', r.fbmShip], ['#refPct', r.refPct]]) $(sel).classList.toggle('is-default', v.src === 'default');
    renderDefaultsStrip(r);
    $('#inboundMeta').innerHTML = srcLine(r.inbound);
    $('#prepMeta').innerHTML = srcLine(r.prep);
    $('#otherMeta').innerHTML = srcLine(r.other);
    $('#fbmMeta').innerHTML = srcLine(r.fbmShip);
    $('#refMeta').innerHTML = srcLine(r.refPct, r.refPct.src === 'keepa' ? 'Keepa’s rate for this category' : r.refPct.src === 'default' ? 'Most categories are 15%; some are 8%, 12% or tiered' : '');

    const est = r.sell ? r.rateCardAt(r.sell.value) : null;
    const estTxt = est ? `Rate card at this price: ${money(est.fee)} (${esc(est.tier)}, ${est.billableLb.toFixed(2)} lb billable, ${esc(est.band)}${est.fuel ? ', +3.5% fuel' : ''}${est.peak ? ', +$' + est.peak.toFixed(2) + ' peak' : ''})` : '';
    if (r.feeSource === 'keepa') {
      $('#feeMeta').innerHTML = `${badge('keepa')} ${money(r.fee.value)} Keepa’s current FBA fee for this item. ${estTxt ? '<br>' + badge('est') + ' ' + estTxt : ''}`;
    } else if (r.feeSource === 'ratecard') {
      $('#feeMeta').innerHTML = `${badge('est')} ${estTxt || 'Needs Keepa package size.'}${S.product && S.product.keepaFbaFee ? '<br>' + badge('keepa') + ' Keepa fee: ' + money(S.product.keepaFbaFee) : ''}`;
    } else {
      $('#feeMeta').innerHTML = r.fee.missing
        ? `${badge('missing')} <span class="neg">No FBA fee yet.</span> Enter the fee from Amazon’s Revenue Calculator (Seller Central).` + (estTxt ? '<br>' + badge('est') + ' ' + estTxt : '')
        : srcLine(r.fee) + (estTxt ? '<br>' + badge('est') + ' ' + estTxt : '');
    }

    syncTargets();
    renderResults(r);
    renderDealSheet(r, dm);
    renderSales();
    renderScenarios(r);
    renderChart(r);
    updateCustom(r);
    S.lastResolved = r;
  }

  // The defaults from Settings that this calculation is using, in one place, with a button to change them.
  function renderDefaultsStrip(r) {
    const used = [];
    if (r.inbound.src === 'default') used.push(`Ship to Amazon ${settings.inboundUnit === 'unit' ? money(settings.inbound) + '/unit' : money(settings.inbound) + '/lb'}`);
    if (r.prep.src === 'default') used.push(`Prep ${money(r.prep.value)}`);
    if (r.other.src === 'default') used.push(`Other ${money(r.other.value)}`);
    if (r.mode === 'FBM' && r.fbmShip.src === 'default') used.push(`FBM shipping ${money(r.fbmShip.value)}`);
    if (r.refPct.src === 'default') used.push(`Referral ${r.refPct.value}%`);
    used.push(`Sales tax ${settings.taxPct || 0}%`);
    $('#defaultsStrip').innerHTML = `<span class="src src-default">Default</span> <b>Using your defaults:</b> ${used.map(esc).join(' · ')} <button type="button" class="link" id="editDefaultsBtn">Change defaults</button> <span class="muted small">Type in a box below to override it for this product.</span>`;
    $('#editDefaultsBtn').addEventListener('click', () => { switchTab('settings'); const el = $('#setInbound'); if (el) { el.scrollIntoView({ block: 'center' }); el.focus(); } });
  }

  function renderResults(r) {
    const out = $('#results');
    if (!r.sell || !(r.sell.value > 0)) { out.innerHTML = '<p class="muted">Enter or look up a selling price to see profit.</p>'; return; }
    const n = r.now;
    const warn = [];
    warn.push(...r.warnings);
    if (Fees.isRateCardStale()) warn.push(`The built-in rate card is for 2026 (valid until ${Fees.RATE_CARD.validUntil}). Amazon has new fees — update public/fees.js or use Keepa's fee / Manual.`);
    if (r.mode === 'FBA' && r.feeSource === 'keepa' && feeOpts().peak !== false && isPeak()) warn.push('Holiday peak fees (Oct 15 – Jan 14) may not be included in Keepa’s fee. Switch to the rate-card estimate to include them.');

    const feeLabel = r.mode === 'FBM' ? 'Your shipping (FBM)' : 'FBA fulfillment fee';
    const feeSrc = r.mode === 'FBM' ? r.fbmShip.src : r.fee.missing ? 'missing' : r.fee.src;
    const ok = r.verdictReady;
    const need = !ok ? `<div class="need-box"><b>${!r.buyCost ? 'Enter buy cost' : 'Not calculated yet'}</b> — profit, ROI, margin, break-even and the target verdict are held back until DealShelf has: ${r.missing.map((m) => `<b>${esc(m)}</b>`).join(', ')}.${!r.buyCost ? ' An empty cost is never counted as $0.' : ''}${r.maxBuy && r.maxBuy.value > 0 && !r.fee.missing ? ` To hit your target, pay at most <b>${money(r.maxBuy.value)}</b> per Amazon unit.` : ''} ${!r.buyCost ? '<button type="button" class="primary" id="focusBuyCost">Enter buy cost</button>' : ''}</div>` : '';
    const units = Math.max(1, Math.round(num($('#plannedUnits') && $('#plannedUnits').value) || 1));
    out.innerHTML = `${need}
      <div class="big-row">
        <div class="big"><div class="lbl">Profit per unit</div><div class="val ${ok ? signCls(n.profit) : ''}">${ok ? money(n.profit) : '—'}</div></div>
        <div class="big"><div class="lbl">ROI</div><div class="val">${ok ? pctFmt(n.roi) : '—'}</div></div>
        <div class="big"><div class="lbl">Margin</div><div class="val">${ok ? pctFmt(n.margin) : '—'}</div></div>
        <div class="big"><div class="lbl">Break-even price</div><div class="val">${ok ? money(r.breakEven) : '—'}</div></div>
      </div>
      <div class="plan-total">${ok ? `Estimated total profit for <b>${units}</b> planned Amazon unit${units === 1 ? '' : 's'}: <b class="${signCls(n.profit * units)}">${money(Fees.round2(n.profit * units))}</b> <span class="muted">(${units} × ${money(n.profit)}; total buy cost ${money(Fees.round2(r.buyCost.value * units))})</span>` : '<span class="muted">Estimated total profit for the planned order appears once the numbers above are complete.</span>'}</div>
      ${targetBox(r)}
      ${dropBoxes(r)}
      <table class="data breakdown">
        <thead><tr><th>Number used</th><th>Source · checked</th><th class="num">Per unit</th></tr></thead>
        <tr><td>Selling price</td><td>${badge(r.sell.src)} ${stamp(r.sell.at || r.sell.checkedAt)}</td><td class="num">${money(n.price)}</td></tr>
        <tr><td>− Referral fee (${(+r.refPct.value).toFixed(1)}%, min $0.30)</td><td>${badge(r.refPct.src)} ${stamp(r.refPct.at)}</td><td class="num">${money(-n.referral)}</td></tr>
        <tr><td>− ${feeLabel}</td><td>${badge(feeSrc)} ${stamp(r.mode === 'FBM' ? r.fbmShip.at : r.fee.at)}</td><td class="num">${r.mode === 'FBA' && r.fee.missing ? '<span class="neg">Enter FBA fee</span>' : money(-n.fulfillment)}</td></tr>
        <tr><td>− Buy cost${r.buyCost && r.buyCost.note ? `<span class="sub">${esc(r.buyCost.note)}</span>` : ''}</td><td>${r.buyCost ? badge(r.buyCost.src) + ' ' + stamp(r.buyCost.at) : badge('missing')}</td><td class="num">${r.buyCost ? money(-r.buyCost.value) : '<span class="neg">Enter buy cost</span>'}</td></tr>
        <tr><td>− Ship to Amazon</td><td>${badge(r.inbound.src)} ${stamp(r.inbound.at)}</td><td class="num">${money(-r.inbound.value)}</td></tr>
        <tr><td>− Prep</td><td>${badge(r.prep.src)} ${stamp(r.prep.at)}</td><td class="num">${money(-r.prep.value)}</td></tr>
        <tr><td>− Other</td><td>${badge(r.other.src)} ${stamp(r.other.at)}</td><td class="num">${money(-r.other.value)}</td></tr>
        <tr class="total"><td>Profit per unit</td><td>${badge('calc')}</td><td class="num ${ok ? signCls(n.profit) : ''}">${ok ? money(n.profit) : '—'}</td></tr>
      </table>
      ${warn.map((w) => `<div class="warn">${esc(w)}</div>`).join('')}`;
    const fb = $('#focusBuyCost');
    if (fb) fb.addEventListener('click', () => { const el = $('#buyCost'); el.scrollIntoView({ block: 'center' }); el.focus(); });
  }


  // ---------- Deal analysis: every cost line with its source and time, and what blocks "Ready to buy" ----------
  function renderDealSheet(r, dm) {
    const card = $('#dealSheetCard');
    if (!card) return;
    if (!S.product || !r.sell) { card.hidden = true; return; }
    card.hidden = false;
    const bc = S.ov.buyCost || {};
    const P = r.buyCost && r.buyCost.parts ? r.buyCost.parts : null;
    const n = r.now;
    const ok = r.verdictReady;
    const units = Math.max(1, Math.round(num($('#plannedUnits') && $('#plannedUnits').value) || 1));
    const feeMissing = r.mode === 'FBA' ? Boolean(r.fee.missing) : !(r.fbmShip.value > 0) && r.fbmShip.src === 'default';
    const m = bc.match || null;
    const matchState = dm.ok ? 'confirmed' : 'uncertain';
    const sheet = Core.dealSheet({
      sell: { value: r.sell.value, src: r.sell.src, at: r.sell.at || r.sell.checkedAt || (r.sell.src === 'keepa' ? S.product.keepaLastUpdate : null) },
      buy: r.buyCost ? { value: r.buyCost.value, src: r.buyCost.src, at: r.buyCost.at } : null,
      parts: P, fees: { missing: feeMissing }, mode: r.mode, match: matchState, packsAssumed: Boolean(m && m.packsAssumed), eligibility: eligibility(S.product.asin).code,
      profit: ok ? n.profit : null, roi: ok ? n.roi : null, margin: ok ? n.margin : null,
      plannedUnits: units, targetProfit: settings.targetProfit, targetRoi: settings.targetRoi, staleDays: settings.staleDays || 7,
    });
    const cls = sheet.ready ? 'ready-yes' : sheet.status.startsWith('Checks pass') ? 'ready-target' : 'ready-no';
    $('#dealReady').innerHTML = `<span class="ready-badge ${cls}">${sheet.ready ? '✓ ' : ''}${esc(sheet.status)}</span>`;
    const src = (s, at) => { const t = at || (s === 'keepa' ? S.product.keepaLastUpdate : null); return `${badge(s)} ${t ? esc(fmtTime(t)) : s === 'default' ? '<span class="muted">from Settings</span>' : '<span class="muted">no date</span>'}`; };
    const na = (t) => `<span class="na">${esc(t)}</span>`;
    const rows = [];
    const row = (label, val, source, cls2 = '') => rows.push(`<tr class="${cls2}"><td>${label}</td><td class="num">${val}</td><td class="src">${source}</td></tr>`);
    row('Amazon selling price', money(r.sell.value), src(r.sell.src, r.sell.at || r.sell.checkedAt || (r.sell.src === 'keepa' ? S.product.keepaLastUpdate : null)));
    if (P) {
      row('Where to buy', P.url ? `<a href="${esc(P.url)}" target="_blank" rel="noopener noreferrer">${esc(P.store || 'Supplier')} ↗</a>` : esc(P.store || '—'), P.ref ? esc(P.ref) : '');
      row(`Supplier price${P.caseQty > 1 ? ' (per unit)' : ''}`, P.price != null ? money(P.price) : na('missing'), src(P.priceSrc, P.checkedAt));
      if (P.ratio && P.ratio !== 1) row('Supplier units per Amazon unit', esc(String(+P.ratio.toFixed(3))), badge('calc'));
      row('Shipping to you', `${money(P.shipping || 0)}${P.buyQty > 1 ? ` <span class="sub">for ${esc(P.buyQty)}</span>` : ''}`, P.shipping ? src(P.priceSrc, P.checkedAt) : `${badge(P.priceSrc)} <span class="muted">none entered</span>`);
      row(`Sales tax (${esc(P.taxPct || 0)}%)`, sheet.taxPerUnit != null ? money(sheet.taxPerUnit) : na('—'), P.taxPct ? badge(P.priceSrc === 'csv' ? 'default' : P.priceSrc) : `${badge('default')} <span class="muted">0% — set in Settings</span>`);
    } else if (r.buyCost) {
      row('Where to buy', na('Not recorded — the cost was typed in'), '');
    }
    row('<b>Delivered cost per Amazon unit</b>', r.buyCost ? `<b>${money(r.buyCost.value)}</b>` : na('missing'), r.buyCost ? src(r.buyCost.src, r.buyCost.at) : badge('missing'));
    const stock = P ? Core.stockState(P.stock) : null;
    if (P) row('Stock at supplier', stock ? esc(stock) + (P.stock && P.stock !== stock ? ` <span class="sub">${esc(P.stock)}</span>` : '') : na('Unknown'), stock ? src(P.priceSrc, P.checkedAt) : '');
    if (sheet.plan) {
      const pl = sheet.plan;
      const mins = [P.caseQty > 1 ? `case of ${P.caseQty}` : '', P.minUnits ? `min ${P.minUnits} units` : '', P.minDollars ? `min ${money(P.minDollars)}` : ''].filter(Boolean).join(' · ') || 'no minimum recorded';
      row('Quantity to order', `${esc(pl.supplierUnits)} supplier unit${pl.supplierUnits === 1 ? '' : 's'}`, `<span class="muted">${esc(mins)}${pl.notes && pl.notes.length ? ' — ' + esc(pl.notes.join('; ')) : ''}</span>`);
      if (pl.total != null) row('Order total (with tax and shipping)', money(pl.total), badge('calc'));
    } else row('Quantity / minimum order', `${units} Amazon unit${units === 1 ? '' : 's'}`, P ? '' : '<span class="muted">no supplier minimum recorded</span>');
    row('Prep', money(r.prep.value), src(r.prep.src, r.prep.at));
    if (r.mode === 'FBA') row('Shipping to Amazon', money(r.inbound.value), src(r.inbound.src, r.inbound.at));
    else row('Shipping to the customer (FBM)', money(r.fbmShip.value), src(r.fbmShip.src, r.fbmShip.at));
    if (r.other.value) row('Other costs', money(r.other.value), src(r.other.src, r.other.at));
    if (n) {
      row(`Amazon referral fee (${(+r.refPct.value).toFixed(1)}%)`, money(n.referral), src(r.refPct.src, r.refPct.at));
      if (r.mode === 'FBA') row('Amazon FBA fee', r.fee.missing ? '<span class="neg">missing</span>' : money(n.fulfillment), r.fee.missing ? badge('missing') : src(r.fee.src, r.fee.at));
    }
    row('Profit per unit', ok ? `<span class="${signCls(n.profit)}">${money(n.profit)}</span>` : na('—'), badge('calc'), 'total');
    row('Margin', ok ? pctFmt(n.margin) : na('—'), badge('calc'), 'sub');
    row('ROI', ok ? pctFmt(n.roi) : na('—'), badge('calc'), 'sub');
    row('Break-even Amazon price', ok ? money(r.breakEven) : na('—'), badge('calc'), 'sub');
    const tp = sheet.totalProfit;
    row(`Total profit for ${sheet.plan ? sheet.plan.amazonUnits || units : units} planned unit${units === 1 ? '' : 's'}`, tp != null ? `<b class="${signCls(tp)}">${money(tp)}</b>` : na('—'), badge('calc'), 'total');
    const flags = sheet.flags.map((f) => `<li class="${f.blocking ? 'block' : 'note'}">${esc(f.text)}</li>`).join('');
    $('#dealSheet').innerHTML = `${flags ? `<ul class="flag-list">${flags}</ul>` : '<p class="pos small">Every check passed: confirmed match, selling eligibility, fees, fresh prices and stock.</p>'}
      ${eligibilityControl(S.product.asin)}
      <table class="data ds-table"><thead><tr><th>Item</th><th class="num">Amount</th><th>Source · last checked</th></tr></thead><tbody>${rows.join('')}</tbody></table>
      <p class="hint">“Ready to buy” needs a confirmed match, selling eligibility you checked in Seller Central, the Amazon fee, prices checked within ${esc(settings.staleDays || 7)} days, stock that isn’t out, and your profit and ROI targets.</p>`;
  }

  // ---------- Sales & revenue: measured where a source provides them, labelled estimates otherwise ----------
  function renderSales() {
    const card = $('#salesCard');
    if (!card) return;
    if (!S.product || !S.product.asin) { card.hidden = true; return; }
    card.hidden = false;
    const own = [];
    for (const t of Store.testBuys || []) if (t.asin === S.product.asin) for (const s of t.sales || []) own.push(s);
    const e = Core.salesEstimate(S.product, { own });
    const cell = (v, isMoney) => {
      if (v.value == null) return '<span class="na">Unavailable</span>';
      const shown = isMoney ? money(v.value) : Number(v.value).toLocaleString('en-US');
      return `<div class="big">${v.min ? 'at least ' : ''}${shown}</div><div class="kind-${v.kind}">${esc(v.kind)}${v.kind === 'estimate' ? ' · ' + esc(v.confidence) + ' confidence' : ''}</div>`;
    };
    const how = (v) => (v.value == null ? '' : `<div class="small">${esc(v.method)}</div><div class="small muted">${esc(v.source)}${v.at ? ' · ' + esc(fmtTime(v.at)) : ''}</div>`);
    const per = [['week', 'Past week'], ['month', 'Past month'], ['year', 'Past year']];
    const body = per.map(([k, lbl]) => {
      const p = e.periods[k];
      return `<tr><th>${lbl}</th><td>${cell(p.units)}${how(p.units)}</td><td>${cell(p.revenue, true)}${how(p.revenue)}</td></tr>`;
    }).join('');
    const ownRows = per.map(([k, lbl]) => { const o = e.own[k]; return o ? `<tr><th>${lbl}</th><td>${o.units}</td><td>${money(o.revenue)}</td></tr>` : ''; }).join('');
    const why = !e.hasDemand ? `<p class="small muted">${esc(e.periods.month.units.why)}${!PHONE && !canKeepa() ? ' Connect Keepa in Settings to see Amazon’s “bought in past month” figure and sales-rank drops.' : PHONE ? ' Keepa works in the computer version.' : ''}</p>` : '';
    $('#salesBody').innerHTML = `<p class="small">All sellers on this Amazon listing combined (not your own sales).</p>
      <table class="sales-grid"><thead><tr><th></th><th>Units sold</th><th>Estimated Amazon revenue</th></tr></thead><tbody>${body}</tbody></table>${why}
      ${ownRows ? `<h4 class="group-title">Your own sales (Test Buy Tracker)</h4><table class="sales-grid"><thead><tr><th></th><th>Units</th><th>Revenue</th></tr></thead><tbody>${ownRows}</tbody></table><p class="small"><span class="kind-measured">measured</span> from the sales you entered.</p>` : ''}`;
  }

  const stamp = (at) => (at ? `<span class="sub">${esc(fmtTime(at))}</span>` : '');
  // Profit if the Amazon price drops 10% or 20% (fees re-estimated where the fee depends on price).
  function dropBoxes(r) {
    if (!r.verdictReady || !r.sell) return '';
    const cell = (d) => {
      const price = Fees.round2(r.sell.value * (1 - d / 100));
      const x = r.model.at(price);
      return `<div><div class="lbl">If the price drops ${d}% (to ${money(price)})</div><div class="val ${signCls(x.profit)}">${money(x.profit)} profit</div><div class="sub">ROI ${pctFmt(x.roi)}</div></div>`;
    };
    return `<div class="drops">${cell(10)}${cell(20)}</div>`;
  }

  function targetBox(r) {
    const mb = r.maxBuy;
    if (!mb) return '';
    const tgt = `Your target: ${money(settings.targetProfit)} profit and ${settings.targetRoi}% ROI per unit`;
    if (mb.value <= 0) return `<div class="target bad"><div><div class="lbl">Max buy price for your target</div><div class="val">Not reachable</div><div class="sub">${esc(tgt)}. At ${money(r.sell.value)} the fees and costs leave too little.</div></div></div>`;
    let verdict = !r.buyCost ? '<b class="neg">Enter buy cost</b> <span class="muted">for a verdict</span>' : `<span class="muted">Enter the ${esc(r.missing.join(' and '))} for a verdict</span>`;
    let cls = 'pending';
    if (r.verdictReady) {
      const diff = Fees.round2(mb.value - r.buyCost.value);
      cls = diff >= 0 ? 'ok' : 'bad';
      verdict = diff >= 0 ? `<b class="pos">✓ Meets target</b> — you pay ${money(diff)} less than the max` : `<b class="neg">✗ Misses target</b> — you pay ${money(-diff)} more than the max`;
    }
    return `<div class="target ${cls}">
      <div><div class="lbl">Max buy price for your target (per Amazon unit)</div><div class="val">${money(mb.value)}</div>
      <div class="sub">${esc(tgt)} · the highest price that meets both · limited by ${mb.limitedBy === 'roi' ? 'ROI' : 'profit'} · including tax and shipping to you</div></div>
      <div class="verdict">${verdict}</div></div>`;
  }

  function syncTargets() {
    if (document.activeElement !== $('#dcTargetProfit')) $('#dcTargetProfit').value = settings.targetProfit;
    if (document.activeElement !== $('#dcTargetRoi')) $('#dcTargetRoi').value = settings.targetRoi;
  }
  ['#dcTargetProfit', '#dcTargetRoi'].forEach((sel) => $(sel).addEventListener('input', () => {
    const v = num($(sel).value);
    if (v == null || v < 0) return;
    settings[sel === '#dcTargetProfit' ? 'targetProfit' : 'targetRoi'] = v;
    store('apd.settings', settings);
    fillSettings();
    recompute();
    document.dispatchEvent(new CustomEvent('apd:settings'));
  }));

  function isPeak() {
    const d = nowIso().slice(0, 10);
    return d >= Fees.RATE_CARD.peak.start && d <= Fees.RATE_CARD.peak.end;
  }

  function scenarioRows(r) {
    if (!r.sell || !(r.sell.value > 0)) return [];
    const p0 = r.sell.value;
    const rows = [{ label: 'Current price', price: p0, src: r.sell.src }];
    for (const d of [5, 10, 15, 20, 25, 30]) rows.push({ label: `−${d}%`, price: Fees.round2(p0 * (1 - d / 100)), hl: d === 10 || d === 20 });
    const key = r.sell.key || 'buyBox';
    const stats = S.product && S.product.prices[key] && S.product.prices[key].avg90;
    if (stats) {
      rows.push({ label: `90-day low (${PRICE_NAMES[key]})`, price: stats.min, src: 'keepa', note: stats.minAt ? 'on ' + new Date(stats.minAt).toLocaleDateString() : '' });
      rows.push({ label: `90-day average (${PRICE_NAMES[key]})`, price: stats.avg, src: 'keepa' });
    }
    if (r.breakEven && r.verdictReady) rows.push({ label: 'Break-even', price: r.breakEven, src: 'calc' });
    return rows;
  }

  function renderScenarios(r) {
    const out = $('#scenarios');
    const rows = scenarioRows(r);
    if (!rows.length) { out.innerHTML = '<p class="muted">Needs a selling price.</p>'; return; }
    const body = rows.map((row) => {
      const x = r.model.at(row.price);
      const drop = row.price - r.sell.value;
      return `<tr class="${row.hl ? 'hl' : ''}">
        <td>${esc(row.label)} ${row.src ? badge(row.src) : ''}${row.note ? `<span class="sub">${esc(row.note)}</span>` : ''}</td>
        <td class="num">${money(row.price)}${drop < -0.004 ? `<span class="sub">${money(drop)}</span>` : ''}</td>
        <td class="num">${money(x.fees)}</td>
        <td class="num ${r.verdictReady ? signCls(x.profit) : ''}">${r.verdictReady ? money(x.profit) : '—'}</td>
        <td class="num">${r.verdictReady ? pctFmt(x.roi) : '—'}</td>
        <td class="num">${r.verdictReady ? money(x.profit - r.now.profit) : '—'}</td>
        <td class="num">${(() => { const m = r.maxBuyAt(row.price); return m.value > 0 ? money(m.value) : '<span class="neg">n/a</span>'; })()}</td>
      </tr>`;
    }).join('');
    let note = r.verdictReady ? '' : `<p class="hint neg">Profit columns wait for the ${esc(r.missing.join(', '))}.</p>`;
    if (r.mode === 'FBA' && r.fee.missing) {
      note = '<p class="hint neg">No FBA fee recorded, so these profits leave the FBA fee out.</p>';
    } else if (r.mode === 'FBA' && r.feeSource !== 'ratecard') {
      note = `<p class="hint">FBA fee held at ${money(r.fee.value)} for every price. Amazon charges a lower fee under $10 and a higher one over $50 — choose “Estimate from 2026 rate card” to model that.</p>`;
    } else if (r.mode === 'FBA') {
      note = '<p class="hint">FBA fee re-estimated at each price (Amazon’s fee changes at $10 and $50).</p>';
    }
    out.innerHTML = `<table class="data">
      <thead><tr><th>Scenario</th><th class="num">Price</th><th class="num">Amazon fees</th><th class="num">Profit/unit</th><th class="num">ROI</th><th class="num">vs now</th><th class="num" title="Most you can pay per unit and still hit your profit and ROI target at this price">Max buy price</th></tr></thead>
      <tbody>${body}</tbody></table>${note}`;
  }

  function updateCustom(r) {
    const v = num($('#customPrice').value);
    const out = $('#customOut');
    if (v == null || !r.model) { out.textContent = ''; return; }
    const x = r.model.at(v);
    if (!r.buyCost) { out.innerHTML = `Amazon fees ${money(x.fees)} · <span class="neg">enter buy cost for profit</span>`; return; }
    if (!r.verdictReady) { out.innerHTML = `Amazon fees ${money(x.fees)} · <span class="neg">needs the ${esc(r.missing.join(', '))}</span>`; return; }
    out.innerHTML = `fees ${money(x.fees)} · profit <b class="${signCls(x.profit)}">${money(x.profit)}</b> · ROI ${pctFmt(x.roi)}`;
  }

  // ---------------- single product events ----------------
  function bindNum(sel, key) {
    const el = $(sel);
    el.addEventListener('input', () => {
      const v = num(el.value);
      S.ov[key] = v != null && v >= 0 ? { value: v, src: 'manual', at: nowIso() } : null;
      recompute();
    });
    el.addEventListener('blur', () => { if (!S.ov[key]) recompute(); });
  }
  bindNum('#buyCost', 'buyCost');
  bindNum('#inbound', 'inbound');
  bindNum('#prep', 'prep');
  bindNum('#other', 'other');
  bindNum('#fbmShip', 'fbmShip');
  bindNum('#refPct', 'refPct');
  $('#feeManual').addEventListener('input', () => {
    const v = num($('#feeManual').value);
    S.ov.feeManual = v != null && v >= 0 ? { value: v, src: 'manual', at: nowIso() } : null;
    S.ov.feeSource = 'manual';
    recompute();
  });
  // The official fee estimate (and referral %) you type is saved to the product, so Find Where to Buy,
  // Scan Supplier List and the Buy List use it too.
  function saveItemNumber(sel, field) {
    if (!S.product || !S.product.asin) return;
    const raw = $(sel).value.trim();
    const v = num(raw);
    const it = ensureItem(S.product.asin);
    const before = it[field] ? it[field].value : null;
    const next = raw === '' ? null : v != null && v >= 0 ? v : before;
    if (next === before) return;
    it[field] = next == null ? null : { value: next, checkedAt: nowIso() };
    it.updatedAt = nowIso();
    Store.save('amazon-items');
    S.product = productFor(S.product.asin) || S.product;
  }
  $('#feeManual').addEventListener('change', () => saveItemNumber('#feeManual', 'manualFbaFee'));
  $('#refPct').addEventListener('change', () => { if (S.ov.refPct) saveItemNumber('#refPct', 'manualReferralPct'); });
  $('#feeSource').addEventListener('change', () => { S.ov.feeSource = $('#feeSource').value; recompute(); });
  $('#sellRef').addEventListener('change', () => { S.ov.sellRef = $('#sellRef').value; recompute(); });
  $('#sellManual').addEventListener('input', () => {
    const v = num($('#sellManual').value);
    S.ov.sellManual = v != null && v > 0 ? { value: v, src: 'manual', at: nowIso() } : null;
    S.ov.sellRef = 'manual';
    $('#sellRef').value = 'manual';
    recompute();
  });
  $$('#modeSeg button').forEach((b) => b.addEventListener('click', (e) => {
    e.preventDefault();
    S.ov.mode = b.dataset.mode;
    $$('#modeSeg button').forEach((x) => x.classList.toggle('active', x === b));
    recompute();
  }));
  $$('#rangeSeg button').forEach((b) => b.addEventListener('click', () => {
    S.chartDays = +b.dataset.days;
    $$('#rangeSeg button').forEach((x) => x.classList.toggle('active', x === b));
    renderChart(S.lastResolved);
  }));
  $('#customPrice').addEventListener('input', () => updateCustom(S.lastResolved));
  $('#lookupForm').addEventListener('submit', (e) => { e.preventDefault(); lookup(false); });
  $('#refreshBtn').addEventListener('click', () => {
    if (S.product) $('#lookupInput').value = S.product.asin;
    lookup(true);
  });
  $('#clearBtn').addEventListener('click', () => {
    $('#lookupInput').value = '';
    $('#customPrice').value = '';
    showBanner('');
    setProduct(null, null);
    $('#saveBtn').disabled = true;
  });
  window.addEventListener('resize', () => { clearTimeout(window.__rz); window.__rz = setTimeout(() => renderChart(S.lastResolved), 150); });

  // ---------------- saved ----------------
  let saved = load('apd.saved', []);
  function renderSaved() {
    $('#savedCount').textContent = saved.length || '';
    const t = $('#savedTable');
    if (!saved.length) { t.innerHTML = '<tr><td class="muted">Nothing saved yet. Use “Save calculation” in Deal Check.</td></tr>'; return; }
    t.innerHTML = `<thead><tr><th>Product</th><th>Saved</th><th class="num">Sell price</th><th class="num">Buy cost</th><th class="num">Profit</th><th class="num">Break-even</th><th>Keepa data from</th><th></th></tr></thead><tbody>` +
      saved.map((s, i) => {
        const r = resolve(s.product, s.ov);
        return `<tr>
          <td><div class="prod-cell">${s.product && s.product.image ? `<img class="thumb" src="${esc(s.product.image)}" alt="" referrerpolicy="no-referrer">` : ''}<span class="t">${esc(s.product ? s.product.title : 'Manual calculation')}<span class="sub">${esc(s.product ? s.product.asin : '')}</span></span></div></td>
          <td>${esc(fmtTime(s.savedAt))}</td>
          <td class="num">${r.sell ? money(r.sell.value) + ' ' + badge(r.sell.src) : '—'}</td>
          <td class="num">${r.buyCost ? money(r.buyCost.value) + ' ' + badge(r.buyCost.src) : '—'}</td>
          <td class="num ${r.buyCost && r.now ? signCls(r.now.profit) : ''}">${r.buyCost && r.now ? money(r.now.profit) : '—'}</td>
          <td class="num">${r.buyCost ? money(r.breakEven) : '—'}</td>
          <td>${s.product && s.product.keepaLastUpdate ? esc(fmtTime(s.product.keepaLastUpdate)) : '<span class="muted">—</span>'}</td>
          <td><button data-open="${i}">Open</button> <button class="ghost" data-del="${i}">Delete</button></td>
        </tr>`;
      }).join('') + '</tbody>';
  }
  $('#savedTable').addEventListener('click', (e) => {
    const o = e.target.closest('[data-open]');
    const d = e.target.closest('[data-del]');
    if (o) {
      const s = saved[+o.dataset.open];
      setProduct(s.product, s.ov, s.savedAt);
      $('#lookupInput').value = s.product ? s.product.asin : '';
      switchTab('single');
    } else if (d) {
      const s = saved[+d.dataset.del];
      if (!confirm('Delete saved product ' + (s.product ? s.product.asin : '') + '?')) return;
      saved.splice(+d.dataset.del, 1);
      store('apd.saved', saved);
      renderSaved();
    }
  });
  $('#saveBtn').addEventListener('click', () => {
    const entry = { savedAt: nowIso(), product: S.product, ov: JSON.parse(JSON.stringify(S.ov)) };
    const id = S.product ? S.product.asin : null;
    const idx = id ? saved.findIndex((s) => s.product && s.product.asin === id) : -1;
    if (idx >= 0) saved[idx] = entry; else saved.unshift(entry);
    if (store('apd.saved', saved)) showBanner('Saved the calculation' + (id ? ' for ' + esc(id) : '') + '. Find it in Product Finder → Saved calculations.');
    renderSaved();
  });

  // ---------------- CSV ----------------
  const C = { file: null, headers: [], rows: [], map: {}, items: [], results: [], sort: { key: 'profit', dir: -1 }, pending: [] };

  function parseCsv(text) {
    text = text.replace(/^﻿/, '');
    const first = text.split(/\r?\n/, 1)[0] || '';
    const delim = [',', ';', '\t'].map((d) => [d, first.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
    const rows = [];
    let row = [], field = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
        else field += c;
      } else if (c === '"') q = true;
      else if (c === delim) { row.push(field); field = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(field); field = '';
        if (row.some((x) => x.trim() !== '')) rows.push(row);
        row = [];
      } else field += c;
    }
    row.push(field);
    if (row.some((x) => x.trim() !== '')) rows.push(row);
    return rows;
  }

  // Guess which column is which. Unit cost, case price, case quantity and product pack count are separate fields.
  function guessMap(headers) {
    const h = headers.map((x) => x.toLowerCase().trim());
    const used = new Set();
    const find = (re, not) => { const i = h.findIndex((x, j) => !used.has(j) && re.test(x) && !(not && not.test(x))); if (i >= 0) used.add(i); return i >= 0 ? i : ''; };
    const m = {};
    m.asin = find(/\basin\b/);
    m.code = find(/upc|ean|gtin|barcode|isbn/);
    // Date columns first, so "Price Date" or "Cost Updated" is never read as a price.
    m.date = find(/date|updated|as of|checked/);
    m.casePrice = find(/case ?(cost|price)|(cost|price) ?(per|\/) ?case/);
    m.caseQty = find(/case ?pack|units? per case|qty per case|casepack|case ?qty|case ?quantity|case ?size|inner ?pack|master ?pack/);
    m.sell = find(/sell|amazon price|target price|retail|msrp/);
    m.cost = [() => find(/unit ?(cost|price)|\bcost\b|wholesale|supplier price|buy price/, /sell|retail|msrp|\bmap\b|case/),
      () => find(/cost|wholesale/, /sell|retail|msrp|\bmap\b|case/),
      () => find(/price/, /sell|retail|msrp|\bmap\b|amazon|target|case/)].reduce((acc, fn) => (acc !== '' ? acc : fn()), '');
    m.packCount = find(/pack count|item count|units? per pack|items? per (pack|unit)|count per|\bcount\b|\bct\b|\bpk\b|^pack$|pack ?size/, /case|stock|on hand/);
    m.name = find(/name|title|description|product/);
    m.brand = find(/brand|manufacturer|\bmfr\b|\bmfg\b/);
    m.size = find(/\bsize\b|volume|net ?w(eigh)?t/, /case|pack/);
    m.variant = find(/variant|flavou?r|scent|colou?r|style/);
    m.category = find(/categor|department|\bdept\b/);
    m.url = find(/\burl\b|link/);
    m.stock = find(/stock|on hand|available|inventory|\bqty\b|quantity/, /case|pack|per|min/);
    m.store = find(/store|retailer|supplier|vendor|seller/, /price|cost|sku|\bid\b/);
    return m;
  }

  function cleanNum(s) {
    if (s == null) return null;
    const n = parseFloat(String(s).replace(/[$,\s]/g, ''));
    return isFinite(n) ? n : null;
  }

  const cleanCode = Core.cleanCode;

  // Rows that can go to Keepa (need an ASIN or UPC). Built from the same rows as a saved list.
  function buildItems() {
    const { rows, skipped } = buildListRowsInfo();
    const items = [];
    for (const r of rows) {
      if (!r.asin && !r.upc) { skipped.push(`row ${r.n}: no ASIN/UPC (name only)`); continue; }
      items.push({ rowNum: r.n, asin: r.asin, code: r.asin ? null : r.upc, cost: r.cost, pack: r.casePack, unitCost: r.unitCost, name: r.title, sell: r.sell });
    }
    return { items, skipped };
  }

  function renderMapping() {
    const box = $('#csvMapping');
    box.hidden = false;
    const opts = (sel) => '<option value="">(none)</option>' + C.headers.map((h, i) => `<option value="${i}" ${String(sel) === String(i) ? 'selected' : ''}>${esc(h)}</option>`).join('');
    const { items, skipped } = buildItems();
    C.items = items;
    const perProduct = 1 + (settings.buybox ? 2 : 0);
    const uniq = new Set(items.map((x) => x.asin || x.code)).size;
    const est = uniq * perProduct;
    const tokens = keepaState.tokens && keepaState.tokens.tokensLeft;
    box.innerHTML = `
      <p><b>${esc(C.file)}</b> — ${C.rows.length} rows. <b>Step 2:</b> check which column is which.</p>
      <div class="mapping">
        <div><label>ASIN</label><select data-map="asin">${opts(C.map.asin)}</select></div>
        <div><label>UPC / EAN</label><select data-map="code">${opts(C.map.code)}</select></div>
        <div><label>Product name</label><select data-map="name">${opts(C.map.name)}</select></div>
        <div><label>Unit cost (one supplier unit)</label><select data-map="cost">${opts(C.map.cost)}</select></div>
        <div><label>Case price (whole case)</label><select data-map="casePrice">${opts(C.map.casePrice)}</select></div>
        <div><label>Case quantity (units per case)</label><select data-map="caseQty">${opts(C.map.caseQty)}</select></div>
        <div><label>Product pack count (items in one unit)</label><select data-map="packCount">${opts(C.map.packCount)}</select></div>
        <div><label>Your sell price (optional)</label><select data-map="sell">${opts(C.map.sell)}</select></div>
        <div><label>Brand</label><select data-map="brand">${opts(C.map.brand)}</select></div>
        <div><label>Size</label><select data-map="size">${opts(C.map.size)}</select></div>
        <div><label>Variant (flavor/color/scent)</label><select data-map="variant">${opts(C.map.variant)}</select></div>
        <div><label>Category</label><select data-map="category">${opts(C.map.category)}</select></div>
        <div><label>Product link</label><select data-map="url">${opts(C.map.url)}</select></div>
        <div><label>Stock</label><select data-map="stock">${opts(C.map.stock)}</select></div>
        <div><label>Store / supplier (if several in one file)</label><select data-map="store">${opts(C.map.store)}</select></div>
        <div><label>Price date (when the price was checked)</label><select data-map="date">${opts(C.map.date)}</select></div>
      </div>
      ${previewTable()}
      <div class="save-list">
        <label for="listName"><b>Step 3: Save this list</b> for Find Where to Buy, Product Finder and Scan Supplier List (no Keepa needed)</label>
        <div class="row">
          <input id="listName" type="text" value="${esc(C.listName || '')}" placeholder="Supplier name">
          <button id="saveList" class="primary">Save supplier list</button>
          <span class="muted small">${listRowsInfo()}</span>
        </div>
      </div>
      <p>${items.length} products ready (${items.filter((x) => x.asin).length} by ASIN, ${items.filter((x) => !x.asin).length} by UPC/EAN)${skipped.length ? `, ${skipped.length} rows skipped <span class="muted small">(${esc(skipped.slice(0, 4).join('; '))}${skipped.length > 4 ? '…' : ''})</span>` : ''}.</p>
      <p class="muted small keepa-only">Optional, only with a Keepa key:</p>
      <div class="row keepa-only">
        <button id="runCsv" ${items.length && keepaState.hasKey ? '' : 'disabled'}>Look up ${uniq} products on Keepa</button>
        <span class="muted">≈ ${est.toLocaleString()} tokens${typeof tokens === 'number' ? ` · you have ${tokens.toLocaleString()}` : ''}${!keepaState.hasKey ? ' · Keepa not connected — not needed for Scan Supplier List' : ''}</span>
      </div>
      ${keepaState.hasKey && typeof tokens === 'number' && tokens < est ? '<div class="warn">You may not have enough tokens for all rows. The lookup stops when tokens run out; click “Continue” after they refill.</div>' : ''}`;
    $$('#csvMapping select[data-map]').forEach((s) => s.addEventListener('change', () => { C.map[s.dataset.map] = s.value === '' ? '' : +s.value; renderMapping(); }));
    const run = $('#runCsv');
    if (run) run.addEventListener('click', runCsv);
    $('#listName').addEventListener('input', (e) => { C.listName = e.target.value; });
    $('#saveList').addEventListener('click', saveList);
  }

  function buildListRowsInfo() {
    const m = C.map;
    const rows = [];
    const skipped = [];
    C.rows.forEach((row, i) => {
      const get = (k) => (m[k] !== '' && m[k] != null ? String(row[m[k]] == null ? '' : row[m[k]]).trim() : '');
      const out = Core.buildSupplierRow(get, i + 2);
      if (out.row) rows.push(out.row); else skipped.push(out.skip);
    });
    return { rows, skipped };
  }
  const buildListRows = () => buildListRowsInfo().rows;

  // First rows as DealShelf will read them, so you can check the mapping (UPCs keep leading zeros).
  function previewTable() {
    const { rows, skipped } = buildListRowsInfo();
    if (!rows.length) return `<div class="warn">No usable rows yet. Map a unit cost (or a case price and case quantity) and an ASIN, UPC or name.${skipped.length ? ' ' + esc(skipped.slice(0, 3).join('; ')) : ''}</div>`;
    const cell = (v) => (v == null || v === '' ? '<span class="muted">—</span>' : esc(v));
    return `<p class="small"><b>Preview</b> — first ${Math.min(5, rows.length)} of ${rows.length} rows as DealShelf reads them:</p>
      <div class="table-wrap"><table class="data preview"><thead><tr><th>Row</th><th>ASIN</th><th>UPC</th><th>Name</th><th class="num">Unit cost</th><th class="num">Case qty</th><th class="num">Case price</th><th class="num">Pack count</th><th>Brand</th><th>Size</th><th>Variant</th></tr></thead><tbody>
      ${rows.slice(0, 5).map((r) => `<tr><td>${r.n}</td><td>${cell(r.asin)}</td><td>${cell(r.upc)}</td><td>${cell((r.title || '').slice(0, 50))}</td><td class="num">${money(r.unitCost)}</td><td class="num">${cell(r.casePack)}</td><td class="num">${r.casePrice != null ? money(r.casePrice) : '—'}</td><td class="num">${cell(r.packCount)}${r.packSrc === 'title' ? ' <span class="muted">(from name)</span>' : ''}</td><td>${cell(r.brand)}</td><td>${cell(r.size)}</td><td>${cell(r.variant)}</td></tr>`).join('')}
      </tbody></table></div>${skipped.length ? `<p class="hint">${skipped.length} rows will be skipped: ${esc(skipped.slice(0, 4).join('; '))}${skipped.length > 4 ? '…' : ''}</p>` : ''}`;
  }

  function listRowsInfo() {
    const rows = buildListRows();
    const ids = rows.filter((r) => r.asin || r.upc).length;
    return `${rows.length} rows with a cost (${ids} with ASIN/UPC, ${rows.length - ids} name only — those can only be title matches)`;
  }

  async function saveList() {
    await storeReady;
    const name = ($('#listName').value || '').trim() || (C.file || 'Supplier').replace(/\.csv$/i, '');
    const rows = buildListRows();
    if (!rows.length) return showBanner('No rows with a cost and an ASIN, UPC or name. Check the column mapping.', 'error');
    const idx = Store.lists.findIndex((l) => l.name.toLowerCase() === name.toLowerCase());
    if (idx >= 0 && !confirm(`Replace the saved list “${name}” (${Store.lists[idx].rows.length} rows) with this file?`)) return;
    const list = { id: 'L' + Date.now().toString(36), name, fileName: C.file, importedAt: nowIso(), rows };
    if (idx >= 0) Store.lists[idx] = list; else Store.lists.push(list);
    Store.save('supplier-lists');
    renderLists();
    showBanner(`Saved supplier list “${esc(name)}” with ${rows.length} rows. <button type="button" id="goScan" class="primary">Scan it for deals</button>`);
    const gs = $('#goScan');
    if (gs) gs.addEventListener('click', () => { showBanner(''); if (window.APD.scanList) window.APD.scanList(list.id); });
  }

  function renderLists() {
    const t = $('#listsTable');
    if (!t) return;
    if (!Store.lists.length) { t.innerHTML = '<tr><td class="muted">No supplier lists saved yet.</td></tr>'; return; }
    t.innerHTML = '<thead><tr><th>List</th><th class="num">Rows</th><th class="num">With ASIN/UPC</th><th class="num">Matched to an Amazon item</th><th>Imported</th><th></th></tr></thead><tbody>' +
      Store.lists.map((l, i) => {
        const matched = l.rows.filter((r) => (r.asin && Store.items[r.asin]) || (r.upc && Store.itemByCode(r.upc))).length;
        return `<tr><td><b>${esc(l.name)}</b><span class="sub">${esc(l.fileName || '')}</span></td><td class="num">${l.rows.length}</td>
          <td class="num">${l.rows.filter((r) => r.asin || r.upc).length}</td><td class="num">${matched}</td>
          <td>${esc(fmtTime(l.importedAt))}</td><td><button class="ghost" data-dellist="${i}">Delete</button></td></tr>`;
      }).join('') + '</tbody>';
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-dellist]');
    if (!b) return;
    const l = Store.lists[+b.dataset.dellist];
    if (!l || !confirm(`Delete the saved list “${l.name}” (${l.rows.length} rows) from this computer?`)) return;
    Store.lists.splice(+b.dataset.dellist, 1);
    Store.save('supplier-lists');
    renderLists();
  });
  document.addEventListener('apd:store', renderLists);

  function handleFile(file) {
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) return showBanner('That file is over 20 MB.', 'error');
    const reader = new FileReader();
    reader.onload = () => {
      const rows = parseCsv(String(reader.result));
      if (rows.length < 2) return showBanner('That CSV has no data rows.', 'error');
      C.file = file.name;
      C.headers = rows[0].map((h) => h.trim());
      C.rows = rows.slice(1);
      C.map = guessMap(C.headers);
      C.listName = file.name.replace(/\.csv$/i, '');
      C.results = [];
      $('#csvResultsCard').hidden = true;
      showBanner('');
      renderMapping();
    };
    reader.readAsText(file);
  }

  async function runCsv() {
    const asins = [...new Set(C.items.filter((x) => x.asin).map((x) => x.asin))];
    const codes = [...new Set(C.items.filter((x) => !x.asin).map((x) => x.code))];
    C.pending = [];
    for (let i = 0; i < asins.length; i += 100) C.pending.push({ asins: asins.slice(i, i + 100) });
    for (let i = 0; i < codes.length; i += 100) C.pending.push({ codes: codes.slice(i, i + 100) });
    C.byAsin = new Map();
    C.byCode = new Map();
    C.errors = [];
    $('#csvResultsCard').hidden = false;
    await continueCsv();
  }

  async function continueCsv() {
    const prog = $('#csvProgress');
    const total = C.items.length;
    while (C.pending.length) {
      const batch = C.pending[0];
      prog.textContent = `Looking up… ${C.byAsin.size + C.byCode.size} done, ${C.pending.reduce((n, b) => n + (b.asins || b.codes).length, 0)} to go.`;
      try {
        const res = await fetchProducts(batch.asins ? { asins: batch.asins.join(',') } : { codes: batch.codes.join(',') });
        for (const p of res.products) { if (p.found) { C.byAsin.set(p.asin, p); productCache.set(p.asin, p); Store.upsertFromKeepa(p); } }
        if (batch.codes) for (const c of batch.codes) C.byCode.set(c, (res.codeMatches && res.codeMatches[c]) || []);
        C.pending.shift();
        buildResults();
      } catch (e) {
        prog.innerHTML = `<span class="neg">${esc(e.message)}</span> <button id="csvContinue">Continue</button>`;
        $('#csvContinue').addEventListener('click', continueCsv);
        buildResults();
        return;
      }
    }
    prog.textContent = `Done: ${total} rows · Keepa data fetched ${fmtTime(nowIso())}.`;
    buildResults();
  }

  function rowOverrides(item) {
    const ov = freshOverrides();
    ov.buyCost = { value: item.unitCost, src: 'csv', at: nowIso(), note: `${C.file} row ${item.rowNum}${item.pack ? ` ($${(+item.cost).toFixed(2)} case ÷ ${item.pack})` : ''}` };
    if (item.sell) { ov.sellRef = 'manual'; ov.sellManual = { value: item.sell, src: 'csv', note: `${C.file} row ${item.rowNum}` }; }
    return ov;
  }

  function buildResults() {
    C.results = C.items.map((item) => {
      let product = null;
      let matchNote = '';
      if (item.asin) product = C.byAsin.get(item.asin) || null;
      else {
        const m = C.byCode.get(item.code);
        if (m && m.length) { product = C.byAsin.get(m[0]) || null; if (m.length > 1) matchNote = `${m.length} ASINs match this UPC`; }
      }
      const looked = item.asin ? C.byAsin.has(item.asin) || !C.pending.some((b) => b.asins && b.asins.includes(item.asin)) : C.byCode.has(item.code);
      const ov = rowOverrides(item);
      const r = resolve(product, ov);
      const drop15 = r.sell ? r.model.at(r.sell.value * 0.85) : null;
      const key = (r.sell && r.sell.key) || 'buyBox';
      const low = product && product.prices[key] && product.prices[key].avg90;
      const lowAt = low ? r.model.at(low.min) : null;
      return {
        item, product, r, ov, matchNote,
        status: product ? 'ok' : looked ? 'notfound' : 'pending',
        sell: r.sell ? r.sell.value : null,
        fees: r.now ? r.now.fees : null,
        profit: r.now && r.buyCost ? r.now.profit : null,
        roi: r.now && r.buyCost ? r.now.roi : null,
        margin: r.now && r.buyCost ? r.now.margin : null,
        breakEven: r.buyCost && (product || item.sell) ? r.breakEven : null,
        drop15: drop15 && r.buyCost ? drop15.profit : null,
        low90: lowAt && r.buyCost ? lowAt.profit : null,
        low90Price: low ? low.min : null,
        rank: product && product.salesRank ? product.salesRank.value : null,
        offers: product ? product.offerCountNew : null,
        updated: product ? product.keepaLastUpdate : null,
      };
    });
    renderCsvTable();
  }

  const CSV_COLS = [
    { key: 'row', label: '#', num: true },
    { key: 'title', label: 'Product' },
    { key: 'cost', label: 'Buy cost', num: true },
    { key: 'sell', label: 'Sell price', num: true },
    { key: 'fees', label: 'Amazon fees', num: true },
    { key: 'profit', label: 'Profit/unit', num: true },
    { key: 'roi', label: 'ROI', num: true },
    { key: 'margin', label: 'Margin', num: true },
    { key: 'breakEven', label: 'Break-even', num: true },
    { key: 'drop15', label: 'Profit at −15%', num: true },
    { key: 'low90', label: 'Profit at 90d low', num: true },
    { key: 'rank', label: 'Sales rank', num: true },
    { key: 'offers', label: 'New offers', num: true },
    { key: 'updated', label: 'Keepa checked' },
  ];

  function sortVal(x, key) {
    if (key === 'row') return x.item.rowNum;
    if (key === 'title') return (x.product && x.product.title) || x.item.name || '';
    if (key === 'cost') return x.item.unitCost;
    if (key === 'updated') return x.updated || '';
    return x[key];
  }

  function renderCsvTable() {
    let list = C.results.slice();
    if ($('#onlyProfitable').checked) list = list.filter((x) => x.profit != null && x.profit > 0);
    const minRoi = num($('#minRoi').value);
    if (minRoi != null) list = list.filter((x) => x.roi != null && x.roi * 100 >= minRoi);
    const { key, dir } = C.sort;
    list.sort((a, b) => {
      const va = sortVal(a, key), vb = sortVal(b, key);
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      return (va > vb ? 1 : va < vb ? -1 : 0) * dir;
    });
    const ok = C.results.filter((x) => x.status === 'ok').length;
    const prof = C.results.filter((x) => x.profit > 0).length;
    $('#csvResultsTitle').textContent = `Results — ${ok} found on Amazon, ${prof} profitable`;
    const head = '<thead><tr>' + CSV_COLS.map((c) => `<th class="sortable ${c.num ? 'num' : ''} ${key === c.key ? 'sorted' + (dir > 0 ? ' asc' : '') : ''}" data-sort="${c.key}">${c.label}</th>`).join('') + '</tr></thead>';
    const body = list.map((x) => {
      const p = x.product;
      const title = p ? p.title : x.item.name;
      const idTxt = x.item.asin || (p ? p.asin + ' (UPC ' + x.item.code + ')' : 'UPC ' + x.item.code);
      const statusTxt = x.status === 'notfound' ? '<span class="neg">not found on Keepa</span>' : x.status === 'pending' ? '<span class="muted">waiting…</span>' : '';
      return `<tr class="${p ? 'clickable' : ''}" data-idx="${C.results.indexOf(x)}">
        <td class="num">${x.item.rowNum}</td>
        <td><div class="prod-cell">${p && p.image ? `<img class="thumb" src="${esc(p.image)}" alt="" referrerpolicy="no-referrer">` : ''}<span class="t">${esc(title || '—')}<span class="sub">${esc(idTxt)} ${statusTxt} ${x.matchNote ? '· ' + esc(x.matchNote) : ''}</span></span></div></td>
        <td class="num">${money(x.item.unitCost)}<span class="sub">${badge('csv')}${x.item.pack ? ' ÷' + x.item.pack : ''}</span></td>
        <td class="num">${money(x.sell)}<span class="sub">${x.r.sell ? badge(x.r.sell.src) + ' ' + esc(x.r.sell.label.replace(' (auto)', '')) : ''}</span></td>
        <td class="num">${money(x.fees)}<span class="sub">${x.r.mode === 'FBA' && x.r.now ? badge(x.r.fee.src) : ''}</span></td>
        <td class="num ${signCls(x.profit)}">${money(x.profit)}</td>
        <td class="num">${pctFmt(x.roi)}</td>
        <td class="num">${pctFmt(x.margin)}</td>
        <td class="num">${money(x.breakEven)}</td>
        <td class="num ${signCls(x.drop15)}">${money(x.drop15)}</td>
        <td class="num ${signCls(x.low90)}">${money(x.low90)}${x.low90Price != null ? `<span class="sub">at ${money(x.low90Price)}</span>` : ''}</td>
        <td class="num">${x.rank != null ? '#' + x.rank.toLocaleString() : '—'}</td>
        <td class="num">${x.offers != null ? x.offers : '—'}</td>
        <td>${x.updated ? when(x.updated) : '—'}${x.r.sell && x.r.sell.since ? `<span class="sub">price set ${when(x.r.sell.since)}</span>` : ''}</td>
      </tr>`;
    }).join('');
    $('#csvTable').innerHTML = head + '<tbody>' + (body || `<tr><td colspan="${CSV_COLS.length}" class="muted">No rows match the filter.</td></tr>`) + '</tbody>';
  }

  $('#csvTable').addEventListener('click', (e) => {
    const th = e.target.closest('th[data-sort]');
    if (th) {
      const k = th.dataset.sort;
      C.sort = C.sort.key === k ? { key: k, dir: -C.sort.dir } : { key: k, dir: ['title', 'row', 'rank', 'breakEven', 'cost', 'offers'].includes(k) ? 1 : -1 };
      return renderCsvTable();
    }
    const tr = e.target.closest('tr.clickable');
    if (tr) {
      const x = C.results[+tr.dataset.idx];
      openDealCheck(x.product.asin, x.ov);
    }
  });
  $('#onlyProfitable').addEventListener('change', renderCsvTable);
  $('#minRoi').addEventListener('input', renderCsvTable);

  $('#exportCsv').addEventListener('click', () => {
    const cols = ['row', 'asin', 'upc', 'title', 'buy_cost', 'buy_cost_source', 'sell_price', 'sell_price_source', 'sell_price_type', 'price_set_at', 'referral_fee', 'fulfillment_fee', 'fulfillment_fee_source', 'ship_to_amazon', 'prep', 'other', 'profit', 'roi_pct', 'margin_pct', 'break_even', 'profit_at_minus_15pct', 'profit_at_90d_low', 'sales_rank', 'new_offers', 'keepa_last_checked', 'exported_at'];
    const q = (v) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const lines = [cols.join(',')];
    const exp = nowIso();
    for (const x of C.results) {
      const n = x.r.now;
      lines.push([
        x.item.rowNum, x.product ? x.product.asin : x.item.asin || '', x.item.code || '', (x.product && x.product.title) || x.item.name || '',
        x.item.unitCost, 'CSV', x.sell != null ? x.sell : '', x.r.sell ? SRC_LABEL[x.r.sell.src] : '', x.r.sell ? x.r.sell.label : '', x.r.sell && x.r.sell.since ? x.r.sell.since : '',
        n ? n.referral : '', n ? n.fulfillment : '', x.r.mode === 'FBA' ? SRC_LABEL[x.r.fee.src] : 'FBM', x.r.inbound.value, x.r.prep.value, x.r.other.value,
        x.profit != null ? x.profit : '', x.roi != null ? (x.roi * 100).toFixed(1) : '', x.margin != null ? (x.margin * 100).toFixed(1) : '',
        x.breakEven != null ? x.breakEven : '', x.drop15 != null ? x.drop15 : '', x.low90 != null ? x.low90 : '', x.rank != null ? x.rank : '', x.offers != null ? x.offers : '',
        x.updated || '', exp,
      ].map(q).join(','));
    }
    const blob = new Blob([lines.join('\r\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = (C.file || 'results').replace(/\.csv$/i, '') + '-profit.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  });

  const drop = $('#drop');
  $('#csvFile').addEventListener('change', (e) => handleFile(e.target.files[0]));
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); handleFile(e.dataTransfer.files[0]); });

  // ---------------- settings tab ----------------
  function fillSettings() {
    $('#setInbound').value = settings.inbound;
    $('#setInboundUnit').value = settings.inboundUnit;
    $('#setPrep').value = settings.prep;
    $('#setOther').value = settings.other;
    $('#setFbm').value = settings.fbm;
    $('#setRefPct').value = settings.refPct;
    $('#setFuel').checked = settings.fuel;
    $('#setPeak').value = settings.peak;
    $('#setBuybox').checked = settings.buybox;
    $('#setDays').value = String(settings.days);
    $('#setTargetProfit').value = settings.targetProfit;
    $('#setTargetRoi').value = settings.targetRoi;
    $('#setTax').value = settings.taxPct;
    $('#setStaleDays').value = settings.staleDays;
    $('#setBudget').value = settings.budget || '';
    const rc = Fees.RATE_CARD;
    $('#rateCardInfo').innerHTML = `Rate card: ${esc(rc.name)}, valid ${rc.validFrom} to ${rc.validUntil}. Edit <code>public/fees.js</code> when Amazon changes fees.` +
      (Fees.isRateCardStale() ? ' <b class="neg">This rate card has expired.</b>' : '');
  }
  function readSettings() {
    const n = (sel, d) => { const v = num($(sel).value); return v == null || v < 0 ? d : v; };
    settings = {
      inbound: n('#setInbound', 0), inboundUnit: $('#setInboundUnit').value, prep: n('#setPrep', 0), other: n('#setOther', 0),
      fbm: n('#setFbm', 0), refPct: n('#setRefPct', 15), fuel: $('#setFuel').checked, peak: $('#setPeak').value,
      buybox: $('#setBuybox').checked, days: +$('#setDays').value,
      targetProfit: n('#setTargetProfit', 0), targetRoi: n('#setTargetRoi', 0), taxPct: n('#setTax', 0),
      staleDays: Math.max(1, Math.round(n('#setStaleDays', 7)) || 7), budget: n('#setBudget', 0),
    };
    store('apd.settings', settings);
    recompute();
    if (C.results.length) buildResults();
    if (C.headers.length) renderMapping();
    renderSaved();
    document.dispatchEvent(new CustomEvent('apd:settings'));
  }

  // ---------------- optional connections (free UPCitemdb lookup) ----------------
  let conn = { upcitemdb: { enabled: false } };
  async function loadConnections() {
    try { conn = await api('/api/connections'); } catch { /* older server */ }
    renderUpcSettings();
    renderSources();
    document.dispatchEvent(new CustomEvent('apd:connections'));
  }
  function upcLimitsText(l) {
    if (!l || l.remaining == null) return 'No lookups made yet today.';
    const reset = l.reset ? new Date(l.reset * 1000) : null;
    return `${l.remaining} of ${l.limit || 100} free lookups left${reset && reset > new Date() ? ` (resets ${reset.toLocaleString()})` : ''} — as of ${fmtTime(l.at)}.`;
  }
  function renderUpcSettings() {
    const u = conn.upcitemdb || {};
    $('#setUpcDb').checked = Boolean(u.enabled);
    $('#upcDbState').innerHTML = u.enabled ? `<span class="pos">On</span> · ${esc(upcLimitsText(u.limits))}` : '<span class="muted">Off — DealShelf sends nothing to UPCitemdb.</span>';
  }
  function setConnLimits(l) { if (l && conn.upcitemdb) { conn.upcitemdb.limits = l; renderUpcSettings(); } }
  $('#setUpcDb').addEventListener('change', async () => {
    const on = $('#setUpcDb').checked;
    try {
      conn = await api('/api/connections/upcitemdb', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: on }) });
      showBanner(on ? 'Free UPCitemdb lookup turned on. Where to Buy will look up products that have a UPC (sends only the UPC or product name).' : 'Free UPCitemdb lookup turned off.');
    } catch (e) { showBanner(esc(e.message), 'error'); }
    renderUpcSettings();
    renderSources();
    document.dispatchEvent(new CustomEvent('apd:connections'));
  });

  // Every data source: what it supplies, whether it's connected, the last good request, limits and cost.
  // Prices were checked in December 2026; the provider's own site has the current price.
  function renderSources() {
    const k = keepaState.hasKey && !keepaState.keyError;
    const u = conn.upcitemdb || {};
    const kp = conn.keepa || {};
    const yes = (t) => `<span class="pos"><b>${t || 'Connected'}</b></span>`;
    const no = (t) => `<span class="muted"><b>${t || 'Not connected'}</b></span>`;
    const last = (at) => (at ? esc(fmtTime(at)) : '—');
    const tk = keepaState.tokens;
    const newest = (arr, f) => arr.reduce((m, x) => (x[f] && x[f] > m ? x[f] : m), '') || null;
    const onComputer = no('Needs DealShelf on a computer');
    const rows = [
      ['Your entries', 'Amazon prices you check, FBA fees from the Revenue Calculator, retailer prices, pack counts, match confirmations, test-buy sales. Labelled ' + badge('manual') + ' with the date and time.', yes('Always on'), 'Each entry shows its own time', 'None', 'Free'],
      ['DealShelf Link (Edge extension)', 'Reads the Walmart, Target or Amazon product page you right-click: title, picture, price, sale/original price, brand, model, UPC, size, color, variant, pack count, stock. Labelled ' + badge('page') + ' / ' + badge('amazon-page') + '. Never runs in the background.', PHONE ? onComputer : 'Install it from the <code>edge-extension</code> folder', last(newest(Store.retail || [], 'readAt')) + ' <span class="sub">last product received</span>', 'One page each time you right-click', 'Free'],
      ['Supplier CSV import', 'Supplier unit cost, case cost, case quantity, pack count, UPC/ASIN. Labelled ' + badge('csv') + '.', yes('Always on'), last(newest(Store.lists, 'importedAt')) + ' <span class="sub">last import</span>', 'None', 'Free'],
      ['UPCitemdb (free plan)', 'Product name, brand, model, pictures and store offers it has seen, from a UPC. Leads to check, not live prices. Labelled ' + badge('upcitemdb') + '.', PHONE ? onComputer : u.enabled ? yes('On') : no('Off'), last(u.lastOk || (u.limits && u.limits.at)), `100 lookups a day${u.limits && u.limits.remaining != null ? ` · ${u.limits.remaining} left today` : ''}`, 'Free (paid plans from $99/month — not used)'],
      ['Keepa API', 'Amazon prices and price history, FBA fee, package size, sales rank, bought per month, offer count, UPC → ASIN lookup. Labelled ' + badge('keepa') + '.', PHONE ? onComputer : k ? yes() : no(), last(kp.lastOk), k && tk ? `${tk.tokensLeft != null ? tk.tokensLeft + ' tokens left' : ''}${tk.refillRate ? ` · ${tk.refillRate}/min` : ''}` : 'Token rate set by your plan (about 1 token per product)', 'Paid: from €49/month (20 tokens/min); Keepa’s €19/month data plan includes 1 token/min'],
      ['Amazon SP-API', 'Official Amazon catalog (UPC → ASIN), prices, fee estimates and listing restrictions.', no('Set up on the Data sources page'), '—', 'Amazon’s per-call rate limits', 'Free with your Professional seller account, after Amazon approves your developer registration'],
      ['Walmart / Target data', 'Live retailer prices and stock.', no('Unavailable'), '—', '—', 'No public API DealShelf can use. Use the extension or the search links, and paste what you find.'],
    ].filter((r) => r[0] !== 'Keepa API' || k); // Keepa is listed only once a key is saved
    $('#sourcesInfo').innerHTML = `<table class="data providers">
      <thead><tr><th>Provider</th><th>What it supplies</th><th>Connected</th><th>Last successful request</th><th>Request limits</th><th>Subscription cost</th></tr></thead>
      <tbody>${rows.map((r) => `<tr><td><b>${r[0]}</b></td><td class="small">${r[1]}</td><td>${r[2]}</td><td class="small">${r[3]}</td><td class="small">${r[4]}</td><td class="small">${r[5]}</td></tr>`).join('')}</tbody></table>
      <p class="hint">DealShelf never turns on a paid service by itself. Demand and competition show <b>Data unavailable</b> unless a real connected source supplies them; nothing is estimated from formulas. Prices checked December 2026 — check the provider’s site before you subscribe.</p>
      <p class="small">${badge('manual')} you entered it · ${badge('page')} read from a retailer page you opened · ${badge('amazon-page')} read from an Amazon page you opened · ${badge('csv')} supplier CSV · ${badge('keepa')} / ${badge('upcitemdb')} connected source · ${badge('est')} estimate · ${badge('calc')} calculated · ${badge('default')} your default · ${badge('missing')} not known yet</p>`;
  }
  $$('#tab-settings input:not(#keyInput), #tab-settings select').forEach((el) => el.addEventListener('change', readSettings));

  $('#keyForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const key = $('#keyInput').value.trim();
    if (!key) return;
    $('#keyState').textContent = 'Testing key with Keepa…';
    try {
      const r = await api('/api/settings/keepa-key', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key }) });
      $('#keyInput').value = '';
      keepaState = { hasKey: true, keyHint: r.keyHint, tokens: r.tokens };
      renderKeepaPill();
      showBanner('Keepa key saved on this computer.');
      if (C.headers.length) renderMapping();
    } catch (err) {
      $('#keyState').innerHTML = '<span class="neg">' + esc(err.message) + '</span>';
    }
  });
  $('#keyRemove').addEventListener('click', async () => {
    if (!confirm('Remove the Keepa key from this computer’s .env file?')) return;
    await api('/api/settings/keepa-key', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: '' }) });
    keepaState = { hasKey: false };
    renderKeepaPill();
  });

  // ---------------- tabs ----------------
  // Main tabs: Deal Check, Product Finder, Buy List (+ Settings). Old names still work:
  // wtb -> Deal Check's Find Where to Buy section, csv/scan/saved -> Product Finder sub-tabs.
  const SUB_ALIAS = { csv: 'import', import: 'import', scan: 'scan', saved: 'saved' };
  let currentSub = 'find';
  function switchSub(sub) {
    currentSub = sub;
    $$('.subtabs button[data-sub]').forEach((b) => b.classList.toggle('active', b.dataset.sub === sub));
    $$('.subpanel').forEach((p) => { p.hidden = p.id !== 'sub-' + sub; });
    if (sub === 'saved') renderSaved();
    document.dispatchEvent(new CustomEvent('apd:sub', { detail: sub }));
  }
  function switchTab(name) {
    let tab = name;
    if (name === 'wtb') tab = 'single';
    else if (SUB_ALIAS[name]) tab = 'finder';
    $$('button[data-tab]').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    const ab = document.querySelector(`button[data-tab="${tab}"]`);
    if (ab && ab.scrollIntoView && ab.parentElement.scrollWidth > ab.parentElement.clientWidth) ab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    $$('.tab-panel').forEach((p) => { p.hidden = p.id !== 'tab-' + tab; });
    if (tab === 'single') renderChart(S.lastResolved);
    document.dispatchEvent(new CustomEvent('apd:tab', { detail: tab }));
    if (tab === 'finder') switchSub(SUB_ALIAS[name] || currentSub);
    if (name === 'wtb') {
      const sec = $('#wtbSection');
      if (sec && !sec.hidden) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }
  $$('button[data-tab]').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));
  $$('.subtabs button[data-sub]').forEach((b) => b.addEventListener('click', () => switchSub(b.dataset.sub)));

  // ---------------- init ----------------
  fillSettings();
  renderSaved();
  setProduct(null, null);
  $('#saveBtn').disabled = true;
  const statusReady = refreshStatus().then(() => { if (PHONE) { if (!localStorage.getItem('apd:phoneWelcome')) { showBanner('Welcome to the DealShelf phone app. Your data stays on this phone. Record the Amazon price you see, scan barcodes, and check deals. To bring your computer’s data, see <b>Settings → Your data</b>.'); localStorage.setItem('apd:phoneWelcome', '1'); } } else if (!localStorage.getItem('apd:welcome2')) { showBanner('Welcome to DealShelf. Collect Amazon pages from Edge, import research files and supplier lists, record the Amazon price you see and scan for deals. Amazon’s Selling Partner API (free with your seller account) can be connected on the <b>Data sources</b> page once Amazon approves it.'); localStorage.setItem('apd:welcome2', '1'); } });

  // The optional Edge extension opens  http://localhost:5178/#analyze=<ASIN or Amazon link>  ->  load it in Deal Check,
  // or  #offer=<JSON read from a Walmart/Target page>  ->  review it in Deal Check's Find Where to Buy section.
  // Links into DealShelf: #analyze=<Amazon link or ASIN> opens Deal Check, #find=<…> also jumps to
  // Find Where to Buy (used by the "Send to DealShelf" bookmark), ?check=<…> works too.
  async function analyzeFromHash() {
    const qp = new URLSearchParams(location.search).get('check');
    if (qp && !location.hash) { history.replaceState(null, '', location.pathname + '#find=' + encodeURIComponent(qp)); }
    if (/^#view=discover$/.test(location.hash)) {
      history.replaceState(null, '', location.pathname + location.search);
      await statusReady; // every screen's script has loaded by then
      await storeReady;
      switchTab('winners');
      if (window.APD && window.APD.showWinView) window.APD.showWinView('discover');
      return;
    }
    const m = location.hash.match(/^#(analyze|offer|amazon|find|discover)=(.+)$/);
    if (!m) return;
    let value;
    try { value = decodeURIComponent(m[2]); } catch { value = m[2]; }
    history.replaceState(null, '', location.pathname + location.search);
    await statusReady; // so Keepa is used when a key is set
    if (m[1] === 'discover') {
      let data = null;
      try { data = JSON.parse(value); } catch { /* ignore */ }
      if (data && typeof data === 'object' && window.APD.receiveDiscover) window.APD.receiveDiscover(data);
      else showBanner('What the Edge extension sent could not be read. Reload the Amazon page and send it again.', 'error');
      return;
    }
    if (m[1] === 'offer' || m[1] === 'amazon') {
      let data = null;
      try { data = JSON.parse(value); } catch { /* ignore */ }
      if (data && typeof data === 'object') (m[1] === 'offer' ? window.APD.receiveRetail : window.APD.receiveAmazon)(data);
      else showBanner('What the Edge extension sent could not be read. Add the product by hand in Product Finder → Review Queue.', 'error');
      return;
    }
    switchTab('single');
    $('#lookupInput').value = value;
    await lookup(false);
    if (m[1] === 'find' && S.product) switchTab('wtb');
    else window.scrollTo({ top: 0 });
  }

  // Paste an Amazon link anywhere on Deal Check (not in a box) to check it; "/" jumps to the search box.
  document.addEventListener('paste', (e) => {
    if ($('#tab-single').hidden || e.target.closest('input, textarea, select, [contenteditable]')) return;
    const text = (e.clipboardData && e.clipboardData.getData('text') || '').trim();
    const parsed = text ? parseLookup(text) : { error: 1 };
    if (parsed.error || parsed.code) return;
    e.preventDefault();
    $('#lookupInput').value = text;
    lookup(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || e.target.closest('input, textarea, select, [contenteditable]') || document.querySelector('dialog[open]')) return;
    e.preventDefault();
    const g = $('#gq');
    if (g && g.offsetParent) { g.focus(); g.select(); return; }
    switchTab('single');
    $('#lookupInput').focus();
    $('#lookupInput').select();
  });
  // "Send to DealShelf" bookmark: opens this page with the Amazon page you're on (only the address of
  // that page goes to DealShelf on this computer; nothing is sent anywhere else).
  const bm = $('#bookmarklet');
  if (bm) {
    bm.href = `javascript:(function(){window.open('${location.origin}/#find='+encodeURIComponent(location.href),'dealshelf');})();`;
    bm.addEventListener('click', (e) => { e.preventDefault(); showBanner('Drag the <b>Send to DealShelf</b> button to your bookmarks bar, then click it while you are on an Amazon product page.'); });
    $('#deepLinkEx').textContent = `${location.origin}/?check=https://www.amazon.com/dp/B0XXXXXXXX`;
  }
  window.addEventListener('hashchange', analyzeFromHash);
  analyzeFromHash();
  if (Fees.isRateCardStale()) showBanner('The built-in FBA rate card is out of date. Keepa’s fee (or a manual fee) is used where available.');

  $('#wtbBtn').addEventListener('click', () => { if (S.product) switchTab('wtb'); });
  $('#plannedUnits').addEventListener('input', () => recompute());
  $('#addBuyBtn').addEventListener('click', () => {
    if (!S.product || !window.APD.addToBuyList) return;
    const r = S.lastResolved;
    if (r && !r.verdictReady) { showBanner(`Only verified deals go on the Buy List. Still needed: ${esc(r.missing.join(', '))}.`, 'error'); return; }
    const bc = S.ov && S.ov.buyCost;
    window.APD.addToBuyList({
      asin: S.product.asin,
      supplier: { kind: 'manual', perAmazonUnit: true, store: bc && bc.match && bc.match.store ? bc.match.store : 'Cost entered in Deal Check', url: bc && bc.match ? bc.match.url || null : null, title: (bc && bc.note) || null, matchConfirmed: true, retailId: bc && bc.match ? bc.match.retailId || null : null, offerId: bc && bc.match ? bc.match.offerId || null : null },
      supplierPrice: { value: r && r.buyCost ? r.buyCost.value : (bc ? bc.value : null), src: bc ? bc.src : 'manual', checkedAt: bc ? bc.at : nowIso(), buyQty: 1 },
    });
  });
  storeReady.then(() => { renderLists(); if (S.product) refreshCurrentProduct(); });
  loadConnections();

  // Shared with sourcing.js (Find Where to Buy, Product Finder) and handy in the browser console.
  window.APD = {
    $, $$, esc, money, pctFmt, signCls, nowIso, fmtTime, ago, when, badge, num, api, showBanner,
    Store, storeReady, parseCsv, productFor, dealMatch, ensureItem, resolve, freshOverrides, parseLookup, fetchProducts, productCache,
    settings: () => settings, keepa: () => keepaState, canKeepa, openDealCheck, switchTab, switchSub, savedList: () => saved, research, noteResearch,
    recordAmazonPrice, eligibility, setEligibility, eligibilityControl, SRC_LABEL, connections: () => conn, setConnLimits, refreshCurrentProduct: () => refreshCurrentProduct(),
    checkDeal: async (v) => { switchTab('single'); $('#lookupInput').value = v; await lookup(false); },
    S, C,
  };
})();
