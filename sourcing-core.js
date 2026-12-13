// Matching, Amazon item records and deal math shared by the browser and the Node tests.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Core = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---------- identifiers ----------
  // UPC-A (12), EAN-13, GTIN-14 and an UPC that lost its leading zero in Excel all compare equal.
  // Excel scientific notation: only trust it when no digits were lost (1.23457E+11 has lost 6 digits).
  function fromSci(v) {
    const m = v.match(/^(\d+)(?:\.(\d+))?e\+(\d+)$/i);
    if (!m) return v;
    const digits = (m[1] + (m[2] || '')).replace(/^0+/, '').length;
    return digits < +m[3] + 1 ? null : Number(v).toFixed(0);
  }
  function canonCode(s) {
    if (s == null) return null;
    let v = String(s).trim();
    v = fromSci(v);
    if (v == null) return null;
    v = v.replace(/\D/g, '');
    if (v.length < 8 || v.length > 14) return null;
    const c = v.replace(/^0+/, '');
    return c.length >= 6 ? c : null;
  }

  // Keeps leading zeros. A 12-digit UPC that Excel saved as 11 digits gets its zero back.
  function cleanCode(s) {
    let v = String(s == null ? '' : s).trim();
    v = fromSci(v);
    if (v == null) return null;
    v = v.replace(/\D/g, '');
    if (v.length === 11) v = '0' + v;
    return /^\d{8,14}$/.test(v) ? v : null;
  }

  function cleanAsin(s) {
    const v = String(s || '').trim().toUpperCase();
    return /^[A-Z0-9]{10}$/.test(v) ? v : null;
  }

  // ---------- reading pack count and size from text ----------
  function parsePack(text) {
    if (!text) return null;
    const t = String(text).toLowerCase();
    const pats = [
      /pack of\s*(\d{1,3})\b/, /\b(\d{1,3})\s*-?\s*(?:pack|pk|pks|packs)\b/, /\b(\d{1,3})\s*-?\s*(?:count|ct)\b/,
      /\bset of\s*(\d{1,3})\b/, /\bcase of\s*(\d{1,3})\b/, /\b(\d{1,3})\s*x\s*\d/,
    ];
    for (const re of pats) {
      const m = t.match(re);
      if (m) { const n = parseInt(m[1], 10); if (n >= 1 && n <= 500) return n; }
    }
    return null;
  }

  function parseSize(text) {
    if (!text) return null;
    const m = String(text).match(/(\d+(?:\.\d+)?)\s*-?\s*(fl\.?\s*oz|oz|ounces?|ml|milliliters?|liters?|l|lbs?|pounds?|g|grams?|kg|gal(?:lons?)?|qt|inch(?:es)?|in\b|ft)\b/i);
    if (!m) return null;
    return m[1] + ' ' + m[2].toLowerCase().replace(/\s+/g, ' ').replace(/\.$/, '');
  }

  // ---------- title similarity (for "possible match - verify") ----------
  const STOP = new Set(['the', 'and', 'for', 'with', 'of', 'a', 'an', 'in', 'to', 'by', 'new', 'pack', 'count', 'ct', 'pk', 'set', 'oz', 'fl', 'each', '&', '-']);
  function tokens(text) {
    return String(text || '').toLowerCase().replace(/[^a-z0-9.]+/g, ' ').split(' ')
      .filter((w) => w.length >= 2 && !STOP.has(w));
  }
  function similarity(a, b) {
    const A = new Set(tokens(a));
    const B = new Set(tokens(b));
    if (!A.size || !B.size) return 0;
    let inter = 0;
    for (const w of A) if (B.has(w)) inter++;
    return inter / (A.size + B.size - inter);
  }
  function brandsCompatible(a, b) {
    if (!a || !b) return true;
    const x = String(a).toLowerCase().replace(/[^a-z0-9]/g, '');
    const y = String(b).toLowerCase().replace(/[^a-z0-9]/g, '');
    return !x || !y || x.includes(y) || y.includes(x);
  }

  // target: { asin, upcs: [], title, brand }
  // lists: [{ id, name, importedAt, rows: [{ asin, upc, title, brand, ... }] }]
  // offers: manual retailer offers [{ id, asin, upcs, ... }]
  // Returns [{ type: 'upc'|'asin'|'title', score, list?, row?, offer? }]
  function matchOffers(target, lists, offers, { titleMatches = true, minScore = 0.34, maxTitle = 15 } = {}) {
    const codes = new Set((target.upcs || []).map(canonCode).filter(Boolean));
    const out = [];
    const titleCands = [];
    for (const list of lists || []) {
      for (const row of list.rows || []) {
        const rc = canonCode(row.upc);
        if (rc && codes.has(rc)) out.push({ type: 'upc', score: 1, list, row });
        else if (target.asin && row.asin && row.asin === target.asin) out.push({ type: 'asin', score: 1, list, row });
        else if (titleMatches && target.title && row.title && !rc && brandsCompatible(target.brand, row.brand)) {
          // Only rows without a UPC can be title matches; a different UPC means a different item.
          const score = similarity(target.title, (row.brand ? row.brand + ' ' : '') + row.title);
          if (score >= minScore) titleCands.push({ type: 'title', score, list, row });
        }
      }
    }
    titleCands.sort((a, b) => b.score - a.score);
    out.push(...titleCands.slice(0, maxTitle));
    for (const offer of offers || []) {
      const oc = (offer.upcs || []).map(canonCode).filter(Boolean);
      if (target.asin && offer.asin === target.asin) out.push({ type: 'asin', score: 1, offer });
      else if (oc.some((c) => codes.has(c))) out.push({ type: 'upc', score: 1, offer });
    }
    return out;
  }

  // ---------- comparing the Amazon listing with a supplier item ----------
  const UNIT = { oz: 'oz', ounce: 'oz', ounces: 'oz', 'fl oz': 'oz', floz: 'oz', 'fl. oz': 'oz', ml: 'ml', milliliter: 'ml', milliliters: 'ml',
    l: 'l', liter: 'l', liters: 'l', lb: 'lb', lbs: 'lb', pound: 'lb', pounds: 'lb', g: 'g', gram: 'g', grams: 'g', kg: 'kg',
    gal: 'gal', gallon: 'gal', gallons: 'gal', qt: 'qt', in: 'in', inch: 'in', inches: 'in', ft: 'ft' };
  function sizeKey(text) {
    const m = String(text || '').toLowerCase().match(/(\d+(?:\.\d+)?)\s*-?\s*(fl\.?\s*oz|oz|ounces?|ml|milliliters?|liters?|l|lbs?|pounds?|g|grams?|kg|gal(?:lons?)?|qt|inch(?:es)?|in|ft)\b/);
    if (!m) return null;
    const u = UNIT[m[2].replace(/\s+/g, ' ').replace('fl. oz', 'fl oz')] || UNIT[m[2].replace(/[\s.]/g, '')] || m[2];
    return { n: parseFloat(m[1]), u };
  }
  function sizesDiffer(a, b) {
    const x = sizeKey(a), y = sizeKey(b);
    if (!x || !y || x.u !== y.u) return false;
    return Math.abs(x.n - y.n) > Math.max(x.n, y.n) * 0.02;
  }
  function variantsDiffer(a, b) {
    if (!a || !b) return false;
    const x = String(a).toLowerCase().trim(), y = String(b).toLowerCase().trim();
    if (!x || !y || x.includes(y) || y.includes(x)) return false;
    return similarity(x, y) < 0.5;
  }
  const isWhole = (r) => Math.abs(r - Math.round(r)) < 1e-9;

  // amazon / supplier: { brand, size, variant, packCount }. verified = you confirmed it's the same product.
  // Returns [{ code, text }] — anything here means "Needs review".
  function compareDetails(amazon, supplier, { verified = false, flagConversion = false } = {}) {
    const out = [];
    amazon = amazon || {}; supplier = supplier || {};
    if (!verified) {
      if (!brandsCompatible(amazon.brand, supplier.brand)) out.push({ code: 'brand', text: `Brands differ: supplier "${supplier.brand}", Amazon "${amazon.brand}"` });
      if (sizesDiffer(amazon.size, supplier.size)) out.push({ code: 'size', text: `Sizes differ: supplier ${supplier.size}, Amazon ${amazon.size}` });
      if (variantsDiffer(amazon.variant, supplier.variant)) out.push({ code: 'variant', text: `Variants differ: supplier "${supplier.variant}", Amazon "${amazon.variant}"` });
    }
    const ap = amazon.packCount > 0 ? amazon.packCount : null;
    const sp = supplier.packCount > 0 ? supplier.packCount : null;
    if (ap && !sp && ap > 1) out.push({ code: 'pack', text: `Amazon listing is a ${ap}-pack but the supplier's pack count is unknown — cost assumes 1 supplier unit per Amazon unit` });
    else if (sp && !ap && sp > 1) out.push({ code: 'pack', text: `Supplier item is a ${sp}-pack but the Amazon pack count is unknown — cost assumes 1 supplier unit per Amazon unit` });
    else if (ap && sp && ap !== sp) {
      const r = ap / sp;
      if (r < 1) out.push({ code: 'pack', text: `Pack counts differ: supplier ${sp}-pack is bigger than the Amazon ${ap}-pack — you'd have to split it` });
      else if (!isWhole(r)) out.push({ code: 'pack', text: `Pack counts differ: Amazon ${ap}-pack can't be made from whole ${sp}-packs` });
      else if (flagConversion && !verified) out.push({ code: 'pack-convert', text: `Pack counts differ: Amazon ${ap}-pack, supplier ${sp}-pack — cost uses ${r} supplier units per Amazon unit. Confirm with Check match…` });
    }
    return out;
  }

  // ---------- Scan Supplier List: match one list row to your saved Amazon products ----------
  // products: [{ asin, upcList, title, brand, packCount }]
  function indexProducts(products) {
    const byAsin = new Map();
    const byCode = new Map();
    for (const p of products || []) {
      if (!p || !p.asin) continue;
      byAsin.set(p.asin, p);
      for (const c of p.upcList || []) {
        const k = canonCode(c);
        if (!k) continue;
        if (!byCode.has(k)) byCode.set(k, []);
        if (!byCode.get(k).includes(p)) byCode.get(k).push(p);
      }
    }
    return { byAsin, byCode, all: [...byAsin.values()] };
  }

  // decision: what you chose for this row before: { asin } = confirmed match, { reject: true } = not a match.
  // Returns { product, how, sure, issues: [{ code, text }], score? }
  //   how: 'asin+upc' | 'asin' | 'upc' | 'name' | 'confirmed' | null (not matched)
  //   sure: false when the match needs your review.
  function matchSupplierRow(row, idx, decision, { minScore = 0.34 } = {}) {
    const issues = [];
    const code = canonCode(row.upc);
    const asinHit = row.asin ? idx.byAsin.get(row.asin) : null;
    const upcHits = code ? idx.byCode.get(code) || [] : [];
    const codesOf = (p) => (p.upcList || []).map(canonCode).filter(Boolean);
    if (decision && decision.reject) {
      return { product: null, how: null, sure: false, rejected: true, issues: [{ code: 'rejected', text: 'You marked this as not the same product' }] };
    }
    if (decision && decision.asin && idx.byAsin.get(decision.asin)) {
      const cp = idx.byAsin.get(decision.asin);
      const issues2 = compareDetails(cp, supplierSide(row, decision), { verified: true });
      return { product: cp, how: 'confirmed', sure: !issues2.length, issues: issues2, supplierPack: supplierSide(row, decision).packCount };
    }
    let p = null;
    let how = null;
    let sure = true;
    let score;
    if (asinHit) {
      p = asinHit;
      how = 'asin';
      if (code) {
        const pc = codesOf(p);
        if (pc.includes(code)) how = 'asin+upc';
        else {
          const other = upcHits.find((x) => x.asin !== p.asin);
          if (other) { sure = false; issues.push({ code: 'upc-other', text: `The list's UPC ${row.upc} is saved on a different Amazon item (${other.asin})` }); }
          else if (pc.length) { sure = false; issues.push({ code: 'upc-differs', text: `ASIN matches, but the list's UPC ${row.upc} isn't one of this item's UPCs` }); }
        }
      }
    } else if (upcHits.length) {
      p = upcHits[0];
      how = 'upc';
      if (upcHits.length > 1) { sure = false; issues.push({ code: 'multi', text: `This UPC is on ${upcHits.length} saved Amazon items (${upcHits.map((x) => x.asin).join(', ')}) — check which one` }); }
      if (row.asin) { sure = false; issues.push({ code: 'asin-differs', text: `The list says ASIN ${row.asin}, but this UPC is saved on ${p.asin}` }); }
    } else if (!row.asin && !code && row.title) {
      let best = null;
      for (const cand of idx.all) {
        if (!cand.title || !brandsCompatible(cand.brand, row.brand)) continue;
        const s = similarity(cand.title, (row.brand ? row.brand + ' ' : '') + row.title);
        if (s >= minScore && (!best || s > best.s)) best = { p: cand, s };
      }
      if (best) {
        p = best.p;
        how = 'name';
        sure = false;
        score = best.s;
        issues.push({ code: 'name', text: `Matched by name only (${Math.round(best.s * 100)}% similar) — the list has no ASIN or UPC` });
      }
    }
    if (!p) {
      const text = row.asin ? `ASIN ${row.asin} isn't in your saved Amazon products`
        : code ? `No saved Amazon product has UPC ${row.upc}`
        : 'No ASIN or UPC in the list, and no saved product name is close';
      return { product: null, how: null, sure: false, issues: [{ code: 'no-match', text }] };
    }
    const di = compareDetails(p, supplierSide(row, decision), { flagConversion: true });
    if (di.length) sure = false;
    issues.push(...di);
    return { product: p, how, sure, issues, score, supplierPack: supplierSide(row, decision).packCount };
  }

  // The supplier side of a row, with the pack count you verified (if any).
  function supplierSide(row, decision) {
    const sp = decision && decision.supplierPack > 0 ? decision.supplierPack : row.packCount;
    return { brand: row.brand, size: row.size, variant: row.variant, packCount: sp > 0 ? sp : null };
  }

  // ---------- supplier CSV rows ----------
  const cleanNum = (s) => { if (s == null || s === '') return null; const v = parseFloat(String(s).replace(/[$,\s]/g, '')); return isFinite(v) ? v : null; };
  const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
  function parseDate(s) {
    if (!s) return null;
    // A date with no time ("2026-11-01" or "11/01/2026") is that day where you are, not midnight UTC.
    const t = String(s).trim();
    let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (m) return new Date(+m[1], +m[2] - 1, +m[3], 12).toISOString();
    m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (m) return new Date(+m[3], +m[1] - 1, +m[2], 12).toISOString();
    const d = new Date(t);
    return isNaN(d) ? null : d.toISOString();
  }
  // get(field) returns the trimmed text of the mapped column ('' if not mapped).
  // Fields: asin, code (UPC/EAN), name, cost (unit cost), casePrice, caseQty, packCount, brand, size, variant,
  //         category, url, stock, store, sell, date.
  // Product pack count (items in one sellable unit), case quantity (units per case) and case price stay separate.
  function buildSupplierRow(get, n) {
    const asin = cleanAsin(get('asin'));
    const upc = cleanCode(get('code'));
    const title = get('name');
    const unit = cleanNum(get('cost'));
    const casePriceIn = cleanNum(get('casePrice'));
    const cq = cleanNum(get('caseQty'));
    const caseQty = cq > 1 ? Math.round(cq) : null;
    if (!(asin || upc || title)) return { skip: `row ${n}: no ASIN, UPC or name` };
    let unitCost;
    if (unit != null && unit >= 0) unitCost = unit;
    else if (casePriceIn != null && casePriceIn >= 0 && caseQty) unitCost = casePriceIn / caseQty;
    else if (casePriceIn != null && casePriceIn >= 0 && cq != null && Math.round(cq) === 1) unitCost = casePriceIn; // a "case" of 1 is one unit
    else if (casePriceIn != null) return { skip: `row ${n}: case price but no case quantity` };
    else return { skip: `row ${n}: no cost` };
    const pcCol = cleanNum(get('packCount'));
    const pcTitle = parsePack(title);
    const url = get('url');
    const size = get('size') || parseSize(title) || null;
    const casePrice = caseQty ? r2(casePriceIn != null ? casePriceIn : unitCost * caseQty) : null;
    return {
      row: {
        n, asin, upc, title, brand: get('brand') || null,
        size, sizeSrc: get('size') ? 'csv' : size ? 'title' : null, variant: get('variant') || null,
        packCount: pcCol > 0 ? Math.round(pcCol) : pcTitle || null, packSrc: pcCol > 0 ? 'csv' : pcTitle ? 'title' : null,
        casePack: caseQty, casePrice, cost: caseQty ? casePrice : r2(unitCost), unitCost: r2(unitCost),
        category: get('category') || null, url: /^https?:\/\//i.test(url) ? url : null,
        stock: get('stock') || null, store: get('store') || null, sell: cleanNum(get('sell')), checkedAt: parseDate(get('date')),
      },
    };
  }

  // Delivered cost of one supplier unit from a retailer offer: price plus sales tax, plus shipping
  // spread over the number of units you plan to buy.
  function deliveredUnitCost({ price, shipping = 0, taxPct = 0, buyQty = 1 }) {
    return price * (1 + (taxPct || 0) / 100) + (shipping || 0) / Math.max(1, buyQty || 1);
  }

  // ---------- recorded Amazon prices over time ----------
  function migrateItem(item) {
    if (item && item.manualPrice && item.manualPrice.value > 0 && !(Array.isArray(item.priceHistory) && item.priceHistory.length)) {
      item.priceHistory = [{ value: item.manualPrice.value, at: item.manualPrice.checkedAt, src: 'manual' }];
    }
    return item;
  }
  function addPriceHistory(item, value, at, src = 'manual', note = null) {
    migrateItem(item);
    item.priceHistory = Array.isArray(item.priceHistory) ? item.priceHistory : [];
    item.priceHistory.push(Object.assign({ value, at, src }, note ? { note } : {}));
    item.priceHistory.sort((a, b) => String(a.at).localeCompare(String(b.at)));
    if (item.priceHistory.length > 1000) item.priceHistory = item.priceHistory.slice(-1000);
    item.manualPrice = { value, checkedAt: at };
    return item;
  }

  // How many supplier units make one Amazon unit (e.g. Amazon 3-pack from singles = 3).
  // Only scales when both pack counts are known; otherwise assumes the same item (1).
  function packRatio(amazonPack, supplierPack) {
    if (!(amazonPack > 0) || !(supplierPack > 0)) return 1;
    return amazonPack / supplierPack;
  }

  // ---------- deal math ----------
  // net = selling price - Amazon fees (referral + fulfillment) at that price
  // otherCosts = ship to Amazon + prep + other, per unit
  // ROI here = profit / (buy cost + otherCosts), same as the rest of the dashboard.
  function maxBuyCost({ net, otherCosts, targetProfit, targetRoiPct }) {
    const tp = targetProfit > 0 ? targetProfit : 0;
    const r = targetRoiPct > 0 ? targetRoiPct / 100 : 0;
    const byProfit = net - otherCosts - tp;
    const byRoi = net / (1 + r) - otherCosts;
    const v = Math.min(byProfit, byRoi);
    return { value: Math.floor(v * 100 + 1e-6) / 100, limitedBy: byProfit <= byRoi ? 'profit' : 'roi', byProfit, byRoi };
  }

  // ---------- Amazon item records ----------
  const KEEPA_PRICE_ORDER = ['buyBox', 'newFba', 'newLowest', 'amazon'];
  const PRICE_NAMES = { buyBox: 'Buy Box', amazon: 'Amazon', newLowest: 'Lowest New', newFba: 'Lowest New FBA', newFbm: 'Lowest New FBM' };

  // Most recently checked Amazon price for a normalized product: Keepa or your verified price.
  function amazonPrice(product) {
    if (!product) return null;
    let keepa = null;
    const P = product.prices || {};
    for (const k of KEEPA_PRICE_ORDER) {
      if (P[k] && P[k].value != null) {
        keepa = { value: P[k].value, source: 'keepa', key: k, label: PRICE_NAMES[k], since: P[k].since, checkedAt: product.keepaLastUpdate || product.fetchedAt };
        break;
      }
    }
    const m = product.manualAmazonPrice;
    const manual = m && m.value > 0 ? { value: m.value, source: 'manual', label: 'Amazon price you verified', checkedAt: m.checkedAt, note: m.note || null } : null;
    if (keepa && manual) {
      const newer = (manual.checkedAt || '') >= (keepa.checkedAt || '') ? manual : keepa;
      return Object.assign({}, newer, { other: newer === manual ? keepa : manual });
    }
    return keepa || manual;
  }

  function uniqCodes(list) {
    const seen = new Set();
    const out = [];
    for (const c of list) {
      const k = canonCode(c);
      if (k && !seen.has(k)) { seen.add(k); out.push(String(c).replace(/\D/g, '')); }
    }
    return out;
  }

  const ITEM_FIELDS = ['title', 'brand', 'size', 'color', 'packCount', 'category', 'image'];

  // Merge a Keepa product into a stored item, never overwriting fields you entered yourself.
  function itemFromKeepa(existing, p, nowIso) {
    const it = existing ? JSON.parse(JSON.stringify(existing)) : { asin: p.asin, upcs: [], fieldSrc: {}, createdAt: nowIso };
    it.fieldSrc = it.fieldSrc || {};
    const vals = { title: p.title, brand: p.brand, size: p.size, color: p.color, packCount: p.packCount, category: p.rootCategory || p.category, image: p.image };
    for (const f of ITEM_FIELDS) {
      if (it.fieldSrc[f] !== 'manual' && vals[f] != null && vals[f] !== '') { it[f] = vals[f]; it.fieldSrc[f] = 'keepa'; }
    }
    it.upcs = uniqCodes([...(it.upcs || []), ...(p.upcList || []), ...(p.eanList || [])]);
    if (p.dims) {
      it.dims = p.dims;
      if (it.fieldSrc.weightLb !== 'manual') { it.weightLb = p.dims.weightLb; it.fieldSrc.weightLb = 'keepa'; }
    }
    it.keepa = {
      prices: p.prices || {},
      salesRank: p.salesRank || null,
      offerCountNew: p.offerCountNew != null ? p.offerCountNew : null,
      monthlySold: p.monthlySold || null,
      monthlySoldHistory: Array.isArray(p.monthlySoldHistory) ? p.monthlySoldHistory.slice(-24) : [],
      salesRankDrops: p.salesRankDrops || null,
      fbaFee: p.keepaFbaFee,
      referralPct: p.keepaReferralPct,
      subcategory: p.category,
      lastUpdate: p.keepaLastUpdate,
      fetchedAt: p.fetchedAt,
    };
    it.updatedAt = nowIso;
    return it;
  }

  function blankProduct(asin) {
    return {
      asin, found: true, title: null, brand: null, size: null, packCount: null, image: null, category: null, rootCategory: null,
      upcList: [], eanList: [], dims: null, keepaFbaFee: null, keepaReferralPct: null, salesRank: null, offerCountNew: null,
      monthlySold: null, monthlySoldHistory: [], salesRankDrops: null, prices: {}, history: { buyBox: [], amazon: [], newLowest: [] }, keepaLastUpdate: null,
      keepaLastPriceChange: null, fetchedAt: null,
    };
  }

  // Build the product object the calculator uses from a stored item and/or a fresh Keepa product.
  function productFromItem(item, kp) {
    const base = kp ? Object.assign({}, kp) : blankProduct(item ? item.asin : null);
    base.fieldSrc = {};
    if (kp) for (const f of ITEM_FIELDS) if (kp[f] != null) base.fieldSrc[f] = 'keepa';
    if (!kp && item && item.keepa) {
      const k = item.keepa;
      Object.assign(base, {
        prices: k.prices || {}, salesRank: k.salesRank, offerCountNew: k.offerCountNew, monthlySold: k.monthlySold,
        monthlySoldHistory: k.monthlySoldHistory || [], salesRankDrops: k.salesRankDrops || null,
        keepaFbaFee: k.fbaFee, keepaReferralPct: k.referralPct, keepaLastUpdate: k.lastUpdate, fetchedAt: k.fetchedAt,
        category: k.subcategory || null, dims: item.dims || null, fromSnapshot: true,
      });
    }
    if (!kp && !(item && item.keepa)) base.manualOnly = true;
    if (item) {
      const fs = item.fieldSrc || {};
      for (const f of ['title', 'brand', 'model', 'size', 'color', 'variant', 'packCount', 'image']) {
        if (item[f] != null && item[f] !== '' && (fs[f] === 'manual' || base[f] == null)) { base[f] = item[f]; base.fieldSrc[f] = fs[f] || 'keepa'; }
      }
      if (item.category && (fs.category === 'manual' || !base.rootCategory)) { base.rootCategory = item.category; base.fieldSrc.category = fs.category || 'keepa'; }
      base.upcList = uniqCodes([...(base.upcList || []), ...(base.eanList || []), ...(item.upcs || [])]);
      if (fs.weightLb === 'manual' && item.weightLb > 0) {
        base.dims = base.dims && base.dims.lengthIn ? Object.assign({}, base.dims, { weightLb: item.weightLb, from: 'manual' }) : { weightLb: item.weightLb, from: 'manual' };
      } else if (!base.dims && item.weightLb > 0) base.dims = { weightLb: item.weightLb, from: 'manual' };
      base.manualAmazonPrice = item.manualPrice || null;
      base.priceHistory = Array.isArray(item.priceHistory) && item.priceHistory.length ? item.priceHistory
        : item.manualPrice && item.manualPrice.value > 0 ? [{ value: item.manualPrice.value, at: item.manualPrice.checkedAt, src: 'manual' }] : [];
      base.manualFbaFee = item.manualFbaFee || null;
      base.manualReferralPct = item.manualReferralPct || null;
      base.hasItem = true;
    }
    // Last resort: read pack count and size from the title.
    if (base.packCount == null && base.title) { const n = parsePack(base.title); if (n) { base.packCount = n; base.fieldSrc.packCount = 'title'; } }
    if (base.size == null && base.title) { const s = parseSize(base.title); if (s) { base.size = s; base.fieldSrc.size = 'title'; } }
    return base;
  }

  // ---------- price freshness ----------
  const DAY_MS = 864e5;
  function ageDays(at, nowMs = Date.now()) {
    const t = at ? new Date(at).getTime() : NaN;
    return Number.isFinite(t) ? Math.max(0, (nowMs - t) / DAY_MS) : null;
  }
  // A price with no date counts as stale: you can't tell when it was checked.
  function isStale(at, limitDays, nowMs = Date.now()) {
    const a = ageDays(at, nowMs);
    return a == null || a > (limitDays > 0 ? limitDays : 7);
  }

  // ---------- order quantity and budget ----------
  // amazonUnits: how many Amazon units you want to sell. ratio: supplier units per Amazon unit (packRatio).
  // unitPrice: supplier price for 1 supplier unit. minUnits / minDollars: supplier minimum order.
  // caseQty: sold only in whole cases when byCase is true. netPerUnit: Amazon price - Amazon fees - prep/ship/other
  // for one Amazon unit (= profit per unit + buy cost per unit).
  // discount: $ taken off this item's goods (for example its share of an order discount), before tax.
  function orderPlan({ amazonUnits, ratio = 1, unitPrice, shipping = 0, taxPct = 0, minUnits = 0, minDollars = 0, caseQty = 0, byCase = false, netPerUnit = null, discount = 0 }) {
    const want = Math.max(0, Math.floor(amazonUnits || 0));
    const r = ratio > 0 ? ratio : 1;
    const notes = [];
    const needed = Math.ceil(want * r - 1e-9);
    let units = needed;
    const step = byCase && caseQty > 1 ? caseQty : 1;
    if (minUnits > 0 && units < minUnits) { units = Math.ceil(minUnits); notes.push(`raised to the supplier minimum of ${minUnits} units`); }
    if (step > 1 && units % step) { units = Math.ceil(units / step) * step; notes.push(`rounded up to whole cases of ${step}`); }
    if (minDollars > 0 && unitPrice > 0 && units * unitPrice < minDollars) {
      const before = units;
      units = Math.ceil(minDollars / unitPrice / step - 1e-9) * step;
      if (units > before) notes.push(`raised to reach the $${minDollars.toFixed(2)} minimum order`);
    }
    const goods = unitPrice > 0 ? units * unitPrice : 0;
    const disc = Math.min(goods, Math.max(0, discount || 0));
    const tax = (goods - disc) * (taxPct || 0) / 100;
    const total = units ? goods - disc + tax + (shipping || 0) : 0;
    const yieldUnits = Math.floor(units / r + 1e-9); // Amazon units you can make from what you buy
    const leftoverSupplier = Math.round((units - yieldUnits * r) * 1000) / 1000;
    const out = {
      amazonUnits: want, supplierUnitsNeeded: needed, supplierUnits: units, cases: step > 1 ? units / step : caseQty > 1 ? units / caseQty : null,
      yieldUnits, extraAmazonUnits: Math.max(0, yieldUnits - want), leftoverSupplier,
      goods, discount: disc, tax, shipping: units ? shipping || 0 : 0, total, costPerAmazonUnit: yieldUnits ? total / yieldUnits : null,
      totalProfit: null, profitPerUnit: null, notes,
    };
    if (netPerUnit != null && yieldUnits) {
      out.totalProfit = netPerUnit * yieldUnits - total;
      out.profitPerUnit = out.totalProfit / yieldUnits;
    }
    return out;
  }

  // ---------- Walmart search and links ----------
  // Search text for Walmart: the UPC first (most exact), then brand + product name + size + pack count.
  // Walmart can't search by Amazon ASIN, so with neither a UPC nor a name there is no query.
  function walmartQueries(p) {
    p = p || {};
    // Keep the code as written (with its leading zero): Walmart searches the full 12-digit UPC.
    const upc = (p.upcList || p.upcs || []).map((c) => String(c || '').replace(/\D/g, '')).find((c) => canonCode(c)) || null;
    const title = String(p.title || '').replace(/\s+/g, ' ').trim();
    const low = title.toLowerCase();
    const parts = [];
    if (p.brand && !low.includes(String(p.brand).toLowerCase())) parts.push(p.brand);
    if (title) parts.push(title);
    if (title && p.size && !/^\d+\s*(count|ct|pk|pack|packs)$/i.test(String(p.size).trim()) && !low.replace(/\s+/g, '').includes(String(p.size).toLowerCase().replace(/\s+/g, ''))) parts.push(p.size);
    if (title && p.packCount > 1 && !/\b(\d+)\s*(-|\s)?\s*(pack|pk|ct|count)\b|\bpack of \d+/i.test(title)) parts.push(`${p.packCount} Pack`);
    let name = title ? parts.join(' ') : '';
    if (name.length > 110) name = name.slice(0, 110).replace(/\s+\S*$/, '');
    const url = (q) => 'https://www.walmart.com/search?q=' + encodeURIComponent(q);
    return {
      upc, name: name || null,
      primary: upc ? { how: 'UPC', q: upc, url: url(upc) } : name ? { how: 'name', q: name, url: url(name) } : null,
      byName: upc && name ? { how: 'name', q: name, url: url(name) } : null,
    };
  }
  // Search pages for each store (they open in your browser; DealShelf doesn't read them).
  const SEARCH_URL = { Walmart: 'https://www.walmart.com/search?q=', Target: 'https://www.target.com/s?searchTerm=' };
  function retailerSearch(store, q) { return SEARCH_URL[store] ? SEARCH_URL[store] + encodeURIComponent(q) : null; }
  // Which store a link goes to, from its address (not from what the offer says).
  function retailerOfUrl(raw) {
    let h;
    try { h = new URL(String(raw || '')).hostname.toLowerCase(); } catch { return null; }
    if (/(^|\.)walmart\.com$/.test(h)) return 'Walmart';
    if (/(^|\.)target\.com$/.test(h)) return 'Target';
    if (/(^|\.)amazon\.com$/.test(h) || /^(amzn\.to|a\.co)$/.test(h)) return 'Amazon';
    if (/(^|\.)upcitemdb\.com$/.test(h)) return 'UPCitemdb';
    return null;
  }
  // A direct product link from Walmart (/ip/<name>/<id>) or Target (/p/<name>/-/A-<id>). Tracking bits are dropped.
  function retailerLink(raw) {
    let u;
    try { u = new URL(String(raw || '').trim()); } catch { return { error: 'That isn’t a web link. Copy the address from the product page.' }; }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return { error: 'The link must start with https://' };
    const store = retailerOfUrl(u.href);
    if (store === 'Target') {
      const m = u.pathname.match(/^\/p\/(?:([^/]+)\/)?-\/A-(\d{5,})\/?$/);
      if (!m) return { error: 'That’s not a Target product page. Open the product, then copy the link (it has /p/ and A- in it).' };
      const slug = m[1] ? decodeURIComponent(m[1]) : '';
      return { store, itemId: m[2], url: `https://www.target.com/p/${m[1] ? encodeURIComponent(slug).replace(/%20/g, '-') + '/' : ''}-/A-${m[2]}`, titleHint: slug ? slug.replace(/-/g, ' ').replace(/\s+/g, ' ').trim() : null };
    }
    if (store !== 'Walmart') return { error: 'Paste a product link from walmart.com or target.com.' };
    return walmartLink(u.href);
  }

  // UPCitemdb (free lookup) results → product facts and store offers. Their prices are "last seen" dates
  // collected by UPCitemdb, often weeks or years old, so they are leads to check, never confirmed prices.
  const MERCHANT = [[/wal-?mart/i, 'Walmart'], [/^target/i, 'Target'], [/sam'?s club/i, "Sam's Club"], [/costco/i, 'Costco'], [/best ?buy/i, 'Best Buy'], [/home ?depot/i, 'Home Depot'], [/lowe'?s/i, "Lowe's"], [/walgreens/i, 'Walgreens'], [/cvs/i, 'CVS']];
  function merchantName(m) { const s = String(m || '').trim(); const hit = MERCHANT.find(([re]) => re.test(s)); return hit ? hit[1] : s.replace(/\.com$/i, ''); }
  function shippingCost(txt) {
    const t = String(txt || '').trim();
    if (!t) return null;
    if (/free/i.test(t)) return 0;
    const m = t.match(/(\d+(?:\.\d+)?)\s*(USD)?\s*$/i) || t.match(/\$\s*(\d+(?:\.\d+)?)/);
    return m && !/GBP|EUR|CAD/i.test(t) ? Number(m[1]) : null;
  }
  function upcItem(raw, nowMs) {
    if (!raw) return null;
    const now = nowMs == null ? Date.now() : nowMs;
    const offers = (raw.offers || []).filter((o) => !o.currency || /^USD$/i.test(o.currency)).filter((o) => o.price > 0).map((o) => {
      const seen = o.updated_t ? new Date(o.updated_t * 1000).toISOString() : null;
      return {
        store: merchantName(o.merchant), domain: o.domain || null, title: o.title || null, price: Number(o.price), shippingText: o.shipping || null,
        shipping: shippingCost(o.shipping), link: /^https:\/\//.test(o.link || '') ? o.link : null, seenAt: seen,
        ageDays: seen ? Math.floor((now - Date.parse(seen)) / 864e5) : null, packCount: o.title ? parsePack(o.title) : null,
      };
    }).sort((a, b) => (a.ageDays == null ? 1e9 : a.ageDays) - (b.ageDays == null ? 1e9 : b.ageDays));
    const upc = String(raw.upc || raw.ean || '').replace(/\D/g, '') || null;
    return {
      upc, ean: raw.ean || null, title: raw.title || null, brand: raw.brand || null, model: raw.model || null, size: raw.size || null, color: raw.color || null,
      asin: cleanAsin(raw.asin), category: raw.category || null,
      packCount: raw.title ? parsePack(raw.title) : null, images: (raw.images || []).map(safeImage).filter(Boolean).slice(0, 4), offers,
    };
  }

  // A direct Walmart product link: https://www.walmart.com/ip/<name>/<item id>. Tracking bits are dropped.
  function walmartLink(raw) {
    let u;
    try { u = new URL(String(raw || '').trim()); } catch { return { error: 'That isn’t a web link. Copy the address from the Walmart product page.' }; }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return { error: 'The link must start with https://' };
    if (!/(^|\.)walmart\.com$/i.test(u.hostname)) return { error: 'That link isn’t on walmart.com.' };
    const m = u.pathname.match(/^\/ip\/(?:([^/]+)\/)?(\d{4,})\/?$/);
    if (!m) return { error: 'That’s not a Walmart product page. Open the product, then copy the link (it has /ip/ in it).' };
    const slug = m[1] ? decodeURIComponent(m[1]) : '';
    return {
      store: 'Walmart',
      url: `https://www.walmart.com/ip/${m[1] ? encodeURIComponent(slug).replace(/%20/g, '-') + '/' : ''}${m[2]}`,
      itemId: m[2],
      titleHint: slug ? slug.replace(/-/g, ' ').replace(/\s+/g, ' ').trim() : null,
    };
  }
  // Pictures are shown only from Amazon's and Walmart's image servers (the page's privacy rules block others).
  const IMAGE_HOSTS = ['m.media-amazon.com', 'images-na.ssl-images-amazon.com', 'i5.walmartimages.com', 'target.scene7.com', 'images.thdstatic.com', 'pisces.bbystatic.com', 'i.ebayimg.com', 'mobileimages.lowes.com', 'images.openfoodfacts.org', 'images.openproductsfacts.org', 'images.openbeautyfacts.org'];
  function safeImage(raw) {
    if (!raw) return null;
    try {
      const u = new URL(String(raw).trim());
      return u.protocol === 'https:' && IMAGE_HOSTS.includes(u.hostname.toLowerCase()) ? u.href : null;
    } catch { return null; }
  }

  // ---------- one supplier order with several items ----------
  // items: [{ key, supplierUnits, unitPrice, taxPct, ratio, netPerUnit }]. Shipping and the order discount
  // ($ off and/or % off the goods) are applied once and split by each item's share of the goods.
  function orderTotals({ items, shipping = 0, discount = 0, discountPct = 0 }) {
    const rows = (items || []).map((it) => Object.assign({}, it, { goods: Math.max(0, (it.supplierUnits || 0) * (it.unitPrice || 0)) }));
    const G = rows.reduce((t, r) => t + r.goods, 0);
    const D = Math.min(G, Math.max(0, discount || 0) + G * Math.max(0, discountPct || 0) / 100);
    const S = G > 0 ? Math.max(0, shipping || 0) : 0;
    let tax = 0;
    for (const r of rows) {
      const share = G > 0 ? r.goods / G : 0;
      r.share = share;
      r.discount = D * share;
      r.shipping = S * share;
      r.tax = (r.goods - r.discount) * (r.taxPct || 0) / 100;
      r.total = r.goods - r.discount + r.tax + r.shipping;
      const ratio = r.ratio > 0 ? r.ratio : 1;
      r.yieldUnits = Math.floor((r.supplierUnits || 0) / ratio + 1e-9);
      r.costPerAmazonUnit = r.yieldUnits ? r.total / r.yieldUnits : null;
      r.totalProfit = r.netPerUnit != null && r.yieldUnits ? r.netPerUnit * r.yieldUnits - r.total : null;
      r.profitPerUnit = r.totalProfit != null ? r.totalProfit / r.yieldUnits : null;
      tax += r.tax;
    }
    const total = G - D + tax + S;
    const known = rows.filter((r) => r.totalProfit != null);
    return {
      items: rows, goods: G, discount: D, tax, shipping: S, total,
      totalProfit: known.length ? known.reduce((t, r) => t + r.totalProfit, 0) : null,
      profitMissing: rows.length - known.length,
    };
  }

  // ---------- test buy results ----------
  // batch: { boughtAt, qty, totalCost, sales: [{ at, qty, price, fees, shipping, refund, other }] }
  // estProfitPerUnit: the profit per unit the Buy List expected when you bought.
  function testBuySummary(batch, estProfitPerUnit = null, nowMs = Date.now()) {
    const qty = Math.max(0, +batch.qty || 0);
    const sales = Array.isArray(batch.sales) ? batch.sales : [];
    let sold = 0; let revenue = 0; let fees = 0; let shipping = 0; let refunds = 0; let other = 0; let returned = 0; let lastSale = null;
    for (const s of sales) {
      const q = Math.max(0, +s.qty || 0);
      sold += q;
      returned += Math.max(0, +s.returned || 0);
      revenue += q * (+s.price || 0);
      fees += +s.fees || 0;
      shipping += +s.shipping || 0;
      refunds += +s.refund || 0;
      other += +s.other || 0;
      if (q && s.at && (!lastSale || s.at > lastSale)) lastSale = s.at;
    }
    const unitCost = qty ? (+batch.totalCost || 0) / qty : 0;
    const netSold = Math.max(0, sold - returned);
    const costOfSold = unitCost * sold;
    const actualProfit = revenue - fees - shipping - refunds - other - costOfSold;
    const left = Math.max(0, qty - netSold);
    const start = batch.boughtAt ? new Date(batch.boughtAt).getTime() : NaN;
    let daysToSell = null; let daysSoFar = null; let estDaysLeft = null;
    if (Number.isFinite(start)) {
      daysSoFar = Math.max(0, Math.round((nowMs - start) / DAY_MS));
      if (qty && left === 0 && lastSale) daysToSell = Math.max(0, Math.round((new Date(lastSale).getTime() - start) / DAY_MS));
      else if (netSold > 0) {
        const span = Math.max(1, ((lastSale ? new Date(lastSale).getTime() : nowMs) - start) / DAY_MS);
        estDaysLeft = Math.ceil(left / (netSold / span));
      }
    }
    return {
      qty, sold, returned, netSold, left, revenue, fees, shipping, refunds, other, unitCost, costOfSold, actualProfit,
      actualPerUnit: netSold ? actualProfit / netSold : null,
      estPerUnit: estProfitPerUnit,
      estForSold: estProfitPerUnit != null ? estProfitPerUnit * netSold : null,
      diffPerUnit: estProfitPerUnit != null && netSold ? actualProfit / netSold - estProfitPerUnit : null,
      daysToSell, daysSoFar, estDaysLeft, lastSale,
      // Without the quantity and total cost, the cost of what sold is unknown: no profit is shown.
      missingCost: !(qty > 0) || !(+batch.totalCost > 0),
      oversold: qty > 0 && netSold > qty,
    };
  }

  // ---------- retailer products and Amazon verification ----------
  const sstr = (v, n) => (typeof v === 'string' && v.replace(/\s+/g, ' ').trim() ? v.replace(/\s+/g, ' ').trim().slice(0, n) : null);
  const smoney = (v) => (typeof v === 'number' && isFinite(v) && v > 0 && v < 100000 ? Math.round(v * 100) / 100 : null);
  const sint = (v, max) => { const n = typeof v === 'number' ? v : parseInt(v, 10); return Number.isInteger(n) && n >= 0 && n <= max ? n : null; };
  const siso = (v) => (v && !isNaN(new Date(v)) ? new Date(v).toISOString() : null);
  const httpsOnly = (v) => (typeof v === 'string' && /^https:\/\/[^\s"'<>]+$/.test(v) ? v.slice(0, 1000) : null);
  const STOCK = ['In stock', 'Limited', 'Out of stock'];

  // What the Edge extension read from a Walmart/Target product page (or what you typed). Only keeps
  // well-formed values; anything missing stays null so it shows as "Unavailable".
  function cleanRetailRead(d) {
    d = d && typeof d === 'object' ? d : {};
    const L = retailerLink(d.url || '');
    const store = L.store || (['Walmart', 'Target'].includes(d.store) ? d.store : sstr(d.store, 60));
    const digits = (v, lens) => { const s = String(v == null ? '' : v).replace(/\D/g, ''); return lens.includes(s.length) ? s : null; };
    const price = smoney(d.price);
    let sale = smoney(d.salePrice);
    let orig = smoney(d.originalPrice);
    if (!(sale && orig && orig > sale)) { sale = null; orig = null; }
    return {
      store: store || null,
      url: L.url || httpsOnly(d.url),
      itemId: L.itemId || sstr(d.itemId != null ? String(d.itemId) : null, 20),
      title: sstr(d.title, 300), image: safeImage(d.image), brand: sstr(d.brand, 80), model: sstr(d.model, 60),
      upc: digits(d.upc, [12]) || (digits(d.upc, [11]) ? '0' + digits(d.upc, [11]) : null), ean: digits(d.ean, [13]), gtin: digits(d.gtin, [8, 14]), sku: sstr(d.sku != null ? String(d.sku) : null, 40),
      size: sstr(d.size, 60), color: sstr(d.color, 60), variant: sstr(d.variant, 120),
      packCount: sint(d.packCount, 500) || null,
      price: price || sale, salePrice: sale, originalPrice: orig,
      availability: STOCK.includes(d.availability) ? d.availability : null,
      qty: sint(d.qty, 100000),
      readAt: siso(d.readAt) || new Date().toISOString(),
      readError: sstr(d.readError, 200),
    };
  }
  // The code to search with: UPC, else EAN, else GTIN.
  function retailCode(r) { return (r && (r.upc || r.ean || r.gtin)) || null; }

  // What the Edge extension read from an Amazon product page you opened.
  function cleanAmazonRead(d) {
    d = d && typeof d === 'object' ? d : {};
    const asin = cleanAsin(d.asin);
    if (!asin) return null;
    const digits = String(d.upc == null ? '' : d.upc).replace(/\D/g, '');
    return {
      asin, url: 'https://www.amazon.com/dp/' + asin,
      title: sstr(d.title, 300), image: safeImage(d.image), brand: sstr(d.brand, 80), model: sstr(d.model, 60),
      size: sstr(d.size, 60), color: sstr(d.color, 60), variant: sstr(d.variant, 120),
      packCount: sint(d.packCount, 500) || null, upc: [12, 13, 14].includes(digits.length) ? digits : null,
      category: sstr(d.category, 120), price: smoney(d.price), availability: sstr(d.availability, 80),
      rating: srating(d.rating), reviews: sint(d.reviews, 1e8),
      bsr: Array.isArray(d.bsr) ? d.bsr.filter((b) => b && sint(b.rank, 1e8) && sstr(b.category, 80)).slice(0, 5).map((b) => ({ rank: sint(b.rank, 1e8), category: sstr(b.category, 80) })) : parseBsr(d.bsrText),
      bought: sint(d.bought, 1e8) || parseBought(d.boughtText),
      readAt: siso(d.readAt) || new Date().toISOString(), readError: sstr(d.readError, 200),
    };
  }

  const AMZ_SEARCH = 'https://www.amazon.com/s?k=';
  // The three Amazon searches, in matching order. A search only opens Amazon's results: it never proves a match.
  //   o.titleFirst: put the exact-title search first (a scanned item whose name was found).
  function amazonSearches(r, o = {}) {
    r = r || {};
    const code = retailCode(r);
    const titleQ = r.title ? r.title.slice(0, 200) : null;
    const brandIn = r.brand && titleQ && titleQ.toLowerCase().includes(String(r.brand).toLowerCase());
    const nameBrandQ = titleQ && r.brand && !brandIn ? (r.brand + ' ' + titleQ).slice(0, 200) : null;
    const parts = [r.brand, r.model, r.size, r.color, r.packCount > 1 ? r.packCount + ' pack' : null].filter(Boolean);
    const detailQ = parts.length >= 2 ? parts.join(' ') : null;
    const upc = { key: 'upc', label: 'Search Amazon by UPC', q: code, url: code ? AMZ_SEARCH + encodeURIComponent(code) : null, why: code ? null : 'UPC unavailable — enter it first' };
    const title = { key: 'title', label: 'Search Amazon by exact title', q: titleQ, url: titleQ ? AMZ_SEARCH + encodeURIComponent(titleQ) : null, why: titleQ ? null : 'No product name' };
    const nameBrand = nameBrandQ ? [{ key: 'namebrand', label: 'Search Amazon by brand and name', q: nameBrandQ, url: AMZ_SEARCH + encodeURIComponent(nameBrandQ), why: null }] : [];
    const details = { key: 'details', label: 'Search Amazon by brand, model, size, color and pack', q: detailQ, url: detailQ ? AMZ_SEARCH + encodeURIComponent(detailQ) : null, why: detailQ ? null : 'Needs at least two of brand, model, size, color, pack' };
    return o.titleFirst && titleQ ? [title, ...nameBrand, upc, details] : [upc, title, ...nameBrand, details];
  }

  const normModel = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  // How well an Amazon listing matches the retailer product, following the matching order:
  // 1) UPC/EAN/GTIN, 2) brand + model number, 3) exact title plus size, color, variant and pack count.
  // This is only a hint: a match stays "Needs review" until you confirm it yourself.
  function matchConfidence(r, a) {
    r = r || {}; a = a || {};
    const agree = []; const conflicts = []; const unknown = [];
    const rc = [r.upc, r.ean, r.gtin].map(canonCode).filter(Boolean);
    const ac = [].concat(a.upc || [], a.upcs || [], a.upcList || []).map(canonCode).filter(Boolean);
    let basis = null;
    if (rc.length && ac.length) {
      if (rc.some((c) => ac.includes(c))) { agree.push('UPC matches'); basis = 'UPC'; } else conflicts.push('Different UPC');
    } else unknown.push(rc.length ? 'Amazon UPC unavailable' : 'Retailer UPC unavailable');
    const brandOk = r.brand && a.brand ? brandsCompatible(r.brand, a.brand) : null;
    if (brandOk === false) conflicts.push(`Brand differs (${r.brand} / ${a.brand})`);
    else if (brandOk) agree.push('Same brand');
    if (r.model && a.model) {
      if (normModel(r.model) === normModel(a.model)) { agree.push('Same model number'); if (!basis && brandOk) basis = 'Brand + model'; } else conflicts.push(`Model differs (${r.model} / ${a.model})`);
    }
    const rs = r.size || parseSize(r.title); const as = a.size || parseSize(a.title);
    if (rs && as) { const kr = sizeKey(rs); const ka = sizeKey(as); if (sizesDiffer(rs, as)) conflicts.push(`Size differs (${rs} / ${as})`); else if (kr && ka && kr.u === ka.u) agree.push('Same size'); else unknown.push('Size (different units)'); } else unknown.push('Size');
    if (r.color && a.color) { if (variantsDiffer(r.color, a.color)) conflicts.push(`Color differs (${r.color} / ${a.color})`); else agree.push('Same color'); }
    if (r.variant && a.variant) { if (variantsDiffer(r.variant, a.variant)) conflicts.push(`Variant differs (${r.variant} / ${a.variant})`); else agree.push('Same variant'); }
    const rp = r.packCount || parsePack(r.title); const ap = a.packCount || parsePack(a.title);
    if (rp && ap) { if (rp !== ap) conflicts.push(`Pack count differs (retailer ${rp}, Amazon ${ap})`); else agree.push('Same pack count'); } else unknown.push('Pack count');
    const sim = r.title && a.title ? similarity(r.title, a.title) : null;
    const normTitle = (t) => String(t || '').toLowerCase().replace(/&amp;/g, '&').replace(/[^a-z0-9]+/g, ' ').trim();
    const exactTitle = r.title && a.title && normTitle(r.title).length >= 8 && normTitle(r.title) === normTitle(a.title);
    if (exactTitle) agree.push('Exact same title');
    // A model number from one side printed in the other side's title (only when no model was given on that side).
    const mr = normModel(r.model); const ma = normModel(a.model);
    const modelInTitle = (mr.length >= 4 && /\d/.test(mr) && !a.model && normModel(a.title).includes(mr)) || (ma.length >= 4 && /\d/.test(ma) && !r.model && normModel(r.title).includes(ma));
    if (modelInTitle) agree.push('Model number appears in the title');
    if (!basis && modelInTitle && brandOk && !conflicts.length) basis = 'Brand + model in title';
    if (!basis && exactTitle && !conflicts.length) basis = 'Exact title';
    if (!basis && sim != null && sim >= 0.5 && !conflicts.length) basis = 'Title + details';
    if (!basis && !conflicts.length && brandOk && agree.includes('Same size') && agree.includes('Same pack count')) basis = 'Brand + size + pack';
    let level;
    if (conflicts.some((c) => /UPC|Brand/.test(c))) level = 'Low';
    else if (basis === 'UPC' && !conflicts.length) level = 'High';
    else if (basis === 'Brand + model' && !conflicts.length) level = 'High';
    else if (basis === 'UPC' || basis === 'Brand + model') level = 'Medium';
    else if (basis === 'Title + details') level = sim >= 0.7 && unknown.length === 0 ? 'Medium' : 'Low';
    else if (basis === 'Brand + size + pack' || basis === 'Brand + model in title' || basis === 'Exact title') level = 'Medium';
    else level = sim != null && sim >= 0.35 && !conflicts.length ? 'Low' : 'None';
    if (!basis && sim == null) basis = 'Not enough details';
    return { level, basis: basis || 'Title only', similarity: sim, agree, conflicts, unknown };
  }

  // ---------- barcodes ----------
  // GS1 check digit (UPC-A, UPC-E expanded, EAN-8, EAN-13, GTIN-14).
  function gtinCheckOk(code) {
    const d = String(code || '');
    if (!/^\d{8}$|^\d{12,14}$/.test(d)) return false;
    let sum = 0;
    for (let i = d.length - 2, w = 3; i >= 0; i--, w = w === 3 ? 1 : 3) sum += +d[i] * w;
    return (10 - (sum % 10)) % 10 === +d[d.length - 1];
  }
  // UPC-E (8 digits: number system, 6 digits, check) -> the 12-digit UPC-A it stands for.
  function upcEtoA(e) {
    const d = String(e || '').replace(/\D/g, '');
    if (d.length !== 8 || !/^[01]/.test(d)) return null;
    const ns = d[0]; const m = d.slice(1, 7); const chk = d[7]; const x = +m[5];
    let body;
    if (x <= 2) body = ns + m[0] + m[1] + m[5] + '0000' + m[2] + m[3] + m[4];
    else if (x === 3) body = ns + m.slice(0, 3) + '00000' + m[3] + m[4];
    else if (x === 4) body = ns + m.slice(0, 4) + '00000' + m[4];
    else body = ns + m.slice(0, 5) + '0000' + m[5];
    const a = body + chk;
    return gtinCheckOk(a) ? a : null;
  }
  // A scanned or typed barcode: which kind it is, whether its check digit is right, and other forms of the
  // same number to look for (an EAN-13 starting with 0 is also a UPC-A; a UPC-E stands for a UPC-A).
  // format: what the camera reported (upc_a, upc_e, ean_8, ean_13), when known.
  function readBarcode(raw, format) {
    const d = String(raw == null ? '' : raw).replace(/\D/g, '');
    const out = { code: null, type: null, valid: false, alts: [], error: null };
    if (format === 'upc_e' || (d.length === 8 && !format && !gtinCheckOk(d) && upcEtoA(d))) {
      const a = upcEtoA(d);
      if (!a) { out.error = 'That UPC-E barcode didn’t read correctly. Scan it again or type the number.'; return out; }
      return Object.assign(out, { code: a, type: 'UPC-E', valid: true, alts: [d] });
    }
    if (d.length === 11 && gtinCheckOk('0' + d)) return Object.assign(out, { code: '0' + d, type: 'UPC-A', valid: true, alts: [] });
    if (d.length === 11) { out.error = `${d} has 11 digits. A UPC-A has 12 (the first is often a 0 printed at the side of the bars) — check the number.`; return out; }
    const TYPE = { 8: 'EAN-8', 12: 'UPC-A', 13: 'EAN-13', 14: 'GTIN-14' };
    if (!TYPE[d.length]) { out.error = 'A barcode number has 8, 12, 13 or 14 digits.'; return out; }
    out.code = d; out.type = TYPE[d.length]; out.valid = gtinCheckOk(d);
    if (!out.valid) out.error = `The last digit of ${d} doesn’t match the rest (check digit). Scan it again, or check the number you typed.`;
    if (d.length === 13 && d[0] === '0') out.alts.push(d.slice(1));
    if (d.length === 14 && d.startsWith('00')) out.alts.push(d.slice(2));
    if (d.length === 8 && /^[01]/.test(d)) { const a = upcEtoA(d); if (a) out.alts.push(a); }
    return out;
  }

  // ---------- scan results: is this Amazon listing the scanned product? ----------
  // Turns the match details into one of three answers the scan screen shows:
  //   confirmed  you confirmed it, or the Amazon listing itself carries the scanned UPC with nothing conflicting
  //   uncertain  might be the same product: compare and confirm
  //   different  something important differs (UPC, brand, model, size, pack count), or you rejected it
  const HARD_CONFLICT = /UPC|Brand|Model|Size|Pack/;
  function matchVerdict(conf, o = {}) {
    conf = conf || { agree: [], conflicts: [], unknown: [], level: 'None', basis: 'Not enough details' };
    if (o.rejected) return { verdict: 'different', label: 'Different', why: ['You marked it not a match'] };
    if (o.confirmed) return { verdict: 'confirmed', label: 'Confirmed', why: [o.confirmed === 'upc' ? 'The Amazon listing carries the scanned UPC and nothing else conflicts' : 'Confirmed by you'] };
    const hard = conf.conflicts.filter((c) => HARD_CONFLICT.test(c));
    if (hard.length) return { verdict: 'different', label: 'Different', why: hard };
    if (conf.conflicts.length) return { verdict: 'uncertain', label: 'Uncertain', why: conf.conflicts };
    if (conf.level === 'High') return { verdict: 'uncertain', label: 'Likely the same — confirm', why: conf.agree };
    return { verdict: 'uncertain', label: 'Uncertain', why: conf.agree.length ? conf.agree.concat(conf.unknown.map((u) => u + ' not known')) : ['Not enough details to compare'] };
  }
  // The one listing DealShelf can match automatically: its own UPC list (from Keepa or the Amazon page,
  // not from an earlier confirmation) contains the scanned code and nothing conflicts. Several such
  // listings, or none, means you choose.
  //   cands: [{ asin, product, upcFromAmazon: boolean }]
  function autoMatch(scanned, cands) {
    const code = canonCode(retailCode(scanned));
    if (!code) return { asin: null, reason: 'nocode' };
    const strong = cands.filter((c) => {
      if (!c.upcFromAmazon || !c.product) return false;
      const ac = [].concat(c.product.upcList || [], c.product.eanList || []).map(canonCode);
      if (!ac.includes(code)) return false;
      return matchConfidence(scanned, c.product).conflicts.length === 0;
    });
    if (strong.length === 1) return { asin: strong[0].asin, reason: 'upc' };
    if (strong.length > 1) return { asin: null, reason: 'several', count: strong.length };
    return { asin: null, reason: cands.length ? 'unproven' : 'none' };
  }

  // ---------- deal analysis: every cost, the totals and what blocks "Ready to buy" ----------
  //   x: { sell: {value, src, at}, buy: {value (delivered cost of one Amazon unit), src, at} | null,
  //        parts: { store, url, price, shipping, taxPct, buyQty, ratio, stock, minUnits, minDollars, caseQty } | null,
  //        fees: { referral, fulfillment, missing }, inbound, prep, other, mode, fbmShip,
  //        match: 'confirmed' | 'uncertain' | 'different' | 'none', profit, roi, margin, breakEven,
  //        plannedUnits, targetProfit, targetRoi, staleDays, now }
  // Free-text stock ("In stock, 5 available", "OOS", "low") -> In stock / Limited / Out of stock / null.
  function stockState(v) {
    const t = String(v == null ? '' : v).toLowerCase();
    if (!t || t === 'unknown') return null;
    if (/out of stock|\boos\b|sold out|unavailable|not available|no stock/.test(t)) return 'Out of stock';
    if (/limited|low|few left|only \d/.test(t)) return 'Limited';
    if (/in stock|available|\byes\b|^\d+$/.test(t)) return 'In stock';
    return null;
  }
  function dealSheet(x) {
    const now = x.now || Date.now();
    const staleDays = x.staleDays > 0 ? x.staleDays : 7;
    const P = x.parts || null;
    const flags = [];
    const add = (code, text, blocking = true) => flags.push({ code, text, blocking });
    if (!(x.sell && x.sell.value > 0)) add('sell', 'Amazon selling price missing');
    else if (x.sell.src === 'csv') add('sellcsv', 'Amazon price is the supplier’s suggested price — check it on Amazon');
    else if (isStale(x.sell.at, staleDays, now)) add('sellstale', `Amazon price is older than ${staleDays} days (or has no date) — recheck it`);
    if (!x.buy) add('buy', 'Supplier price missing');
    else if (isStale(x.buy.at, staleDays, now)) add('buystale', `Supplier price is older than ${staleDays} days (or has no date) — recheck it`);
    if (x.fees && x.fees.missing) add('fee', x.mode === 'FBM' ? 'Shipping to the customer missing' : 'FBA fee missing — enter it from Amazon’s Revenue Calculator');
    if (x.packsAssumed) add('packs', 'Matched by UPC, but pack counts aren’t checked — compare the Amazon listing with the item');
    if (x.match === 'different') add('different', 'The item you’re buying looks different from the Amazon listing');
    else if (x.match !== 'confirmed') add('match', 'Amazon match not confirmed');
    // Only Seller Central can say whether you may sell an ASIN; until you check, it is "Not checked".
    if (x.eligibility === 'restricted') add('restricted', 'Restricted in Seller Central — you can’t sell this listing');
    else if (x.eligibility !== 'eligible') add('eligibility', 'Selling eligibility not checked — look up this ASIN in Seller Central');
    const stock = P ? stockState(P.stock) : null;
    if (stock === 'Out of stock') add('stock', `Out of stock${P.store ? ' at ' + P.store : ''}`);
    else if (!stock || stock === 'Unknown') add('stockunknown', 'Supplier stock unknown — check before ordering', false);
    else if (stock === 'Limited') add('stocklimited', `Limited stock${P.store ? ' at ' + P.store : ''}`, false);
    if (!P || !P.store) add('where', 'Where to buy isn’t recorded (the cost was typed in)', false);
    const complete = x.profit != null && x.sell && x.buy && !(x.fees && x.fees.missing);
    const tp = x.targetProfit || 0; const tr = x.targetRoi || 0;
    const meets = complete && x.profit >= tp && x.roi != null && x.roi * 100 >= tr;
    if (complete && !meets) add('target', x.profit > 0 ? 'Below your profit or ROI target' : 'Not profitable at this price');
    const units = Math.max(1, Math.floor(x.plannedUnits || 1));
    let plan = null;
    if (complete && P && P.price > 0) {
      plan = orderPlan({ amazonUnits: units, ratio: P.ratio || 1, unitPrice: P.price, shipping: P.shipping || 0, taxPct: P.taxPct || 0, minUnits: P.minUnits || 0, minDollars: P.minDollars || 0, caseQty: P.caseQty || 0, byCase: P.caseQty > 1, netPerUnit: x.profit + x.buy.value });
    }
    const totalProfit = complete ? (plan && plan.totalProfit != null ? plan.totalProfit : x.profit * units) : null;
    const taxPerUnit = P && P.price > 0 ? P.price * (P.taxPct || 0) / 100 * (P.ratio || 1) : null;
    const shipPerUnit = P && P.price > 0 ? (P.shipping || 0) / Math.max(1, P.buyQty || 1) * (P.ratio || 1) : null;
    const blocking = flags.filter((f) => f.blocking);
    const ready = blocking.length === 0;
    return {
      flags, ready, meets, complete,
      status: ready ? 'Ready to buy' : complete && blocking.every((f) => f.code === 'target') ? 'Checks pass — misses target' : 'Not ready',
      units, plan, totalProfit, taxPerUnit, shipPerUnit,
    };
  }

  // ---------- sales and revenue: measured where a source gives them, labelled estimates otherwise ----------
  // p: an Amazon product (Keepa fields when connected). own: your own sales from the Test Buy Tracker
  // [{ at, qty, price }]. Never estimates from a title or barcode: no Keepa demand data = unavailable.
  // Keepa "bought in past month" is Amazon's own rounded figure ("100+"), so it is shown as a minimum.
  function salesEstimate(p, o = {}) {
    const now = o.now || Date.now();
    p = p || {};
    const at = p.keepaLastUpdate || p.fetchedAt || null;
    const NA = (why) => ({ value: null, why });
    const priceAvg = (days) => {
      const b = p.prices && (p.prices.buyBox || p.prices.newLowest || p.prices.amazon);
      if (!b) return null;
      const w = days <= 30 ? b.avg30 : days <= 90 ? b.avg90 : days <= 180 ? b.avg180 : b.avg365 || b.avg180;
      if (w && w.avg > 0) return { value: w.avg, label: `${w.days || days}-day average price (Keepa)` };
      return b.value > 0 ? { value: b.value, label: 'current price (Keepa)' } : null;
    };
    const monthly = typeof p.monthlySold === 'number' && p.monthlySold > 0 ? p.monthlySold : null;
    const hist = Array.isArray(p.monthlySoldHistory) ? p.monthlySoldHistory.filter((h) => Array.isArray(h) && h[1] > 0) : [];
    const drops = p.salesRankDrops || {};
    const units = {};
    if (monthly) {
      units.month = { value: monthly, min: true, kind: 'measured', source: 'Amazon “bought in past month” via Keepa', method: 'Amazon shows a rounded minimum (for example 100+)', at, confidence: 'high' };
    } else if (drops.d30 > 0) {
      units.month = { value: drops.d30, min: true, kind: 'estimate', source: 'Keepa sales-rank drops', method: 'Each sales-rank drop in the last 30 days counted as at least one sale', at, confidence: 'medium' };
    }
    // Year: 12 monthly readings from Keepa's history, else rank drops over 365 days.
    const yearAgo = now - 365 * 864e5;
    const months = new Map();
    for (const [t, v] of hist) if (t >= yearAgo) months.set(new Date(t).toISOString().slice(0, 7), v);
    if (months.size >= 12) {
      const total = [...months.values()].slice(-12).reduce((a, b) => a + b, 0);
      units.year = { value: total, min: true, kind: 'estimate', source: 'Amazon “bought in past month” history via Keepa', method: 'Sum of the last 12 monthly readings', at, confidence: 'medium' };
    } else if (drops.d365 > 0) {
      units.year = { value: drops.d365, min: true, kind: 'estimate', source: 'Keepa sales-rank drops', method: 'Each sales-rank drop in the last 365 days counted as at least one sale', at, confidence: 'medium' };
    }
    const why = 'No measured sales or sales-rank data for this listing (needs Keepa). DealShelf never estimates sales from a title or barcode.';
    const whyWeek = 'No source reports weekly sales, and DealShelf doesn’t split a monthly figure into weeks.';
    const out = {};
    for (const [k, days] of [['week', 7], ['month', 30], ['year', 365]]) {
      const u = units[k] || NA(k === 'week' && units.month ? whyWeek : why);
      let rev = NA(u.value == null ? u.why : 'No Amazon price history to multiply by');
      if (u.value != null) {
        const pr = priceAvg(days);
        if (pr) rev = { value: Math.round(u.value * pr.value * 100) / 100, min: u.min, kind: 'estimate', source: u.source, method: `${u.min ? 'At least ' : ''}${u.value.toLocaleString('en-US')} units × ${pr.label} $${pr.value.toFixed(2)}`, at, confidence: u.confidence === 'high' ? 'medium' : u.confidence };
      }
      out[k] = { units: u, revenue: rev };
    }
    // Your own sales (Test Buy Tracker): measured from what you entered.
    const own = {};
    const sales = (o.own || []).filter((s) => s && s.at && +s.qty > 0);
    for (const [k, days] of [['week', 7], ['month', 30], ['year', 365]]) {
      const from = now - days * 864e5;
      const inP = sales.filter((s) => { const t = Date.parse(s.at); return Number.isFinite(t) && t >= from && t <= now; });
      own[k] = inP.length ? { units: inP.reduce((a, s) => a + +s.qty, 0), revenue: Math.round(inP.reduce((a, s) => a + +s.qty * (+s.price || 0), 0) * 100) / 100, kind: 'measured', source: 'Your Test Buy Tracker sales' } : null;
    }
    return { periods: out, own, hasDemand: Boolean(units.month || units.year) };
  }

  // ---------- selling eligibility ----------
  // Saved on the Amazon product record as { status: 'eligible' | 'restricted', at, by }. Only you can check it, in Seller Central.
  const ELIG_LABEL = { unchecked: 'Not checked', eligible: 'You can sell it (you checked in Seller Central)', restricted: 'Restricted in Seller Central' };
  function eligibilityOf(rec) {
    const e = rec && rec.eligibility;
    const code = e && (e.status === 'eligible' || e.status === 'restricted') ? e.status : 'unchecked';
    return { code, label: ELIG_LABEL[code], at: code === 'unchecked' ? null : e.at || null, by: code === 'unchecked' ? null : e.by || null };
  }
  const SELLER_CENTRAL_SEARCH = (asin) => 'https://sellercentral.amazon.com/product-search/search?q=' + encodeURIComponent(cleanAsin(asin) || '');

  // ---------- scan → Buy List guide ----------
  // c: { code, identified, identWhy, match: 'confirmed' | 'candidates' | 'none' | 'notfound' | 'notmatch', candidates,
  //      packsOk, missing: ['Amazon price', 'buy cost', 'FBA fee', ...], profit, meets, eligibility, onBuyList }
  // Each step: done / next / todo / warn (can carry on) / stop (nothing more to do). Exactly one step is "next" unless stopped or finished.
  const PLAIN_MISSING = {
    'confirmed Amazon match': 'a confirmed Amazon match',
    'Amazon price': 'the Amazon price — open the listing and type what it sells for',
    'buy cost': 'your buy cost — what the store charges you',
    'FBA fee': 'the FBA fee — from Amazon’s Revenue Calculator',
    'FBM shipping cost': 'your shipping cost to the customer',
  };
  function scanProgress(c) {
    const steps = [];
    const S = (key, label, state, text) => steps.push({ key, label, state, text });
    const money = (v) => (v < 0 ? '−$' : '$') + Math.abs(v).toFixed(2);
    S('scan', 'Scan', c.code ? 'done' : 'todo', c.code ? `Barcode ${c.code} read.` : 'Scan the barcode or type its number.');
    S('identify', 'Identify', c.identified ? 'done' : 'warn', c.identified ? 'Product name found.'
      : `Not identified. ${c.identWhy ? c.identWhy + ' ' : ''}You can still search Amazon by UPC, or type the name with Edit details.`);
    const confirmed = c.match === 'confirmed';
    const found = confirmed || c.candidates > 0;
    if (c.match === 'notfound') S('find', 'Find on Amazon', 'stop', 'You marked this as not sold on Amazon. Click Search again if that changes.');
    else S('find', 'Find on Amazon', found ? 'done' : 'todo', confirmed ? 'Amazon listing chosen.'
      : found ? `${c.candidates} possible Amazon listing${c.candidates === 1 ? '' : 's'} to compare.`
      : c.match === 'notmatch' ? 'Every result so far was marked not a match. Search again, or paste the right ASIN.'
      : 'Search Amazon (exact title first), open the right listing, then send it to DealShelf or paste its ASIN.');
    const verified = confirmed && Boolean(c.packsOk);
    S('verify', 'Verify product and pack', verified ? 'done' : 'todo', verified ? 'You confirmed the same product and the pack counts.'
      : confirmed ? 'Matched by UPC, but the pack counts aren’t checked. Compare how many items each listing contains.'
      : 'Compare brand, size, variant and how many items each listing contains, then click Confirm this match.');
    const missing = (c.missing || []).filter((m) => m !== 'confirmed Amazon match');
    S('costs', 'Enter costs', confirmed && !missing.length ? 'done' : 'todo', !confirmed ? 'After you confirm the match: record the Amazon price, the FBA fee and your buy cost.'
      : !missing.length ? 'Amazon price, Amazon fee and your buy cost are recorded.'
      : `Still needed: ${missing.map((m) => PLAIN_MISSING[m] || m).join('; ')}.`);
    const profitOk = c.profit != null && !missing.length && confirmed;
    const el = c.eligibility || 'unchecked';
    if (el === 'restricted') S('profit', 'Review profit', 'stop', 'Restricted in Seller Central — don’t buy this to sell on Amazon.');
    else S('profit', 'Review profit', profitOk && el === 'eligible' ? 'done' : 'todo', !profitOk ? 'Profit is worked out once every number above is recorded. Nothing is guessed.'
      : `${money(c.profit)} profit per unit (${c.meets ? 'meets' : 'misses'} your target). ${el === 'eligible' ? 'Selling eligibility checked.' : 'Selling eligibility: Not checked — look up this ASIN in Seller Central, then mark what it says.'}`);
    S('buy', 'Buy List', c.onBuyList ? 'done' : 'todo', c.onBuyList ? 'On your Buy List. Tick its checklist there before ordering.' : 'Add it to the Buy List to plan the order and track it.');
    const stopped = steps.some((x) => x.state === 'stop');
    const nx = stopped ? -1 : steps.findIndex((x) => x.state === 'todo');
    if (nx >= 0) steps[nx].state = 'next';
    return { steps, next: nx >= 0 ? steps[nx].key : null, stopped, finished: !stopped && nx < 0 };
  }

  // ---------- price stability ----------
  // From Keepa's 90-day low/high/average, or from at least 3 prices you recorded in the last 90 days.
  function priceStability(p, now = Date.now()) {
    const b = p && p.prices && (p.prices.buyBox || p.prices.newLowest || p.prices.amazon);
    const w = b && b.avg90;
    if (w && w.avg > 0 && w.min != null && w.max != null) return { swing: (w.max - w.min) / w.avg, from: 'Keepa 90-day low/high', points: null };
    const hist = (p && p.priceHistory || []).filter((h) => h.value > 0 && Date.parse(h.at) >= now - 90 * 864e5);
    if (hist.length >= 3) {
      const v = hist.map((h) => h.value); const avg = v.reduce((a, c) => a + c, 0) / v.length;
      return { swing: (Math.max(...v) - Math.min(...v)) / avg, from: `${hist.length} prices you recorded (90 days)`, points: hist.length };
    }
    return null;
  }

  // ---------- Winning Products ----------
  // Scores products whose profit DealShelf can verify (Product Finder tier "ranked"), from 0 to 100:
  //   profit 25 · ROI 20 · margin 10 · price freshness 10 · supplier stock 5 · demand 15 · competition 10 · price stability 5.
  // A score needs a verified deal: confirmed match, pack counts checked, Amazon price, cost and Amazon fee.
  // Anything not recorded scores 0 for that part and is listed as unknown, so missing data never helps a product.
  //   x: { assess (finderAssess result), profit, roi, margin, demand: { monthly, drops30, rank }, offers, stability, stock,
  //        packsOk (false = pack counts not checked), eligibility, ready (its Buy List entry is Ready to buy) }
  function winnerAssess(x, opts = {}) {
    const a = x.assess || {};
    const tp = opts.targetProfit > 0 ? opts.targetProfit : 3;
    const tr = opts.targetRoi > 0 ? opts.targetRoi : 30;
    const out = { eligible: a.tier === 'ranked' && x.packsOk !== false, score: null, parts: {}, reasons: [], flags: [], unknown: [], insufficient: [], status: 'Needs work', profitable: false, ready: false };
    if (!out.eligible) {
      out.insufficient = [].concat(a.missing || [], a.review || [], x.packsOk === false ? ['Pack counts not checked'] : []);
      if (!out.insufficient.length) out.insufficient.push('Profit can’t be verified yet');
      out.status = a.tier === 'notmatch' ? 'Not a match' : 'Needs work';
      return out;
    }
    const clamp = (v) => Math.max(0, Math.min(1, v));
    const P = out.parts;
    P.profit = Math.round(25 * clamp(x.profit / (2 * tp)));
    P.roi = Math.round(20 * clamp((x.roi * 100) / (2 * tr)));
    if (x.margin != null && isFinite(x.margin)) { P.margin = Math.round(10 * clamp(x.margin / 0.3)); out.reasons.push(`Margin ${(x.margin * 100).toFixed(1)}% (full points at 30%)`); }
    else { P.margin = 0; out.unknown.push('Margin'); }
    out.reasons.push('Amazon match confirmed by you', 'Pack counts checked');
    const stale = a.warnings || [];
    P.freshness = stale.length ? 0 : 10;
    if (!stale.length) out.reasons.push('Both prices checked recently');
    for (const w of stale) out.flags.push({ code: 'stale', text: w });
    if (x.stock === 'In stock') { P.stock = 5; out.reasons.push('In stock at the supplier'); }
    else if (x.stock === 'Limited') { P.stock = 2; out.flags.push({ code: 'limited', text: 'Limited supplier stock' }); }
    else if (x.stock === 'Out of stock') { P.stock = 0; out.flags.push({ code: 'oos', text: 'Out of stock at the supplier', blocking: true }); }
    else { P.stock = 0; out.unknown.push('Supplier stock'); }
    const d = x.demand || {};
    if (d.monthly > 0) { P.demand = Math.round(15 * clamp(Math.log10(d.monthly) / 3)); out.reasons.push(`${d.monthly.toLocaleString('en-US')}+ bought last month (Amazon, via Keepa)`); }
    else if (d.drops30 > 0) { P.demand = Math.round(15 * clamp(Math.log10(d.drops30 + 1) / 2.5) * 0.85); out.reasons.push(`${d.drops30} sales-rank drops in 30 days (Keepa) — about that many sales or more`); }
    else { P.demand = 0; out.unknown.push('Demand (needs Keepa or your own sales)'); }
    if (d.rank > 0) out.reasons.push(`Sales rank #${Number(d.rank).toLocaleString('en-US')} (Keepa)`);
    if (x.offers != null) {
      const n = x.offers;
      P.competition = Math.round(10 * (n <= 3 ? 1 : n <= 10 ? 0.6 : n <= 20 ? 0.3 : 0.1));
      out.reasons.push(`${n} new-offer seller${n === 1 ? '' : 's'} (Keepa)`);
      if (n > 20) out.flags.push({ code: 'crowded', text: `${n} sellers — crowded listing` });
    } else { P.competition = 0; out.unknown.push('Competition (needs Keepa)'); }
    if (x.stability) {
      const sw = x.stability.swing;
      P.stability = Math.round(5 * (sw < 0.05 ? 1 : sw < 0.1 ? 0.7 : sw < 0.2 ? 0.4 : 0.1));
      out.reasons.push(`Price moved ${(sw * 100).toFixed(0)}% low-to-high (${x.stability.from})`);
      if (sw >= 0.2) out.flags.push({ code: 'swing', text: `Amazon price swings ${(sw * 100).toFixed(0)}% — check the low before buying` });
    } else { P.stability = 0; out.unknown.push('Price stability (record a few prices or connect Keepa)'); }
    out.reasons.unshift(...(a.reasons || []).filter((r) => /Profit|Loses|ROI/.test(r)));
    out.score = Object.values(P).reduce((t, v) => t + v, 0);
    if (x.eligibility === 'restricted') out.flags.push({ code: 'restricted', text: 'Restricted in Seller Central — you can’t sell it', blocking: true });
    else if (x.eligibility !== 'eligible') out.flags.push({ code: 'eligibility', text: 'Selling eligibility: Not checked — look it up in Seller Central' });
    out.profitable = x.profit > 0;
    const blocking = out.flags.some((f) => f.blocking || f.code === 'stale' || f.code === 'eligibility');
    // "Ready to buy" only when the Buy List says so (its checklist, prices and eligibility) and nothing here blocks it.
    out.ready = Boolean(x.ready) && a.meetsTarget && x.eligibility === 'eligible' && !blocking;
    out.status = x.eligibility === 'restricted' ? 'Restricted — can’t sell'
      : !out.profitable ? 'Unprofitable'
      : !a.meetsTarget ? 'Profitable — below your target'
      : out.ready ? 'Ready to buy'
      : 'Meets your target — finish the checks';
    return out;
  }

  // What a product in Winning Products still needs, and the one next step to take.
  //   x: { kind, hasName, asin, leads (possible listings not confirmed yet), matchStatus, packsOk, packConflict, buy, sell, sellSrc, feeMissing, verified,
  //        profitable, eligibility, buyStatus ('review' | 'ready' | 'skip' | null) }
  const WIN_STEP = {
    identify: 'Identify product', find: 'Find Amazon listing', verify: 'Verify match', pack: 'Check pack size',
    cost: 'Enter purchase cost', price: 'Record Amazon price', fee: 'Record Amazon fees', deal: 'Complete deal check',
    elig: 'Check selling eligibility', buy: 'Add to Buy List', buylist: 'Finish Buy List checks', open: 'Open in Buy List', review: 'Open Deal Check',
  };
  function winnerPlan(x) {
    const missing = [];
    const steps = [];
    const need = (key, label) => { steps.push(key); if (label) missing.push(label); };
    if (!x.hasName && !x.asin) need('identify', 'Product name');
    if (!x.asin && x.leads > 0) need('verify', 'Confirmed match (possible listing found)');
    else if (!x.asin) need('find', x.matchStatus === 'notmatch' ? 'A matching Amazon listing' : 'Amazon listing');
    else if (x.matchStatus !== 'confirmed') need('verify', 'Confirmed match');
    if (x.packConflict || x.packsOk === false) need('pack', x.packConflict ? 'Pack sizes differ — check them' : 'Pack size check');
    if (x.buy == null) need('cost', 'Purchase cost');
    // The Amazon price and fees belong to a listing: they're asked for once there is one.
    if (x.asin && (!(x.sell > 0) || x.sellSrc === 'csv')) need('price', x.sellSrc === 'csv' ? 'Amazon price (the list’s price isn’t Amazon’s)' : 'Amazon price');
    if (x.asin && x.feeMissing) need('fee', 'Amazon fees');
    if (!x.verified) {
      if (!steps.length) need('deal', null);
      return { missing, next: { key: steps[0], label: WIN_STEP[steps[0]] } };
    }
    // Verified: unprofitable or restricted deals point back to their Deal Check; profitable ones move toward the Buy List.
    const key = x.profitable === false || x.eligibility === 'restricted' ? 'review' : x.eligibility === 'unchecked' || !x.eligibility ? 'elig'
      : !x.buyStatus || x.buyStatus === 'skip' ? 'buy' : x.buyStatus === 'ready' ? 'open' : 'buylist';
    return { missing, next: { key, label: WIN_STEP[key] } };
  }
  // One entry per product: the Amazon listing when known, else the barcode plus pack count, so different
  // sizes or pack quantities are never combined. Without either, the record stands alone.
  function winnerKey(x) {
    if (x.asin) return 'asin:' + x.asin;
    const c = x.upc ? canonCode(x.upc) : null;
    if (c) return 'upc:' + c + '|' + (x.pack > 0 ? x.pack : '?');
    return (x.kind || 'row') + ':' + (x.id || Math.random().toString(36).slice(2));
  }

  // ---------- backup file (move data between the laptop and the phone app) ----------
  // The data stores DealShelf saves (same names as the server's data\*.json files).
  const STORE_NAMES = ['amazon-items', 'supplier-lists', 'offers', 'buy-list', 'match-decisions', 'retail-items', 'test-buys', 'discover', 'suppliers', 'observations'];
  const BACKUP_FORMAT = 1;
  // Settings and saved calculations kept in the browser: keys starting with "apd".
  const isBackupBrowserKey = (k) => typeof k === 'string' && /^apd[.:]/.test(k);
  function makeBackup(stores, browser, meta = {}) {
    const out = { app: 'DealShelf', kind: 'backup', backupFormat: BACKUP_FORMAT, exportedAt: meta.now || new Date().toISOString(), from: meta.from || 'computer', stores: {}, browser: {} };
    for (const n of STORE_NAMES) out.stores[n] = stores && stores[n] !== undefined ? stores[n] : null;
    for (const k of Object.keys(browser || {})) if (isBackupBrowserKey(k)) out.browser[k] = String(browser[k]);
    return out;
  }
  // Why a file can't be restored, or null if it can. Checks everything before anything is replaced.
  function backupProblem(b) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) return 'This is not a DealShelf backup file.';
    if (b.app !== 'DealShelf' || b.kind !== 'backup') return 'This is not a DealShelf backup file.';
    if (!(b.backupFormat >= 1)) return 'This backup file has no format number.';
    if (b.backupFormat > BACKUP_FORMAT) return 'This backup was made by a newer DealShelf. Update this copy first.';
    if (!b.stores || typeof b.stores !== 'object' || Array.isArray(b.stores)) return 'The backup file has no data in it.';
    const shape = { 'amazon-items': 'object', 'match-decisions': 'object', suppliers: 'object' };
    for (const n of Object.keys(b.stores)) {
      if (!STORE_NAMES.includes(n)) return `Unknown data in the backup: "${n}".`;
      const v = b.stores[n];
      if (v === null) continue;
      const want = shape[n] || 'array';
      if (want === 'array' ? !Array.isArray(v) : (typeof v !== 'object' || Array.isArray(v))) return `The "${n}" data in the backup is damaged.`;
    }
    if (b.browser != null && (typeof b.browser !== 'object' || Array.isArray(b.browser))) return 'The settings in the backup are damaged.';
    return null;
  }
  // Short summary for the "replace your data?" question.
  function backupSummary(b) {
    const s = b.stores || {};
    const len = (v) => (Array.isArray(v) ? v.length : v && typeof v === 'object' ? Object.keys(v).length : 0);
    return { products: len(s['amazon-items']), lists: len(s['supplier-lists']), retail: len(s['retail-items']), buyList: len(s['buy-list']), testBuys: len(s['test-buys']), exportedAt: b.exportedAt, from: b.from };
  }

  // ---------- Product Finder ranking ----------
  // Decides where a product goes in Product Finder and says why, from recorded values only.
  //   x: { matchStatus, asin, sell: { value, src, at } | null, buy, buyAt, feeMissing, profit, roi,
  //        demand: { rank, monthly, at } | null }
  //   opts: { targetProfit, targetRoi (percent), staleDays, now (ms) }
  // tier: 'ranked'   every number known and the Amazon match confirmed by you (can go on the Buy List)
  //       'review'   numbers known but something must be checked first
  //       'missing'  a number DealShelf needs is not recorded (listed in .missing)
  //       'notmatch' you said the Amazon listing is not the same product
  // Nothing is estimated here: a value that isn't recorded is reported missing, never filled in.
  function finderAssess(x, opts = {}) {
    const now = opts.now || Date.now();
    const staleDays = opts.staleDays > 0 ? opts.staleDays : 7;
    const usd = (v) => (v < 0 ? '−$' : '$') + Math.abs(v).toFixed(2);
    const age = (at) => { const d = ageDays(at, now); return d == null ? 'date unknown' : d < 1 ? 'today' : Math.round(d) === 1 ? '1 day ago' : Math.round(d) + ' days ago'; };
    const SRC = { manual: 'checked by you', keepa: 'from Keepa', csv: 'from the supplier list' };
    const out = { tier: 'ranked', status: '', missing: [], review: [], warnings: [], reasons: [], meetsTarget: false, canBuy: false };
    if (x.matchStatus === 'notmatch') {
      out.tier = 'notmatch';
      out.status = 'Not a match';
      out.review.push('You marked this Amazon listing as a different product');
      return out;
    }
    const sell = x.sell && x.sell.value > 0 ? x.sell : null;
    if (!x.asin) out.missing.push('Amazon listing (link an ASIN)');
    if (!sell) out.missing.push('Amazon price');
    if (!(x.buy != null && isFinite(x.buy))) out.missing.push('source cost');
    if (x.feeMissing) out.missing.push('FBA fee');
    if (x.asin && x.matchStatus !== 'confirmed') out.review.push('Amazon match not confirmed by you');
    if (sell && sell.src === 'csv') out.review.push('Amazon price is the supplier’s suggested price — check it on Amazon');
    if (sell && sell.src !== 'csv' && isStale(sell.at, staleDays, now)) out.warnings.push('Amazon price ' + age(sell.at) + ' — recheck');
    if (x.buy != null && isStale(x.buyAt, staleDays, now)) out.warnings.push('Cost ' + age(x.buyAt) + ' — recheck');

    if (out.missing.length) { out.tier = 'missing'; out.status = 'Missing data'; return out; }
    if (out.review.length || x.profit == null) {
      out.tier = 'review';
      out.status = 'Needs review';
      if (!out.review.length) out.review.push('Profit could not be worked out from the recorded values');
      return out;
    }
    const tp = opts.targetProfit || 0;
    const tr = opts.targetRoi || 0;
    const roiPct = x.roi != null ? x.roi * 100 : null;
    out.meetsTarget = x.profit >= tp && roiPct != null && roiPct >= tr;
    out.canBuy = true;
    out.status = out.meetsTarget ? 'Meets target' : x.profit > 0 ? 'Below target' : 'Not profitable';
    out.reasons.push(x.profit > 0
      ? `Profit ${usd(x.profit)} per unit (${x.profit >= tp ? 'meets' : 'below'} your ${usd(tp)} target)`
      : `Loses ${usd(-x.profit)} per unit at this price`);
    if (roiPct != null) out.reasons.push(`ROI ${roiPct.toFixed(1)}% (${roiPct >= tr ? 'meets' : 'below'} your ${tr}% target)`);
    out.reasons.push('Amazon match confirmed by you');
    out.reasons.push(`Amazon price ${SRC[sell.src] || sell.src} ${age(sell.at)}`);
    if (x.demand && x.demand.rank != null) out.reasons.push(`Sales rank #${Number(x.demand.rank).toLocaleString('en-US')} (Keepa)`);
    if (x.demand && x.demand.monthly) out.reasons.push(`${Number(x.demand.monthly).toLocaleString('en-US')}+ bought last month (Keepa)`);
    return out;
  }
  // Sort order of the groups in Product Finder: best first.
  function finderGroup(a) {
    if (a.tier === 'ranked') return a.meetsTarget ? 0 : a.status === 'Below target' ? 1 : 2;
    return { review: 3, missing: 4, notmatch: 5 }[a.tier];
  }

  const MATCH_STATUS = { confirmed: 'Confirmed', review: 'Needs review', notfound: 'Not found', notmatch: 'Not a match' };
  // A retailer product's Amazon match status. Only your own confirmation makes it "Confirmed".
  function retailStatus(item) {
    if (!item) return 'review';
    const m = item.match || {};
    if (m.status === 'confirmed' && m.asin) return 'confirmed';
    const live = (item.candidates || []).filter((c) => !c.rejectedAt);
    if (live.length) return 'review';
    if (m.status === 'notfound') return 'notfound';
    if ((item.candidates || []).some((c) => c.rejectedAt)) return 'notmatch';
    return 'review';
  }

  // Everything that keeps a retailer product out of the ranked results. ctx: { productFor(asin) (the Amazon
  // details DealShelf has), staleDays, nowMs, hasPrice, hasFee, mode }.
  function retailIssues(item, ctx = {}) {
    const out = [];
    const prod = (cand) => (ctx.productFor && ctx.productFor(cand.asin)) || { asin: cand.asin };
    const st = retailStatus(item);
    const live = (item.candidates || []).filter((c) => !c.rejectedAt);
    const limit = ctx.staleDays || 7;
    if (!retailCode(item)) out.push({ code: 'upc', text: 'UPC unavailable — enter it (from the package or the product page)' });
    if (st === 'notfound') out.push({ code: 'notfound', text: 'Not found on Amazon' });
    else if (st === 'notmatch') out.push({ code: 'notmatch', text: 'Not a match — every Amazon result was rejected' });
    else if (st !== 'confirmed') {
      if (!live.length) out.push({ code: 'nomatch', text: 'No Amazon match yet — search Amazon and add the listing' });
      else if (live.length > 1) out.push({ code: 'multi', text: `${live.length} possible Amazon matches — choose one and confirm it` });
      else {
        const c = matchConfidence(item, prod(live[0]));
        if (c.basis === 'Title + details' || c.basis === 'Title only') out.push({ code: 'name', text: 'Matched by name only — unconfirmed' });
        else out.push({ code: 'confirm', text: 'Amazon match not confirmed yet — compare both listings, then confirm' });
      }
      for (const cand of live.slice(0, 3)) {
        const c = matchConfidence(item, prod(cand));
        for (const t of c.conflicts) {
          if (/Pack/.test(t)) out.push({ code: 'pack', text: `${cand.asin}: ${t}` });
          else if (/Size|Color|Variant/.test(t)) out.push({ code: 'size', text: `${cand.asin}: ${t}` });
        }
      }
    }
    if (st === 'confirmed') {
      const m = item.match;
      if (!(m.amazonPack > 0) || !(m.retailPack > 0)) out.push({ code: 'pack', text: 'Pack counts not confirmed' });
      if (!ctx.hasPrice) out.push({ code: 'amzprice', text: 'Amazon price missing — open the listing and enter it' });
      else if (isStale(ctx.amazonAt, limit, ctx.nowMs)) out.push({ code: 'amzstale', text: `Amazon price is older than ${limit} days` });
      if (ctx.mode !== 'FBM' && !ctx.hasFee) out.push({ code: 'fee', text: 'FBA fee missing — enter it from Amazon’s Revenue Calculator' });
    }
    if (item.price == null) out.push({ code: 'cost', text: 'Buy cost missing — enter the retailer price' });
    else if (isStale(item.checkedAt || item.readAt, limit, ctx.nowMs)) out.push({ code: 'stale', text: `${item.store || 'Retailer'} price is older than ${limit} days` });
    if (item.availability === 'Out of stock') out.push({ code: 'stock', text: `Out of stock at ${item.store || 'the retailer'}` });
    return out;
  }

  // Keep every price check: { value, at, src, url, id }. A repeat of the same check is ignored.
  function addPriceCheck(list, c) {
    list = Array.isArray(list) ? list : [];
    if (!(c && c.value > 0 && c.at)) return list;
    if (list.some((x) => x.at === c.at && x.value === c.value)) return list;
    list.push(Object.assign({}, c));
    list.sort((a, b) => String(a.at).localeCompare(String(b.at)));
    return list.length > 500 ? list.slice(-500) : list;
  }

  // ================= Discover: Amazon pages you send, sales performance, Where to Buy, wholesale =================
  // "2K+ bought in past month" (Amazon's own figure, shown on search results and some listings) -> 2000.
  function parseBought(txt) {
    const m = String(txt || '').replace(/,/g, '').match(/(\d+(?:\.\d+)?)\s*([KkMm])?\+?\s*bought in (?:the )?past month/);
    if (!m) return null;
    const n = parseFloat(m[1]) * (m[2] ? (/k/i.test(m[2]) ? 1000 : 1e6) : 1);
    return n > 0 && n < 1e8 ? Math.round(n) : null;
  }
  // "#1,234 in Home & Kitchen (See Top 100 in Home & Kitchen) #5 in Kitchen Utensils" -> [{rank, category}, …]
  function parseBsr(txt) {
    const out = [];
    const re = /#\s?([\d,]+)\s+in\s+([^#(]+?)(?=\s*\(|\s*#|$)/g;
    let m;
    const s = String(txt || '').replace(/\s+/g, ' ');
    while ((m = re.exec(s)) && out.length < 5) {
      const rank = parseInt(m[1].replace(/,/g, ''), 10);
      const category = m[2].trim().replace(/[.,;:]+$/, '').slice(0, 80);
      if (rank > 0 && category) out.push({ rank, category });
    }
    return out;
  }
  const srating = (v) => (typeof v === 'number' && v >= 0 && v <= 5 ? Math.round(v * 10) / 10 : null);
  // A Best Sellers page or search results page read by the Edge extension when you choose
  // "Send this Amazon list to DealShelf". Only what the page showed; anything unread stays null.
  function cleanAmazonList(d) {
    d = d && typeof d === 'object' ? d : {};
    let url = null;
    try { const u = new URL(String(d.url || '')); if (u.protocol === 'https:' && /(^|\.)amazon\.com$/.test(u.hostname)) url = u.href.slice(0, 500); } catch { /* not a link */ }
    const kind = d.kind === 'search' ? 'search' : d.kind === 'bestsellers' ? 'bestsellers' : null;
    const seen = new Set();
    const items = [];
    for (const r of Array.isArray(d.items) ? d.items.slice(0, 120) : []) {
      const asin = cleanAsin(r && r.asin);
      if (!asin || seen.has(asin)) continue;
      seen.add(asin);
      items.push({
        asin, rank: sint(r.rank, 100000) || null, title: sstr(r.title, 300), image: safeImage(r.image), price: smoney(r.price),
        rating: srating(r.rating), reviews: sint(r.reviews, 1e8), bought: sint(r.bought, 1e8), sponsored: r.sponsored === true,
        partial: r.partial === true, // only the ASIN and rank were on the page (the product hadn't loaded yet)
      });
    }
    let nextUrl = null;
    try { const u = new URL(String(d.nextUrl || '')); if (u.protocol === 'https:' && /(^|\.)amazon\.com$/.test(u.hostname)) nextUrl = u.href.slice(0, 500); } catch { /* none */ }
    return {
      kind, url, listTitle: sstr(d.listTitle, 160), category: sstr(d.category, 120), readAt: siso(d.readAt) || new Date().toISOString(), items, readError: sstr(d.readError, 200),
      // What the page itself said about the list: its page number, how many products it lists, and the next page.
      pageNo: sint(d.pageNo, 100) || null, pageTotal: sint(d.pageTotal, 1000) || null, nextUrl,
    };
  }
  // Adds a list you sent to your Discover products (one record per ASIN). Keeps the newest reading of each
  // field and remembers where it came from; nothing is estimated.
  function discoverMerge(list, read, now) {
    list = Array.isArray(list) ? list : [];
    const at0 = read.readAt || now || new Date().toISOString();
    const src = read.source || (read.kind === 'bestsellers' ? 'Amazon Best Sellers page' : read.kind === 'product' ? 'Amazon product page' : 'Amazon search results');
    // Where the reading came from: a page you captured in Edge, a file you imported, or a data source API.
    const origin = read.origin || (read.kind === 'api' ? 'api' : read.kind === 'import' ? 'import' : 'capture');
    let added = 0; let updated = 0;
    for (const r of read.items) {
      if (r.sponsored || !r.asin) continue; // ads aren't evidence of sales
      const at = r.at || at0;
      let e = list.find((x) => x.asin === r.asin);
      if (!e) { e = { asin: r.asin, firstSeenAt: at0, origin, seen: [] }; list.push(e); added++; } else updated++;
      if (!e.origin) e.origin = origin;
      for (const f of ['title', 'image', 'price', 'priceKind', 'rating', 'reviews', 'brand', 'offers', 'packCount', 'subCategory']) if (r[f] != null) { e[f] = r[f]; e[f + 'At'] = at; }
      if (Array.isArray(r.bsr) && r.bsr.length) { e.bsr = r.bsr; e.bsrAt = at; }
      if (Array.isArray(r.upcs) && r.upcs.length) e.upcs = r.upcs;
      if (r.price != null) e.priceSrc = src;
      if (r.listRank) e.bestseller = { rank: r.listRank, category: r.listCategory || read.category || null, url: read.url || null, at: r.listAt || at, src };
      else if (read.kind === 'bestsellers' && r.rank) e.bestseller = { rank: r.rank, category: read.category || read.listTitle || null, url: read.url, at, src };
      if (r.bought != null) e.bought = { value: r.bought, at, src: read.boughtSrc || 'Amazon (“bought in past month”)' };
      // A sales estimate from a file you imported (another tool's estimate, not Amazon's figure).
      if (r.estSales != null) e.estSales = { value: r.estSales, at, src: read.estSalesSrc || src };
      const cat = r.category || read.category;
      if (cat && (!e.category || read.kind === 'api')) e.category = cat;
      e.seen = [{ src, origin, title: read.listTitle || read.category || null, url: read.url || null, at }].concat((e.seen || []).filter((s) => !(s.url === (read.url || null) && s.src === src))).slice(0, 5);
      // When this reading was taken: the row's own date when the source gives one, otherwise the read time.
      if (!e.updatedAt || String(at) >= String(e.updatedAt) || e.seen.length === 1) e.updatedAt = at;
    }
    return { list, added, updated };
  }

  // Products from a connected data source (Keepa or SP-API), as the server returned them.
  // Only real values pass: bad numbers become null, pictures only from known picture hosts.
  function cleanApiDiscover(resp) {
    resp = resp || {};
    const n = (v, min = 0) => (typeof v === 'number' && Number.isFinite(v) && v >= min ? v : null);
    const str = (v, max = 300) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
    const items = (Array.isArray(resp.items) ? resp.items : []).filter((x) => x && /^[A-Z0-9]{10}$/.test(x.asin || '')).slice(0, 100).map((x) => ({
      asin: x.asin, title: str(x.title, 400), brand: str(x.brand, 120), image: safeImage(x.image),
      price: n(x.price) != null && x.price > 0 ? Math.round(x.price * 100) / 100 : null, priceKind: str(x.priceKind, 60),
      bsr: (Array.isArray(x.bsr) ? x.bsr : []).filter((b) => b && n(b.rank, 1) != null).slice(0, 4).map((b) => ({ rank: Math.round(b.rank), category: str(b.category, 120) || 'its category' })),
      category: str(x.category, 120), subCategory: str(x.subCategory, 120),
      rating: n(x.rating) != null && x.rating <= 5 ? Math.round(x.rating * 10) / 10 : null, reviews: n(x.reviews) != null ? Math.round(x.reviews) : null,
      bought: n(x.bought, 1), offers: n(x.offers) != null ? Math.round(x.offers) : null,
      upcs: (Array.isArray(x.upcs) ? x.upcs : []).map(String).filter((u) => /^\d{8,14}$/.test(u)).slice(0, 5),
      packCount: n(x.packCount, 1), listRank: n(x.listRank, 1), listCategory: str(x.listCategory, 120), listAt: str(x.listAt, 40),
      at: str(x.at, 40),
    }));
    return { kind: 'api', source: str(resp.source, 120) || 'Data source', readAt: str(resp.at, 40) || new Date().toISOString(), category: str(resp.category, 120), boughtSrc: 'Amazon “bought in past month”, via ' + (str(resp.provider, 20) === 'spapi' ? 'SP-API' : 'Keepa'), items };
  }

  // Sales performance: how well a product sells on Amazon, from real readings only.
  // Separate from the resale opportunity (your cost, fees and profit): a best seller can still lose money.
  //   x: { bought: {value, at}, keepaMonthly, keepaAt, bsr: [{rank, category}], bsrAt, bestseller: {rank, category, at},
  //        reviews, reviewsAt, rating, offers, offersAt }
  function salesPerformance(x, opts = {}) {
    x = x || {};
    const now = opts.now || Date.now();
    const lim = opts.staleDays > 0 ? opts.staleDays : 7;
    const status = (v, at, kind) => (v == null ? 'unavailable' : isStale(at, lim, now) ? 'outdated' : kind || 'verified');
    const fields = [];
    const add = (name, value, at, source, kind) => fields.push({ name, value, at: at || null, source, status: status(value, at, kind) });
    const monthly = x.bought && x.bought.value != null ? x.bought.value : x.keepaMonthly != null ? x.keepaMonthly : null;
    const monthlyAt = x.bought && x.bought.value != null ? x.bought.at : x.keepaAt;
    add('Bought in past month', monthly != null ? `${Number(monthly).toLocaleString('en-US')}+` : null, monthlyAt, x.bought && x.bought.value != null ? (x.bought.src && /via/.test(x.bought.src) ? x.bought.src : 'Amazon (shown on the page you sent)') : x.keepaMonthly != null ? 'Amazon, via Keepa' : 'Not shown — Amazon only shows it on some listings', 'verified');
    const top = (x.bsr || [])[0];
    add('Best Sellers Rank', top ? `#${top.rank.toLocaleString('en-US')} in ${top.category}` : null, x.bsrAt, top ? (x.bsrSrc || 'Amazon listing page') : 'Send the product page from Edge, or connect SP-API/Keepa');
    add('Best Sellers list', x.bestseller ? `#${x.bestseller.rank} in ${x.bestseller.category || 'its category'}` : null, x.bestseller && x.bestseller.at, (x.bestseller && x.bestseller.src) || 'Amazon Best Sellers page you sent');
    add('Reviews', x.reviews != null ? `${Number(x.reviews).toLocaleString('en-US')}${x.rating != null ? ` · ${x.rating}★` : ''}` : null, x.reviewsAt, x.reviewsSrc || 'Amazon page');
    add('Sellers on the listing', x.offers != null ? String(x.offers) : null, x.offersAt, x.offers != null ? (x.offersSrc || 'Keepa or SP-API') : 'Needs Keepa or SP-API');
    if (x.estSales && x.estSales.value != null) add('Estimated monthly sales (from your file)', `${Number(x.estSales.value).toLocaleString('en-US')} / month`, x.estSales.at, (x.estSales.src || 'Imported file') + ' — another tool’s estimate, not Amazon’s figure', 'estimated');
    let level = 'Unknown';
    let label = 'Sales unknown';
    const reasons = [];
    if (monthly != null) {
      level = monthly >= 1000 ? 'Strong' : monthly >= 100 ? 'Moderate' : 'Low';
      label = `${level} — ${Number(monthly).toLocaleString('en-US')}+ bought in the past month`;
      reasons.push(`Amazon shows ${Number(monthly).toLocaleString('en-US')}+ bought in the past month`);
    } else if (x.bestseller) {
      level = 'Best seller';
      label = `Best seller — #${x.bestseller.rank} in ${x.bestseller.category || 'its category'}, monthly sales not shown`;
      reasons.push('On an Amazon Best Sellers list (ranked by recent sales). Amazon doesn’t show how many sold, and DealShelf doesn’t guess.');
    } else if (top) {
      level = 'Ranked';
      label = `Ranked #${top.rank.toLocaleString('en-US')} in ${top.category} — monthly sales not shown`;
      reasons.push('A lower Best Sellers Rank means more recent sales, but Amazon doesn’t publish the number sold. DealShelf doesn’t convert a rank into sales.');
    } else if (x.estSales && x.estSales.value != null) {
      level = 'Estimate only';
      label = `Estimate only — about ${Number(x.estSales.value).toLocaleString('en-US')}/month according to ${x.estSales.src || 'your imported file'}`;
      reasons.push('The only sales figure is an estimate from a file you imported (not Amazon’s own number). Check it against Amazon before relying on it.');
    } else reasons.push('No sales reading yet. Send the Amazon page from Edge (right-click), or connect Keepa or SP-API.');
    const outdated = fields.filter((f) => f.status === 'outdated').map((f) => f.name);
    if (outdated.length) reasons.push(`Older than ${lim} days: ${outdated.join(', ')} — send the page again for a fresh reading`);
    return { level, label, reasons, fields, monthly };
  }

  // Where to Buy: search links on each retailer's own site. A search link is not an offer: an offer needs a
  // price you (or the extension) read from that retailer's product page.
  const RETAILERS = [
    { store: 'Walmart', search: 'https://www.walmart.com/search?q=', upc: true },
    { store: 'Target', search: 'https://www.target.com/s?searchTerm=', upc: true },
    { store: 'Costco', search: 'https://www.costco.com/CatalogSearch?keyword=' },
    { store: 'Sam’s Club', search: 'https://www.samsclub.com/s/' },
    { store: 'Walgreens', search: 'https://www.walgreens.com/search/results.jsp?Ntt=' },
    { store: 'CVS', search: 'https://www.cvs.com/search?searchTerm=' },
    { store: 'Home Depot', search: 'https://www.homedepot.com/s/' },
    { store: 'Lowe’s', search: 'https://www.lowes.com/search?searchTerm=' },
    { store: 'Best Buy', search: 'https://www.bestbuy.com/site/searchpage.jsp?st=' },
    { store: 'eBay', search: 'https://www.ebay.com/sch/i.html?_nkw=', upc: true },
    { store: 'Faire (wholesale)', search: 'https://www.faire.com/search?q=' },
    { store: 'Google Shopping', search: 'https://www.google.com/search?tbm=shop&q=', upc: true },
  ];
  function whereToBuyLinks(p) {
    p = p || {};
    const name = [p.brand && p.title && !String(p.title).toLowerCase().includes(String(p.brand).toLowerCase()) ? p.brand : null, p.title].filter(Boolean).join(' ').slice(0, 120);
    const upc = canonCode(p.upc) ? String(p.upc).replace(/\D/g, '') : null;
    return RETAILERS.map((r) => ({
      store: r.store,
      byName: name ? r.search + encodeURIComponent(name) : null,
      byUpc: upc && r.upc ? r.search + encodeURIComponent(upc) : null,
    })).filter((r) => r.byName || r.byUpc);
  }
  // Delivered cost per unit for a retailer offer you recorded: price + tax + shipping split over the units.
  function offerDelivered(o, taxPct) {
    if (!o || !(o.price > 0)) return null;
    return Math.round(deliveredUnitCost({ price: o.price, shipping: o.shipping || 0, taxPct: taxPct || 0, buyQty: o.buyQty || 1 }) / Math.max(1, o.packCount || 1) * 100) / 100;
  }

  // Wholesale research links (manual): they open searches, they don't prove anything.
  function brandResearchLinks(brand, upc) {
    const b = String(brand || '').trim();
    const g = (q) => 'https://www.google.com/search?q=' + encodeURIComponent(q);
    const gtin = canonCode(upc) ? String(upc).replace(/\D/g, '').padStart(14, '0') : null;
    return [
      b ? { label: `Find ${b}’s official website`, url: g(`${b} official website`) } : null,
      b ? { label: 'Wholesale / become a retailer page', url: g(`${b} wholesale OR "become a retailer" OR "retailer application"`) } : null,
      b ? { label: 'Authorized distributors', url: g(`${b} authorized distributor`) } : null,
      b ? { label: `${b} on Faire (wholesale marketplace)`, url: 'https://www.faire.com/search?q=' + encodeURIComponent(b) } : null,
      gtin ? { label: 'Who owns this barcode (GS1 lookup)', url: 'https://www.gs1.org/services/verified-by-gs1/results?gtin=' + gtin } : null,
    ].filter(Boolean);
  }

  // Supplier directory record (brand, manufacturer, distributor or retailer).
  const SUPPLIER_TYPES = ['Brand', 'Manufacturer', 'Distributor', 'Retailer'];
  const SUPPLIER_RESPONSE = ['Not contacted', 'Waiting for reply', 'Replied', 'No reply', 'Declined'];
  const SUPPLIER_APPLICATION = ['Not applied', 'Applied', 'Approved', 'Rejected'];
  const SUPPLIER_AMAZON = ['Unknown', 'Allowed', 'Allowed with authorization letter', 'Not allowed'];
  function cleanSupplier(s, now) {
    s = s && typeof s === 'object' ? s : {};
    const web = (v) => { try { const u = new URL(String(v || '').trim()); return /^https?:$/.test(u.protocol) ? u.href.slice(0, 300) : null; } catch { return null; } };
    const email = (v) => (/^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i.test(String(v || '').trim()) ? String(v).trim().slice(0, 120) : null);
    const pick = (v, list) => (list.includes(v) ? v : list[0]);
    return {
      id: s.id || 'S' + Math.random().toString(36).slice(2, 10),
      name: sstr(s.name, 120) || 'Unnamed supplier', type: pick(s.type, SUPPLIER_TYPES),
      website: web(s.website), email: email(s.email), wholesaleEmail: email(s.wholesaleEmail), phone: sstr(s.phone, 40),
      contactUrl: web(s.contactUrl), wholesaleUrl: web(s.wholesaleUrl),
      products: Array.isArray(s.products) ? s.products.filter((p) => p && (p.asin || p.upc)).slice(0, 200).map((p) => ({ asin: cleanAsin(p.asin), upc: p.upc ? String(p.upc).replace(/\D/g, '').slice(0, 14) : null, title: sstr(p.title, 160) })) : [],
      contactedAt: siso(s.contactedAt), response: pick(s.response, SUPPLIER_RESPONSE), application: pick(s.application, SUPPLIER_APPLICATION),
      moq: sstr(s.moq, 160), quotes: Array.isArray(s.quotes) ? s.quotes.slice(0, 100).map((q) => ({ product: sstr(q.product, 160), price: smoney(q.price), at: siso(q.at) })).filter((q) => q.price != null) : [],
      amazon: pick(s.amazon, SUPPLIER_AMAZON), notes: typeof s.notes === 'string' ? s.notes.slice(0, 4000) : '',
      source: sstr(s.source, 200), createdAt: siso(s.createdAt) || now || new Date().toISOString(), updatedAt: now || new Date().toISOString(),
      // Contact details found printed on the supplier's own website: the page and date. A detail you change
      // afterwards is no longer marked as found there.
      verified: (() => {
        const out = {};
        const v = s.verified && typeof s.verified === 'object' ? s.verified : {};
        for (const f of ['email', 'wholesaleEmail', 'phone']) {
          const x = v[f];
          const cur = f === 'phone' ? sstr(s.phone, 40) : email(s[f]);
          if (x && cur && String(x.value || '').toLowerCase() === cur.toLowerCase() && web(x.page)) out[f] = { value: cur, page: web(x.page), at: siso(x.at) };
        }
        return out;
      })(),
    };
  }
  // A professional first wholesale inquiry. You review and edit it; DealShelf never sends it.
  function wholesaleEmail(biz, brand, products) {
    biz = biz || {};
    const name = sstr(biz.name, 120) || 'AAvender';
    const who = sstr(brand, 120) || 'your company';
    const items = (products || []).filter((p) => p && p.title).slice(0, 5);
    const sig = [biz.contact, name, biz.website, biz.email, biz.phone, biz.address].map((v) => sstr(v, 200)).filter(Boolean);
    const subject = `Wholesale account inquiry — ${name}`;
    const body = [
      `Hello ${who} team,`,
      '',
      `My name is ${sstr(biz.contact, 80) || '[your name]'} and I represent ${name}, an online retailer${biz.since ? ` operating since ${sstr(biz.since, 20)}` : ''}. We sell on Amazon and are interested in opening a wholesale account to carry ${who} products.`,
      items.length ? `\nWe are particularly interested in:\n${items.map((p) => `• ${p.title}${p.upc ? ` (UPC ${p.upc})` : ''}`).join('\n')}` : null,
      '',
      'Could you please share:',
      '• How to open a wholesale account, and any application form',
      '• Your current product catalog and wholesale price list',
      '• Minimum order quantity or minimum opening order',
      '• Whether authorized resale on Amazon is allowed, and any reseller policy or authorization letter',
      '• Confirmation that orders come with valid wholesale invoices',
      '• Shipping terms (lead times, freight, prepaid/collect)',
      '• Volume or tiered discounts',
      '',
      biz.taxNote ? `${sstr(biz.taxNote, 200)}\n` : null,
      'Thank you for your time. I look forward to hearing from you.',
      '',
      'Best regards,',
      ...(sig.length ? sig : [name]),
    ].filter((l) => l !== null).join('\n');
    return { subject, body };
  }

  // ================= Imported files, collected pages and history =================
  // Columns DealShelf can read from a product research file (Helium 10, Jungle Scout, Keepa exports, your own sheet).
  // Order matters: the first rule that fits a header wins, and each column is used once.
  const IMPORT_FIELDS = [
    { key: 'image', label: 'Picture URL', re: /\b(image|img|picture|photo|thumbnail)\b/ },
    { key: 'asin', label: 'ASIN', re: /\basin\b/ },
    { key: 'url', label: 'Amazon link', re: /\b(url|link)\b/ },
    { key: 'upc', label: 'UPC / EAN', re: /\b(upc|ean|gtin|barcode)\b/ },
    { key: 'title', label: 'Title', re: /\b(title|product name|item name|product details|name|product)\b/ },
    { key: 'brand', label: 'Brand', re: /\b(brand|manufacturer)\b/ },
    { key: 'bought', label: 'Bought in past month (Amazon)', re: /bought in (the )?past month/ },
    { key: 'estSales', label: 'Estimated monthly sales (file)', re: /\b(sales|units sold|unit sales)\b/, not: /revenue|\$|rank|velocity/ },
    { key: 'reviews', label: 'Number of ratings', re: /\b(review count|reviews|number of (ratings|reviews)|ratings count|rating count|of ratings|of reviews)\b/, not: /velocity|rating$/ },
    { key: 'rating', label: 'Star rating', re: /\b(rating|ratings|stars|star rating|average rating)\b/ },
    { key: 'bsr', label: 'Best Sellers Rank', re: /\b(bsr|sales rank|best sellers? rank|rank)\b/ },
    { key: 'category', label: 'Category', re: /\b(category|department|niche)\b/ },
    { key: 'offers', label: 'Number of sellers', re: /\b(sellers|offers|seller count|fba sellers)\b/, not: /best ?sellers? rank/ },
    { key: 'price', label: 'Amazon price', re: /\b(price|buy box|buybox)\b/, not: /cost|fee|wholesale|net|profit|margin|supplier/ },
    { key: 'packCount', label: 'Pack count', re: /\b(pack|package quantity|number of items|unit count)\b/ },
    { key: 'date', label: 'Date collected', re: /\b(date|collected|captured|updated|scraped|time)\b/ },
  ];
  const headerKey = (h) => String(h || '').toLowerCase().replace(/[_\-./()#:]+/g, ' ').replace(/\s+/g, ' ').trim();
  // headers: the file's first row. Returns { field: columnIndex } for the columns it recognises.
  function importAutoMap(headers) {
    const map = {};
    const used = new Set();
    for (const f of IMPORT_FIELDS) {
      for (let i = 0; i < (headers || []).length; i++) {
        if (used.has(i)) continue;
        const h = headerKey(headers[i]);
        if (!h || !f.re.test(h) || (f.not && f.not.test(h))) continue;
        map[f.key] = i; used.add(i); break;
      }
    }
    return map;
  }
  const numIn = (v) => { const m = String(v == null ? '' : v).replace(/,/g, '').match(/-?\d+(?:\.\d+)?/); return m ? parseFloat(m[0]) : null; };
  const kNum = (v) => { const m = String(v == null ? '' : v).replace(/,/g, '').match(/(-?\d+(?:\.\d+)?)\s*([KkMm])?/); return m ? Math.round(parseFloat(m[1]) * (m[2] ? (/k/i.test(m[2]) ? 1000 : 1e6) : 1)) : null; };
  const asinFrom = (v) => {
    const s = String(v == null ? '' : v).trim();
    const m = s.match(/\/(?:dp|gp\/product|gp\/aw\/d|product-reviews)\/([A-Z0-9]{10})(?:[/?#]|$)/i);
    return cleanAsin(m ? m[1] : s);
  };
  // rows: data rows (header row removed); map: { field: column }. opts: { fileName, sourceName, collectedAt, firstRow }.
  // Only values that are in the file are used. A row without a valid ASIN can't become a Discover product.
  function importRows(rows, map, opts = {}) {
    const col = (row, k) => (map[k] != null && map[k] >= 0 ? String(row[map[k]] == null ? '' : row[map[k]]).trim() : '');
    const name = sstr(opts.sourceName, 80) || sstr(opts.fileName, 120) || 'file';
    const source = `Imported file: ${name}`;
    const collectedAt = (opts.collectedAt && parseDate(opts.collectedAt)) || new Date().toISOString();
    const items = []; const skipped = []; const seen = new Set();
    (rows || []).slice(0, 20000).forEach((row, i) => {
      const n = (opts.firstRow || 2) + i;
      if (!Array.isArray(row) || !row.some((x) => String(x == null ? '' : x).trim())) return;
      const asin = asinFrom(col(row, 'asin')) || asinFrom(col(row, 'url'));
      if (!asin) { skipped.push({ row: n, why: col(row, 'asin') || col(row, 'url') ? 'not a valid ASIN' : 'no ASIN' }); return; }
      if (seen.has(asin)) { skipped.push({ row: n, why: `${asin} appears again (first row kept)` }); return; }
      seen.add(asin);
      const category = sstr(col(row, 'category'), 120);
      const bsrTxt = col(row, 'bsr');
      let bsr = /\bin\b/i.test(bsrTxt) ? parseBsr(bsrTxt.startsWith('#') ? bsrTxt : '#' + bsrTxt) : [];
      if (!bsr.length) { const r = numIn(bsrTxt); if (r >= 1 && r < 1e8) bsr = [{ rank: Math.round(r), category: category || 'its category' }]; }
      const rating = numIn(col(row, 'rating'));
      const reviews = kNum(col(row, 'reviews'));
      const price = numIn(col(row, 'price'));
      const offers = numIn(col(row, 'offers'));
      const pack = numIn(col(row, 'packCount'));
      const upc = cleanCode(col(row, 'upc'));
      const date = col(row, 'date') ? parseDate(col(row, 'date')) : null;
      const bought = col(row, 'bought') ? parseBought(col(row, 'bought') + (/bought/i.test(col(row, 'bought')) ? '' : ' bought in past month')) : null;
      const est = kNum(col(row, 'estSales'));
      items.push({
        asin, title: sstr(col(row, 'title').replace(/<[^>]*>/g, ''), 400), brand: sstr(col(row, 'brand'), 120), image: safeImage(col(row, 'image')),
        price: smoney(price), rating: srating(rating), reviews: reviews != null && reviews >= 0 && reviews < 1e8 ? reviews : null,
        bsr, category, offers: offers != null && offers >= 0 && offers < 10000 ? Math.round(offers) : null,
        packCount: pack >= 1 && pack < 1000 ? Math.round(pack) : null, upcs: upc ? [upc] : [],
        bought: bought || null, estSales: est != null && est >= 0 && est < 1e8 ? est : null,
        at: date && Date.parse(date) <= Date.now() + 864e5 ? date : null,
      });
    });
    return { kind: 'import', origin: 'import', source, readAt: collectedAt, items, skipped, boughtSrc: `Amazon “bought in past month”, as recorded in ${name}`, estSalesSrc: name };
  }

  // An Amazon product page you collected from Edge, as one Discover product.
  function productCaptureRead(a) {
    if (!a || !a.asin) return null;
    const crumbs = a.category ? a.category.split(' › ') : [];
    return {
      kind: 'product', origin: 'capture', source: 'Amazon product page you collected', url: a.url, readAt: a.readAt,
      items: [{
        asin: a.asin, title: a.title, image: a.image, price: a.price, rating: a.rating, reviews: a.reviews, bsr: a.bsr || [], bought: a.bought || null,
        brand: a.brand, packCount: a.packCount, upcs: a.upc ? [a.upc] : [], category: crumbs[0] || (a.bsr && a.bsr[0] ? a.bsr[0].category : null), subCategory: crumbs.length > 1 ? crumbs[crumbs.length - 1] : null,
      }],
    };
  }

  // ---------- history: every reading of a product, kept as a dated observation ----------
  const ORIGIN_LABEL = { capture: 'Collected from an Amazon page', import: 'Imported from a file', api: 'From a data source API' };
  function observationsOf(read) {
    const out = [];
    const origin = read.origin || (read.kind === 'api' ? 'api' : read.kind === 'import' ? 'import' : 'capture');
    const src = read.source || (read.kind === 'bestsellers' ? 'Amazon Best Sellers page' : read.kind === 'product' ? 'Amazon product page' : 'Amazon search results');
    for (const r of read.items || []) {
      if (!r || !r.asin || r.sponsored) continue;
      const o = { asin: r.asin, at: r.at || read.readAt, src, origin };
      if (r.price != null) o.price = r.price;
      const listRank = r.listRank || (read.kind === 'bestsellers' ? r.rank : null);
      if (listRank) { o.listRank = listRank; o.listCategory = r.listCategory || read.category || null; }
      if (Array.isArray(r.bsr) && r.bsr[0]) { o.bsr = r.bsr[0].rank; o.bsrCategory = r.bsr[0].category; }
      if (r.rating != null) o.rating = r.rating;
      if (r.reviews != null) o.reviews = r.reviews;
      if (r.bought != null) o.bought = r.bought;
      if (r.estSales != null) o.estSales = r.estSales;
      if (r.offers != null) o.offers = r.offers;
      if (Object.keys(o).length > 4) out.push(o); // at least one reading besides who/when/where
    }
    return out;
  }
  // Adds observations, skipping exact repeats (same product, time and source). Keeps the newest `max`.
  function addObservations(list, obs, max = 50000) {
    list = Array.isArray(list) ? list : [];
    const key = (o) => o.asin + '|' + o.at + '|' + o.src;
    const have = new Set(list.map(key));
    let added = 0;
    for (const o of obs || []) { if (!have.has(key(o))) { list.push(o); have.add(key(o)); added++; } }
    if (list.length > max) { list.sort((a, b) => String(a.at).localeCompare(String(b.at))); list.splice(0, list.length - max); }
    return { list, added };
  }
  // A product's observations, newest first, and how its price, rank and ratings changed.
  function historyOf(list, asin) {
    const obs = (Array.isArray(list) ? list : []).filter((o) => o.asin === asin).sort((a, b) => String(b.at).localeCompare(String(a.at)));
    const change = (f) => {
      const v = obs.filter((o) => o[f] != null);
      if (v.length < 2) return null;
      return { first: v[v.length - 1][f], firstAt: v[v.length - 1].at, last: v[0][f], lastAt: v[0].at, count: v.length };
    };
    return { obs, price: change('price'), bsr: change('bsr'), listRank: change('listRank'), reviews: change('reviews') };
  }

  // ---------- possible Amazon listings for one of your retailer products ----------
  // pool: Amazon listings DealShelf already has (Discover products, Amazon pages you sent, UPCitemdb's ASIN).
  // Ranked by the matching order (UPC, brand + model, exact title, details). Never confirms anything.
  function amazonCandidates(r, pool, o = {}) {
    const order = { High: 0, Medium: 1, Low: 2 };
    const out = [];
    const seen = new Set();
    for (const a of pool || []) {
      if (!a || !a.asin || seen.has(a.asin) || (o.skip && o.skip.includes(a.asin))) continue;
      seen.add(a.asin);
      const c = matchConfidence(r, a);
      if (c.level === 'None') continue;
      if (c.level === 'Low' && !(c.similarity >= 0.3) && !c.agree.length) continue;
      out.push({ asin: a.asin, title: a.title || null, image: a.image || null, brand: a.brand || null, src: a.src || null, c });
    }
    const net = (m) => m.c.agree.length - m.c.conflicts.length;
    out.sort((x, y) => order[x.c.level] - order[y.c.level] || net(y) - net(x) || (y.c.similarity || 0) - (x.c.similarity || 0));
    return out.slice(0, o.max || 6);
  }

  // A polite follow-up to a wholesale inquiry that hasn't been answered. You review it; DealShelf never sends it.
  function wholesaleFollowUp(biz, brand, contactedAt, products) {
    biz = biz || {};
    const name = sstr(biz.name, 120) || 'AAvender';
    const who = sstr(brand, 120) || 'your company';
    const when = siso(contactedAt) ? new Date(contactedAt).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }) : null;
    const items = (products || []).filter((p) => p && p.title).slice(0, 3);
    const sig = [biz.contact, name, biz.website, biz.email, biz.phone].map((v) => sstr(v, 200)).filter(Boolean);
    return {
      subject: `Following up: wholesale account inquiry — ${name}`,
      body: [
        `Hello ${who} team,`,
        '',
        `I’m following up on my email${when ? ` of ${when}` : ''} about opening a wholesale account for ${name}.${items.length ? ` We remain interested in ${items.map((p) => p.title).join('; ')}.` : ''}`,
        '',
        'If there is a better person or department to contact about new retail accounts, I would be grateful if you could point me to them. I’m also happy to complete an application form if you have one.',
        '',
        'Thank you for your time.',
        '',
        'Best regards,',
        ...(sig.length ? sig : [name]),
      ].join('\n'),
    };
  }

  return { IMPORT_FIELDS, importAutoMap, importRows, productCaptureRead, ORIGIN_LABEL, observationsOf, addObservations, historyOf, amazonCandidates, wholesaleFollowUp, parseBought, parseBsr, cleanAmazonList, discoverMerge, cleanApiDiscover, salesPerformance, RETAILERS, whereToBuyLinks, offerDelivered, brandResearchLinks, SUPPLIER_TYPES, SUPPLIER_RESPONSE, SUPPLIER_APPLICATION, SUPPLIER_AMAZON, cleanSupplier, wholesaleEmail, winnerPlan, winnerKey, WIN_STEP, eligibilityOf, ELIG_LABEL, SELLER_CENTRAL_SEARCH, scanProgress, PLAIN_MISSING, stockState, gtinCheckOk, upcEtoA, readBarcode, matchVerdict, autoMatch, dealSheet, salesEstimate, priceStability, winnerAssess, STORE_NAMES, makeBackup, backupProblem, backupSummary, isBackupBrowserKey, finderAssess, finderGroup, cleanRetailRead, retailCode, cleanAmazonRead, amazonSearches, matchConfidence, MATCH_STATUS, retailStatus, retailIssues, addPriceCheck, walmartQueries, walmartLink, retailerLink, retailerOfUrl, retailerSearch, upcItem, merchantName, shippingCost, safeImage, IMAGE_HOSTS, ageDays, isStale, orderPlan, orderTotals, testBuySummary, canonCode, cleanCode, cleanNum, parseDate, buildSupplierRow, deliveredUnitCost, migrateItem, addPriceHistory, sizeKey, sizesDiffer, variantsDiffer, compareDetails, supplierSide, cleanAsin, parsePack, parseSize, tokens, similarity, brandsCompatible, matchOffers, indexProducts, matchSupplierRow, packRatio, maxBuyCost, amazonPrice, itemFromKeepa, productFromItem, uniqCodes, PRICE_NAMES };
});
