// DealShelf: Walmart/Target products (sent by the DealShelf Link extension or added by hand), the Amazon
// Verification panel, and the Review Queue. Saved in data/retail-items.json on this computer.
// Rules: a retailer product never borrows the ASIN of the product you were looking at before; an ASIN you
// type, a search link, a saved UPC or a Keepa result is only a *possible* match ("Needs review") until you
// click "Confirm this match" yourself. One exception, for barcode scans: when exactly one Amazon listing
// carries the scanned UPC in Amazon's own data (Keepa or the Amazon page) and nothing conflicts, it is
// matched automatically (labelled as such, with Undo); pack counts stay unconfirmed until you check them. Profit is shown only for confirmed matches with every number present.
(function () {
  'use strict';
  const A = window.APD;
  const { $, esc, money, pctFmt, signCls, nowIso, fmtTime, badge, num, Store } = A;
  const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
  const safeUrl = (u) => (u && /^https:\/\//i.test(u) ? u : null);
  const staleDays = () => A.settings().staleDays || 7;
  const ACTIVE_KEY = 'apd:verifyActive';
  const ACTIVE_HOURS = 12;
  const V = { sel: null, keepaBusy: false, keepaMsg: null, edit: false };
  const ST = Core.MATCH_STATUS;
  const newId = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const byId = (id) => (Store.retail || []).find((x) => x.id === id) || null;
  const unavail = (why) => `<span class="unavail" title="${esc(why || 'No source has this value')}">Unavailable</span>`;
  const unavailShow = (why) => `<span class="unavail">Unavailable</span> <span class="sub muted">${esc(why)}</span>`;
  const RC_URL = 'https://sellercentral.amazon.com/revcal';
  const PHONE = Boolean(window.DEALSHELF_PHONE);
  // The store's name for messages; a scanned item has none until you type it.
  const sn = (it) => it.store || (it.origin === 'scan' ? 'store' : 'retailer');

  // ---------- which retailer product is open in the Verification panel ----------
  // Saved with your data (not in the browser), so the Amazon handoff finds it whether DealShelf is open at
  // localhost or 127.0.0.1, in this tab or a new one.
  function activeItem() {
    let best = null;
    for (const it of Store.retail || []) {
      if (it.activeAt && (!best || it.activeAt > best.activeAt)) best = it;
    }
    if (!best || Date.now() - Date.parse(best.activeAt) > ACTIVE_HOURS * 3600e3) return null;
    return best;
  }
  function setActive(id) {
    const at = nowIso();
    for (const it of Store.retail || []) { if (it.activeAt && it.id !== id) delete it.activeAt; }
    const it = id ? byId(id) : null;
    if (it) it.activeAt = at;
    saveRetail();
    try { localStorage.removeItem(ACTIVE_KEY); } catch { /* old setting, no longer used */ }
    V.sel = null; V.keepaMsg = null; V.edit = false;
    if (!it || (V.handoff && V.handoff.retailId !== it.id)) V.handoff = null;
  }

  // ---------- saving retailer products ----------
  const DESC = ['title', 'image', 'brand', 'model', 'upc', 'ean', 'gtin', 'sku', 'size', 'color', 'variant', 'packCount'];
  function priceSrcOf(it) { return it.fieldSrc && it.fieldSrc.price === 'you' ? 'manual' : 'page'; }
  function addRetailPrice(it, value, at, src) {
    it.price = value;
    it.checkedAt = at;
    it.fieldSrc.price = src === 'manual' ? 'you' : 'page';
    it.history = Core.addPriceCheck(it.history, { value, at, src, url: it.url, id: it.itemId || Core.retailCode(it) || null, store: it.store });
  }
  // Same store and item number (or the same link) = the same product: update it instead of adding another.
  function upsertRetail(d) {
    Store.retail = Store.retail || [];
    let it = Store.retail.find((x) => x.store === d.store && ((d.itemId && x.itemId === d.itemId) || (d.url && x.url === d.url)));
    const isNew = !it;
    if (!it) {
      it = { id: newId('R'), createdAt: nowIso(), fieldSrc: {}, candidates: [], match: {}, history: [], shipping: null };
      Store.retail.push(it);
    }
    it.fieldSrc = it.fieldSrc || {};
    for (const k of ['store', 'url', 'itemId']) if (d[k]) it[k] = d[k];
    for (const f of DESC) if (d[f] != null && it.fieldSrc[f] !== 'you') { it[f] = d[f]; it.fieldSrc[f] = 'page'; }
    // What the page shows right now: price, sale/original price, stock and quantity.
    it.salePrice = d.salePrice; it.originalPrice = d.originalPrice;
    if (d.availability) it.availability = d.availability;
    it.qty = d.qty != null ? d.qty : it.qty != null && !isNew ? it.qty : null;
    it.readAt = d.readAt;
    it.readError = d.readError || null;
    if (d.price != null) addRetailPrice(it, d.price, d.readAt, 'page');
    it.updatedAt = nowIso();
    addSavedUpcCandidate(it);
    syncOffer(it);
    return { it, isNew };
  }
  // A saved Amazon product with the same UPC is offered as a possible match (still Needs review).
  function addSavedUpcCandidate(it) {
    const code = Core.retailCode(it);
    const saved = code ? Store.itemByCode(code) : null;
    if (saved && saved.asin) addCandidate(it, saved.asin, 'saved-upc');
  }
  function addCandidate(it, asin, src) {
    it.candidates = it.candidates || [];
    const c = it.candidates.find((x) => x.asin === asin);
    if (c) { if (src === 'amazon-page' || src === 'you') { c.src = c.src === 'saved-upc' ? src : c.src; } return c; }
    const n = { asin, src, addedAt: nowIso() };
    it.candidates.push(n);
    return n;
  }
  function saveRetail() { Store.save('retail-items'); }

  // Amazon details you sent from an Amazon page, saved to the Amazon product (never over what you typed).
  function saveAmazonRead(a) {
    const it = A.ensureItem(a.asin);
    it.fieldSrc = it.fieldSrc || {};
    for (const f of ['title', 'brand', 'model', 'size', 'color', 'variant', 'packCount', 'image', 'category']) {
      if (a[f] != null && it.fieldSrc[f] !== 'manual') { it[f] = a[f]; it.fieldSrc[f] = 'amazon-page'; }
    }
    if (a.upc) { it.upcs = Core.uniqCodes([...(it.upcs || []), a.upc]); it.fieldSrc = it.fieldSrc || {}; it.fieldSrc.upcs = 'amazon-page'; }
    it.amazonPage = { at: a.readAt, availability: a.availability || null, rating: a.rating != null ? a.rating : null, reviews: a.reviews != null ? a.reviews : null, bsr: a.bsr && a.bsr.length ? a.bsr : null, bought: a.bought || null };
    // The same product in Discover gets the fresher readings too.
    const d = (Store.discover || []).find((x) => x.asin === a.asin);
    if (d) {
      for (const f of ['title', 'image', 'price', 'rating', 'reviews']) if (a[f] != null) { d[f] = a[f]; d[f + 'At'] = a.readAt; }
      if (a.bought) d.bought = { value: a.bought, at: a.readAt, src: 'Amazon (“bought in past month”)' };
      d.updatedAt = a.readAt;
      Store.save('discover');
    }
    if (a.price) {
      Core.addPriceHistory(it, a.price, a.readAt, 'manual', 'Read from the Amazon page you sent');
      it.manualPrice.note = 'Read from the Amazon page you sent';
    }
    it.amazonUrl = a.url;
    it.updatedAt = nowIso();
    Store.save('amazon-items');
    return it;
  }

  // ---------- the confirmed match becomes a retailer offer for that ASIN ----------
  function syncOffer(it) {
    const st = Core.retailStatus(it);
    let f = it.offerId ? Store.offers.find((o) => o.id === it.offerId) : Store.offers.find((o) => o.retailId === it.id);
    if (st !== 'confirmed') {
      if (f && f.matchConfirmedAt) { f.matchConfirmedAt = null; f.updatedAt = nowIso(); Store.save('offers'); }
      return f || null;
    }
    const m = it.match;
    const p = A.productFor(m.asin);
    if (!f) {
      f = { id: newId('O'), createdAt: nowIso(), source: 'extension', retailId: it.id, buyQty: 1, taxPct: A.settings().taxPct || 0 };
      Store.offers.push(f);
    }
    const code = Core.retailCode(it);
    Object.assign(f, {
      asin: m.asin, upcs: code ? [code] : [], title: (p && p.title) || it.title, retailerTitle: it.title, store: it.store || (it.origin === 'scan' ? 'Scanned item (store not set)' : null), url: it.url,
      matchBy: m.by || 'you', packsAssumed: Boolean(m.packsAssumed),
      brand: it.brand, size: it.size, variant: [it.color, it.variant].filter(Boolean).join(', ') || null, packCount: m.retailPack,
      price: it.price, shipping: it.shipping || 0, shippingEntered: it.shipping != null, stock: it.availability || 'Unknown', qty: it.qty,
      image: it.image, checkedAt: it.checkedAt || it.readAt, priceSrc: priceSrcOf(it), matchConfirmedAt: m.at,
      history: it.history, updatedAt: nowIso(),
    });
    if (it.store === 'Walmart') f.walmartId = it.itemId; else if (it.store === 'Target') f.targetId = it.itemId;
    it.offerId = f.id;
    Store.save('offers');
    return f;
  }

  // Profit for a confirmed retailer product: the same numbers as its row in Where to Buy.
  function retailDeal(it) {
    if (Core.retailStatus(it) !== 'confirmed' || !it.offerId) return null;
    const p = A.productFor(it.match.asin);
    if (!p || !A.offerRowsFor) return null;
    const x = A.offerRowsFor(p).find((r) => r.o.id === it.offerId);
    if (!x) return null;
    const r = x.r;
    const ok = Boolean(r && r.verdictReady);
    return { p, x, r, ok, buyCost: x.buyCost, profit: ok ? r.now.profit : null, roi: ok ? r.now.roi : null, sell: r && r.sell ? r.sell : null, missing: r ? r.missing : ['buy cost'] };
  }
  function issuesOf(it) {
    const d = retailDeal(it);
    // Confirmed but no store price yet: the Amazon price and fee you recorded for the listing still count.
    const conf = !d && Core.retailStatus(it) === 'confirmed' && it.match && it.match.asin ? A.productFor(it.match.asin) : null;
    const p = d ? d.p : conf;
    const ap = !d && conf ? Core.amazonPrice(conf) : null;
    const sell = (d && d.sell) || (ap ? { value: ap.value, at: ap.checkedAt } : null);
    const rr = d && d.r ? d.r : conf ? A.resolve(conf, A.freshOverrides()) : null;
    return Core.retailIssues(it, {
      staleDays: staleDays(), hasPrice: Boolean(sell), amazonAt: sell ? sell.at || sell.checkedAt || (p && p.keepaLastUpdate) : null,
      hasFee: Boolean(rr && !rr.fee.missing), mode: rr ? rr.mode : 'FBA',
      productFor: (asin) => evidence(A.productFor(asin), asin),
    });
  }

  A.retailIssuesOf = (it) => issuesOf(it); // Winning Products: same checks as the verification panel

  // ---------- receiving from the extension ----------
  async function receiveRetail(raw) {
    await A.storeReady;
    const d = Core.cleanRetailRead(raw);
    if (!d.url && !d.title) { A.showBanner('The extension could not read that page. Add the product by hand in Product Finder → Review Queue.', 'error'); return; }
    const { it, isNew } = upsertRetail(d);
    saveRetail();
    setActive(it.id);
    A.switchTab('single');
    renderAll();
    const sec = $('#verifySection');
    if (sec) sec.scrollIntoView({ block: 'start' });
    A.showBanner(`${isNew ? 'Received' : 'Updated'} <b>${esc(it.title || it.url)}</b> from ${esc(it.store || 'the retailer')} (read ${esc(fmtTime(d.readAt))}).${d.readError ? ' <b>The page could not be read</b> — fill in the details from the page.' : ''} Verify the Amazon match below.`);
  }

  async function receiveAmazon(raw) {
    await A.storeReady;
    const a = Core.cleanAmazonRead(raw);
    if (!a) { A.showBanner('The extension could not find an ASIN on that Amazon page.', 'error'); return; }
    saveAmazonRead(a);
    const got = `Received Amazon <b>${esc(a.asin)}</b>${a.title ? ' — ' + esc(a.title.slice(0, 120)) : ' (the page title couldn’t be read)'}`;
    const priceNote = a.price ? `Amazon price ${money(a.price)} read from the page (${esc(fmtTime(a.readAt))}).` : a.readError ? 'Amazon price unavailable — open the listing and enter the price you see.' : 'The Amazon page showed no price — open the listing and enter the price you see.';
    const it = activeItem();
    if (it) {
      // Attach it to the Walmart/Target product you're reviewing. A received ASIN always replaces
      // "Not found"; it is a possible match (Needs review) until you click Confirm this match.
      const st = Core.retailStatus(it);
      let note = '';
      if (st === 'confirmed' && it.match.asin === a.asin) {
        note = 'Already confirmed by you — the Amazon details were updated.';
      } else {
        if (st === 'confirmed') { note = `Your earlier confirmation of ${esc(it.match.asin)} was removed: confirm the new one if it’s the same product.`; dropConfirmUpc(it.match.asin); }
        else if (st === 'notfound') note = 'Your earlier “no Amazon listing” mark was cleared.';
        it.match = {};
        addCandidate(it, a.asin, 'amazon-page').rejectedAt = null;
        syncOffer(it);
      }
      it.activeAt = nowIso();
      it.updatedAt = nowIso();
      saveRetail();
      V.sel = a.asin;
      V.handoff = { asin: a.asin, title: a.title, at: nowIso(), retailId: it.id, note, priceNote, readError: a.readError };
      A.switchTab('single');
      renderAll();
      const sec = $('#verifySection');
      if (sec) sec.scrollIntoView({ block: 'start' });
      A.showBanner(`${got}. Added to <b>${esc(it.store || 'retailer')}: ${esc((it.title || '').slice(0, 80))}</b>. ${Core.retailStatus(it) === 'confirmed' ? 'Status: <b>Confirmed</b>.' : 'Status: <b>Needs review</b> until you click <b>Confirm this match</b>.'} ${note}`);
      return;
    }
    // No Walmart/Target product open: open the Amazon product on its own, with everything that was read.
    await A.openDealCheck(a.asin);
    A.showBanner(`${got}. No Walmart or Target product was open for review, so it opened as its own Amazon product. ${priceNote}${a.readError ? ' ' + esc(a.readError) : ''}`);
  }

  // ---------- the Amazon Verification panel ----------
  function dl(rows) {
    return `<dl class="kv vk">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join('')}</dl>`;
  }
  const fieldTag = (it, f) => { const s = it.fieldSrc && it.fieldSrc[f]; return s ? ' ' + badge(s === 'you' ? 'manual' : s) : ''; };
  const val = (it, f, why) => (it[f] != null && it[f] !== '' ? esc(it[f]) + fieldTag(it, f) : unavail(why || `The ${it.store || 'retailer'} page didn’t show it`));

  // Where a scanned item's name came from, or why no name was found.
  const NAME_SRC = { upcitemdb: 'UPCitemdb', csv: 'your supplier list', 'saved-upc': 'a saved Amazon product with this UPC', you: 'you', keepa: 'Keepa', page: 'the store page' };
  const CATALOGS = 'Open Products Facts, Open Food Facts and Open Beauty Facts';
  function noNameReason(it) {
    const sc = it.scan || {};
    const out = [];
    const srcs = sc.catalogSources || [];
    if (sc.catalog === 'none') out.push(`The free catalogs (${CATALOGS}) have no entry for this barcode.`);
    else if (sc.catalog === 'offline') out.push('This device is offline, so the free catalogs couldn’t be checked.');
    else if (sc.catalog === 'error') {
      out.push(srcs.filter((s) => s.detail).map((s) => s.detail).join(' '));
      const none = srcs.filter((s) => s.status === 'none').map((s) => s.name);
      if (none.length) out.push(`${none.join(' and ')} ${none.length > 1 ? 'have' : 'has'} no entry.`);
    } else if (!sc.catalog) out.push('The free catalogs weren’t checked for this scan (it was made before they were added to the computer version).');
    if (sc.upcitemdb === 'none' || sc.upcitemdb === 'noasin' && !it.title) out.push('UPCitemdb doesn’t know this barcode.');
    else if (sc.upcitemdb === 'off') out.push('The free UPCitemdb lookup is off (Settings).');
    else if (sc.upcitemdb === 'error') out.push((sc.errors || []).filter((e) => /^UPCitemdb/.test(e)).join(' ') || 'The UPCitemdb lookup failed.');
    return out.filter(Boolean).join(' ');
  }
  function identBox(it) {
    if (it.origin !== 'scan' || !it.scan) return '';
    const sc = it.scan;
    const when = sc.catalogAt ? ` <span class="muted small">Catalogs checked ${esc(fmtTime(sc.catalogAt))}${sc.catalogCached ? ' (saved answer)' : ''}.</span>` : '';
    if (it.title) {
      const s = it.fieldSrc && it.fieldSrc.title;
      const from = s === 'open-catalog' ? (sc.catalogSource || 'an open catalog') : NAME_SRC[s] || s || 'an unknown source';
      const link = s === 'open-catalog' && sc.catalogUrl ? ` <a href="${esc(sc.catalogUrl)}" target="_blank" rel="noopener noreferrer">Catalog entry ↗</a>` : '';
      const ps = it.image && it.fieldSrc && it.fieldSrc.image;
      const picFrom = ps && ps !== s ? ` Picture from ${esc(ps === 'open-catalog' ? (sc.catalogSource || 'an open catalog') : NAME_SRC[ps] || ps)}.` : !it.image ? ' No source has a picture.' : '';
      return `<div class="ident ident-ok"><b>Product identified</b> — details from ${esc(from)}.${picFrom}${link}${when}<div class="small">This is not an Amazon match. Compare the item and pack size with the Amazon listing before you confirm.</div></div>`;
    }
    return `<div class="ident ident-no"><b>Product not identified.</b> ${esc(noNameReason(it))}${when} <button type="button" class="link" data-v="rescan">Look up again</button><div class="small">Search Amazon by UPC, or type the name with <b>Edit details</b>.</div></div>`;
  }

  function retailCard(it) {
    const code = Core.retailCode(it);
    const priceTxt = it.price != null
      ? `<b>${money(it.price)}</b>${it.salePrice && it.originalPrice ? ` <span class="muted">sale · was ${money(it.originalPrice)}</span>` : ''} ${badge(priceSrcOf(it) === 'page' ? 'page' : 'manual')} <span class="sub">${esc(fmtTime(it.checkedAt || it.readAt))}</span>`
      : unavailShow(it.origin === 'scan' ? 'Not entered — type the store price above' : 'The page showed no price — enter it with Edit details…');
    const codeTxt = code ? `${esc(code)} <span class="muted small">${it.upc ? 'UPC' : it.ean ? 'EAN' : 'GTIN'}</span>${fieldTag(it, it.upc ? 'upc' : it.ean ? 'ean' : 'gtin')}`
      : `<span class="unavail">UPC unavailable</span> <span class="row tight"><input data-in="upc" placeholder="Enter UPC" inputmode="numeric" maxlength="14"><button type="button" data-fix="upc" data-id="${it.id}">Save UPC</button></span>`;
    const searchQ = it.origin === 'scan' ? (it.title || code || '') : (code || it.title || '');
    const hist = (it.history || []).slice(-6).reverse();
    const scanForm = it.origin === 'scan' ? `<form class="row tight wrap scan-price" data-v="storeprice" data-id="${it.id}">
        <input data-in="store" list="storeList" placeholder="Store (e.g. Walmart)" value="${esc(it.store || '')}" style="width:150px">
        <input data-in="price" type="number" min="0" step="0.01" placeholder="Price $" value="${it.price != null ? esc(it.price) : ''}" style="width:100px">
        <select data-in="stock" aria-label="Stock"><option value="">Stock?</option>${['In stock', 'Limited', 'Out of stock'].map((o) => `<option${it.availability === o ? ' selected' : ''}>${o}</option>`).join('')}</select>
        <button type="submit" class="${it.price == null ? 'primary' : ''}">${it.price == null ? 'Save store price' : 'Update store price'}</button></form>` : '';
    return `<h4>${it.origin === 'scan' ? `Scanned item${it.store ? ' at ' + esc(it.store) : ''}` : esc(it.store || 'Retailer') + ' product'}</h4>${scanForm}
      <div class="vprod">${it.image ? `<img src="${esc(it.image)}" alt="" referrerpolicy="no-referrer">` : '<div class="noimg">No picture</div>'}
        <div><div class="title">${it.url ? `<a href="${esc(it.url)}" target="_blank" rel="noopener noreferrer">${esc(it.title || it.url)}</a>` : esc(it.title || (it.origin === 'scan' ? 'Product name not known yet' : 'Untitled product'))}</div>${identBox(it)}
        ${it.readError ? `<div class="warn">The extension couldn’t read this page (${esc(it.readError)}). Fill in what you see.</div>` : ''}</div></div>
      ${dl([
        ['Price', priceTxt],
        ['Shipping', it.shipping != null ? money(it.shipping) + ' ' + badge('manual') : `<span class="muted">Not entered (counted as $0)</span>`],
        ['Stock', it.availability ? esc(it.availability) + fieldTag(it, 'availability') : unavailShow(it.origin === 'scan' ? 'Not recorded' : 'The page didn’t show stock')],
        ['Qty available', it.qty != null ? esc(it.qty) : unavailShow(it.origin === 'scan' ? 'Not recorded' : 'The page didn’t show a quantity')],
        ['UPC / EAN / GTIN', codeTxt],
        ['Item # / SKU', [it.itemId ? esc(it.itemId) : '', it.sku ? esc(it.sku) : ''].filter(Boolean).join(' · ') || unavail()],
        ['Brand', val(it, 'brand')], ['Model', val(it, 'model')], ['Size', val(it, 'size')], ['Color', val(it, 'color')],
        ['Variant', val(it, 'variant')], ['Pack count', val(it, 'packCount', it.origin === 'scan' ? 'Not known — count the items in the package' : 'Not shown — enter how many items the listing contains')],
        ...(it.origin === 'scan' ? [['Category', val(it, 'category', 'No source gave a category')], ['Description', val(it, 'description', 'No source gave a description')]] : []),
        [it.origin === 'scan' ? 'Scanned' : 'Checked', it.origin === 'scan' && it.scan ? esc(fmtTime(it.scan.at)) : it.readAt ? esc(fmtTime(it.readAt)) : '—'],
      ])}
      <div class="row wrap">
        ${it.url ? `<a class="btn" href="${esc(it.url)}" target="_blank" rel="noopener noreferrer">Open at ${esc(sn(it))} ↗</a>` : ''}
        <a class="btn" href="${esc(Core.retailerSearch('Walmart', searchQ))}" target="_blank" rel="noopener noreferrer">Search Walmart ↗</a>
        <a class="btn" href="${esc(Core.retailerSearch('Target', searchQ))}" target="_blank" rel="noopener noreferrer">Search Target ↗</a>
        <button type="button" data-v="edit">${V.edit ? 'Close edit' : 'Edit details…'}</button>
      </div>
      ${V.edit ? editForm(it) : ''}
      ${hist.length ? `<details class="vhist"><summary>Price checks (${it.history.length})</summary><table class="data compact"><tbody>${hist.map((h) => `<tr><td>${money(h.value)}</td><td>${badge(h.src === 'manual' ? 'manual' : 'page')}</td><td>${esc(fmtTime(h.at))}</td></tr>`).join('')}</tbody></table></details>` : ''}`;
  }

  function editForm(it) {
    const v = (f) => (it[f] != null ? esc(it[f]) : '');
    return `<form class="vedit" data-id="${it.id}">
      <div class="dlg-grid">
        <div class="wide"><label>Title</label><input name="title" value="${v('title')}"></div>
        <div class="wide"><label>Product link</label><input name="url" value="${v('url')}" placeholder="https://www.walmart.com/ip/…"></div>
        <div><label>Price $ (today)</label><input name="price" type="number" min="0" step="0.01" value="${it.price != null ? it.price : ''}"></div>
        <div><label>Shipping $</label><input name="shipping" type="number" min="0" step="0.01" value="${it.shipping != null ? it.shipping : ''}" placeholder="0 if free"></div>
        <div><label>Stock</label><select name="availability">${['', 'In stock', 'Limited', 'Out of stock'].map((s) => `<option value="${s}" ${(it.availability || '') === s ? 'selected' : ''}>${s || 'Unknown'}</option>`).join('')}</select></div>
        <div><label>Qty available</label><input name="qty" type="number" min="0" step="1" value="${it.qty != null ? it.qty : ''}"></div>
        <div><label>UPC / EAN / GTIN</label><input name="code" value="${esc(Core.retailCode(it) || '')}" inputmode="numeric"></div>
        <div><label>Brand</label><input name="brand" value="${v('brand')}"></div>
        <div><label>Model</label><input name="model" value="${v('model')}"></div>
        <div><label>Size</label><input name="size" value="${v('size')}"></div>
        <div><label>Color</label><input name="color" value="${v('color')}"></div>
        <div><label>Variant</label><input name="variant" value="${v('variant')}"></div>
        <div><label>Pack count (items in this listing)</label><input name="packCount" type="number" min="1" step="1" value="${it.packCount || ''}"></div>
      </div>
      <div class="row"><button type="submit" class="primary">Save details</button><span class="muted small">What you type is labelled Manual. A new price is added to the price checks with today’s date.</span></div>
    </form>`;
  }

  function amazonPriceLine(p) {
    const a = p ? Core.amazonPrice(p) : null;
    if (!a) return null;
    const src = a.source === 'keepa' ? 'keepa' : 'manual';
    return { value: a.value, src, at: a.checkedAt || (src === 'keepa' ? p.keepaLastUpdate : null), label: a.label, note: a.note };
  }

  // A UPC DealShelf saved because YOU confirmed the match is not evidence that the match is right:
  // leave it out of the confidence check (it still helps future scans find the product).
  const fromConfirm = (asin) => { const i = Store.items[asin]; return Boolean(i && i.fieldSrc && i.fieldSrc.upcs === 'confirmed'); };
  // Undoing a confirmation also removes the UPC that only the confirmation had saved.
  function dropConfirmUpc(asin) {
    const i = asin && Store.items[asin];
    if (!i || !i.fieldSrc || i.fieldSrc.upcs !== 'confirmed') return;
    i.upcs = []; delete i.fieldSrc.upcs; i.updatedAt = nowIso();
    Store.save('amazon-items');
  }
  const evidence = (p, asin) => (p ? (fromConfirm(asin) ? Object.assign({}, p, { upcList: [], eanList: [] }) : p) : { asin });

  function candidateCard(it, c, opts = {}) {
    const p = A.productFor(c.asin);
    const conf = Core.matchConfidence(it, evidence(p, c.asin));
    const ap = amazonPriceLine(p);
    const link = `https://www.amazon.com/dp/${c.asin}`;
    const srcTxt = { 'amazon-page': 'the Amazon page you sent', you: 'the ASIN or link you entered', keepa: 'Keepa UPC lookup', 'saved-upc': 'a saved Amazon product with this UPC', upcitemdb: 'UPCitemdb (the ASIN it lists for this UPC)', 'supplier-list': 'your supplier list (row with this UPC)' }[c.src] || c.src;
    const vd = verdictOf(it, c, conf);
    const f = (k, label, why) => [label, p && p[k] != null && p[k] !== '' ? esc(p[k]) + (p.fieldSrc && p.fieldSrc[k] ? ' ' + badge(p.fieldSrc[k] === 'title' ? 'est' : p.fieldSrc[k]) : '') : unavail(why || 'Not on the details DealShelf has — send the Amazon page with the extension, or type it in Edit Amazon details')];
    const lastPage = Store.items[c.asin] && Store.items[c.asin].amazonPage;
    return `<div class="cand ${opts.sel ? 'sel' : ''} ${c.rejectedAt ? 'rejected' : ''}" data-asin="${esc(c.asin)}">
      <div class="vprod">${p && p.image ? `<img src="${esc(p.image)}" alt="" referrerpolicy="no-referrer">` : '<div class="noimg">No picture</div>'}
        <div><div class="title"><a href="${link}" target="_blank" rel="noopener noreferrer">${p && p.title ? esc(p.title) : 'Amazon title unavailable'}</a></div>
        <div class="small muted">ASIN <b>${esc(c.asin)}</b> · found by ${esc(srcTxt)} ${esc(fmtTime(c.addedAt))}</div>
        <div class="verdict-line"><span class="vpill v-${vd.verdict}">${esc(vd.label)}</span> <span class="small">${vd.why.map(esc).join(' · ')}</span></div>
        <div class="conf conf-${conf.level.toLowerCase()}">Match confidence: <b>${esc(conf.level)}</b> <span class="muted">(${esc(conf.basis)})</span>
          ${conf.agree.length ? `<span class="agree">✓ ${conf.agree.map(esc).join(' · ')}</span>` : ''}
          ${conf.conflicts.length ? `<span class="conflict">✗ ${conf.conflicts.map(esc).join(' · ')}</span>` : ''}
          ${conf.unknown.length ? `<span class="muted small">Not known: ${conf.unknown.map(esc).join(', ')}</span>` : ''}</div></div></div>
      ${dl([
        f('brand', 'Brand'), f('model', 'Model'), f('size', 'Size'), f('color', 'Color'), f('variant', 'Variant'), f('packCount', 'Pack count'),
        ['UPC', p && p.upcList && p.upcList.length ? esc(p.upcList.slice(0, 3).join(', ')) + (fromConfirm(c.asin) ? ' <span class="sub muted">saved from the retailer when you confirmed — not shown by Amazon</span>' : p.fieldSrc && p.fieldSrc.upcs ? ' ' + badge(p.fieldSrc.upcs) : '') : unavail('No UPC on the Amazon details DealShelf has')],
        ['Category', p && p.rootCategory ? esc(p.rootCategory) : unavail()],
        ['Amazon price', ap ? `<b>${money(ap.value)}</b> ${badge(ap.src)} <span class="sub">${esc(ap.at ? fmtTime(ap.at) : 'time unknown')}${ap.note ? ' · ' + esc(ap.note) : ''}</span>`
          : `<span class="unavail">Amazon price unavailable</span> <span class="muted small">No connected source has it — open the listing and enter the price you see:</span>`],
        ['Amazon page read', lastPage ? `${esc(fmtTime(lastPage.at))}${lastPage.availability ? ' · ' + esc(lastPage.availability) : ''}` : '<span class="muted">Not sent yet</span>'],
      ])}
      ${!p || !p.title || !p.brand || !p.size ? '<p class="small muted">“Unavailable” = not in the Amazon details DealShelf has (no Keepa, and the Amazon page hasn’t been sent). Open the listing and right-click it → <b>Send Amazon product to DealShelf</b>, or compare by eye before you confirm.</p>' : ''}
      <div class="row wrap">
        <a class="btn" href="${link}" target="_blank" rel="noopener noreferrer">Open Amazon listing ↗</a>
        <span class="row tight"><input data-in="amz" type="number" min="0" step="0.01" placeholder="Amazon price $"><button type="button" data-fix="amzprice" data-id="${it.id}" data-asin="${esc(c.asin)}">Save price (Manual)</button></span>
        ${opts.actions || ''}
      </div>
    </div>`;
  }

  function confirmBox(it, c) {
    const p = A.productFor(c.asin);
    const conf = Core.matchConfidence(it, evidence(p, c.asin));
    const ap = (p && p.packCount) || '';
    const rp = it.packCount || '';
    return `<div class="confirm-box" data-id="${it.id}" data-asin="${esc(c.asin)}">
      <h4>Confirm this match</h4>
      <p class="small">Open both listings and compare the brand, product, size, color/variant and how many items each contains. Only confirm when they’re the same product.</p>
      <div class="row wrap">
        <label class="small">Items in the Amazon listing <input data-in="apack" type="number" min="1" step="1" value="${esc(ap)}" style="width:70px"></label>
        <label class="small">Items in the ${esc(it.origin === 'scan' ? 'scanned item' : sn(it) + ' listing')} <input data-in="rpack" type="number" min="1" step="1" value="${esc(rp)}" style="width:70px"></label>
      </div>
      <label class="check warn" hidden><input type="checkbox" data-in="packack"> <span></span></label>
      ${conf.conflicts.length ? `<label class="check warn"><input type="checkbox" data-in="ack"> These differ: ${conf.conflicts.map(esc).join('; ')}. I checked and it is still the same product (pack sizes are converted).</label>` : ''}
      <div class="row"><button type="button" class="primary" data-v="confirm">Confirm this match</button>
        <button type="button" data-v="reject" data-asin="${esc(c.asin)}">Mark not a match</button></div>
    </div>`;
  }

  function dealSummary(it) {
    const d = retailDeal(it);
    if (!d) return '';
    const fixes = issuesOf(it).filter((i) => ['amzprice', 'amzstale', 'fee', 'cost', 'stale', 'stock', 'pack'].includes(i.code));
    if (!d.ok) {
      return `<div class="need-box"><b>Not calculated yet</b> — profit waits for: ${d.missing.map((m) => `<b>${esc(m)}</b>`).join(', ')}.
        <div class="fixes">${fixes.map((i) => fixRow(it, i)).join('')}</div></div>`;
    }
    const s = A.settings();
    const meets = d.profit >= s.targetProfit && d.roi * 100 >= s.targetRoi;
    return `<div class="target ${meets ? 'ok' : 'bad'}"><div>
        <div class="lbl">Estimated profit per Amazon unit</div><div class="val ${signCls(d.profit)}">${money(d.profit)}</div>
        <div class="sub">ROI ${pctFmt(d.roi)} · delivered cost ${money(d.buyCost)} per Amazon unit · Amazon ${money(d.sell.value)} ${badge(d.sell.src)}</div></div>
        <div class="verdict">${meets ? '<b class="pos">✓ Meets target</b>' : '<b class="neg">✗ Misses target</b>'}</div></div>
      ${costTable(d)}
      ${fixes.length ? `<div class="fixes">${fixes.map((i) => fixRow(it, i)).join('')}</div>` : ''}`;
  }
  // Every number behind the profit, each with where it came from (recorded by you, a source, a Settings default or an estimate).
  function costTable(d) {
    const r = d.r; const n = r && r.now;
    if (!n) return '';
    const s = A.settings();
    const tag = (src) => badge(src === 'default' ? 'default' : src === 'est' ? 'est' : src || 'manual');
    const mb = r.maxBuyAt ? r.maxBuyAt(n.price) : null;
    const o = d.x && d.x.o;
    const rows = [
      ['Amazon selling price', money(n.price) + ' ' + tag(r.sell.src)],
      [`Referral fee (${r.refPct.value}%)`, '−' + money(n.referral) + ' ' + tag(r.refPct.src)],
      [r.mode === 'FBM' ? 'Shipping to the customer' : 'FBA fulfillment fee', '−' + money(n.fulfillment) + ' ' + tag(r.mode === 'FBM' ? r.fbmShip.src : r.fee.src)],
      ['Buy cost (delivered, per Amazon unit)', '−' + money(r.buyCost.value) + ' ' + tag(r.buyCost.src) + (o && o.price > 0 ? `<div class="sub muted">store price ${money(o.price)} + sales tax ${o.taxPct || 0}% (Settings) + shipping ${o.shippingEntered ? money(o.shipping || 0) + ' (recorded)' : '$0 (not recorded)'}${(o.buyQty || 1) > 1 ? ' ÷ ' + o.buyQty + ' items' : ''}</div>` : '')],
      ['Shipping to Amazon', '−' + money(r.inbound.value) + ' ' + tag(r.inbound.src) + (r.inbound.note ? `<div class="sub muted">${esc(r.inbound.note)}</div>` : '')],
      ['Prep', '−' + money(r.prep.value) + ' ' + tag(r.prep.src)],
      ['Other costs', '−' + money(r.other.value) + ' ' + tag(r.other.src)],
      ['<b>Total investment per unit</b>', '<b>' + money(n.costs) + '</b>'],
      ['<b>Net profit per unit</b>', `<b class="${signCls(n.profit)}">${money(n.profit)}</b>`],
      ['ROI · margin', `${pctFmt(n.roi)} · ${pctFmt(n.margin)}`],
      ['Break-even selling price', r.breakEven != null ? money(r.breakEven) : 'Unavailable'],
      [`Most you can pay for ${s.targetRoi}% ROI and ${money(s.targetProfit)} profit`, mb ? money(mb.value) + ' per Amazon unit' : 'Unavailable'],
    ];
    const defaults = [r.refPct, r.inbound, r.prep, r.other].some((x) => x.src === 'default');
    return `<details class="cost-table"><summary class="small">How this is calculated</summary><table class="small">${rows.map(([k, v]) => `<tr><td>${k}</td><td class="num">${v}</td></tr>`).join('')}</table>
      ${defaults ? '<p class="hint">Lines marked <b>Default</b> use your Settings, not a value recorded for this product. A cost you recorded as $0 is shown as Manual $0.</p>' : ''}</details>`;
  }

  function renderPanel() {
    const sec = $('#verifySection');
    if (!sec) return;
    const it = activeItem();
    if (!it) { sec.hidden = true; sec.innerHTML = ''; return; }
    sec.hidden = false;
    const st = Core.retailStatus(it);
    const live = (it.candidates || []).filter((c) => !c.rejectedAt);
    const rejected = (it.candidates || []).filter((c) => c.rejectedAt);
    if (st === 'confirmed') V.sel = it.match.asin;
    else if (!V.sel || !live.some((c) => c.asin === V.sel)) V.sel = live.length === 1 ? live[0].asin : null;
    const code = Core.retailCode(it);
    // A scanned item with a name: the exact title is the best search. Without one, the UPC is all there is.
    const searches = Core.amazonSearches(it, { titleFirst: it.origin === 'scan' && Boolean(it.title) });
    const firstOk = searches.findIndex((x) => x.url);
    if (it.origin === 'scan' && it.title) searches.sort((a, b) => (a.key === 'title' ? -1 : b.key === 'title' ? 1 : 0));
    let right = '';
    if (st === 'confirmed') {
      const c = (it.candidates || []).find((x) => x.asin === it.match.asin) || { asin: it.match.asin, src: 'you', addedAt: it.match.at };
      const gd = it.origin === 'scan' ? guideFor(it) : null;
      const onList = Store.buyList.some((e) => e.asin === it.match.asin && e.supplier && e.supplier.retailId === it.id);
      const buyNext = gd ? gd.next === 'buy' : (retailDeal(it) || {}).ok && !onList;
      right = `${scanSummary(it)}<div class="confirmed-line">${badge('confirmed')} ${it.match.by === 'upc'
        ? `Matched automatically ${esc(fmtTime(it.match.at))}: this is the only Amazon listing whose own data carries UPC ${esc(Core.retailCode(it))}, and nothing conflicts.${it.match.packsAssumed ? ' <b>Pack counts not checked yet</b> — compare them before buying.' : ''}`
        : `You confirmed ${esc(fmtTime(it.match.at))}: Amazon ${esc(it.match.amazonPack)}-item listing = ${esc(it.match.amazonPack / it.match.retailPack)} × the ${esc(sn(it))} ${esc(it.match.retailPack)}-item listing.`}</div>
        ${candidateCard(it, c, { sel: true })}
        ${dealSummary(it)}
        ${A.eligibilityControl(it.match.asin)}
        <div class="row wrap">
          <button type="button" class="${buyNext ? '' : 'primary'}" data-v="dealcheck">Calculate in Deal Check</button>
          <button type="button" data-v="wtb">Compare offers (Where to Buy)</button>
          <button type="button" class="${buyNext ? 'primary' : ''}" data-v="buy" ${(retailDeal(it) || {}).ok ? '' : 'disabled title="Needs every number first (see above)"'}>${onList ? 'Update on Buy List' : 'Add to Buy List'}</button>
          ${it.match.packsAssumed ? '<button type="button" data-v="checkpacks">Check pack counts</button>' : ''}
          <button type="button" class="ghost" data-v="unconfirm">${it.match.by === 'upc' ? 'Not this listing' : 'Undo confirmation'}</button>
        </div>`;
    } else {
      const keepaBtn = A.canKeepa() && code ? `<button type="button" data-v="keepa" ${V.keepaBusy ? 'disabled' : ''}>${V.keepaBusy ? 'Asking Keepa…' : 'Look up this UPC with Keepa (uses tokens)'}</button>` : '';
      const allDiff = live.length > 0 && live.every((c) => verdictOf(it, c).verdict === 'different');
      const askAsin = it.origin !== 'scan' || !live.length || allDiff;
      right = `${scanSummary(it)}<h4>Amazon</h4>
        ${it.origin === 'scan' && !it.title ? `<p class="hint"><b>Searching by UPC</b> because no product name was found. ${esc(noNameReason(it))} Amazon search often shows nothing for a UPC; then type the name with Edit details and search by title.</p>` : ''}
        <ol class="search-order">${searches.map((x, i) => `<li>${x.url ? `<a class="btn${i === firstOk ? ' primary' : ''}" href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">${esc(x.label)} ↗</a> <span class="muted small">${esc(x.q)}</span>` : `<button type="button" disabled>${esc(x.label)}</button> <span class="muted small">${esc(x.why)}</span>`}${i === 0 && keepaBtn ? ' ' + keepaBtn : ''}</li>`).join('')}</ol>
        <p class="hint">A search only opens Amazon’s results; it doesn’t prove the item exists on Amazon. Open the result that looks right, then right-click its page → <b>Send Amazon product to DealShelf</b>, or paste its link here:</p>
        ${V.keepaMsg ? `<p class="hint">${V.keepaMsg}</p>` : ''}
        ${askAsin ? `${it.origin === 'scan' ? `<div class="ask-asin"><b>Enter the ASIN.</b> ${esc(asinReason(it, live, allDiff))}</div>` : ''}<form class="row tight" data-v="addform"><input data-in="asin" placeholder="ASIN or Amazon product link" spellcheck="false"><button type="submit">Choose Amazon result</button></form>`
          : `<details class="small"><summary>None of these is right? Enter the ASIN yourself</summary><form class="row tight" data-v="addform"><input data-in="asin" placeholder="ASIN or Amazon product link" spellcheck="false"><button type="submit">Choose Amazon result</button></form></details>`}
        ${live.length ? `<p class="small"><b>${live.length} possible Amazon match${live.length === 1 ? '' : 'es'}</b>${live.length > 1 ? ' — choose the one that is the same product' : ''}:</p>` : `<div class="no-match"><b>No confirmed Amazon match.</b> ${st === 'notfound' ? `You marked this <b>Not found on Amazon</b> ${esc(fmtTime(it.match.at))}. <button type="button" class="link" data-v="unnotfound">Search again</button>` : 'Search Amazon above. If nothing on Amazon is the same product:'} ${st !== 'notfound' ? '<button type="button" data-v="notfound">Not found on Amazon</button>' : ''}</div>`}
        ${live.map((c) => candidateCard(it, c, { sel: c.asin === V.sel, actions: c.asin === V.sel ? '' : `<button type="button" data-v="choose" data-asin="${esc(c.asin)}">Choose this result</button> <button type="button" data-v="reject" data-asin="${esc(c.asin)}">Mark not a match</button>` }) + (c.asin === V.sel ? confirmBox(it, c) : '')).join('')}
        ${rejected.length ? `<details><summary class="small">Not a match (${rejected.length})</summary>${rejected.map((c) => `<div class="small">${esc(c.asin)} — ${esc((A.productFor(c.asin) || {}).title || 'title unavailable')} · marked ${esc(fmtTime(c.rejectedAt))} <button type="button" class="link" data-v="unreject" data-asin="${esc(c.asin)}">Undo</button></div>`).join('')}</details>` : ''}`;
    }
    const ho = V.handoff && V.handoff.retailId === it.id ? V.handoff : null;
    const hoBox = ho ? `<div class="handoff"><b>Received from Amazon:</b> ${esc(ho.asin)}${ho.title ? ' — ' + esc(ho.title) : ''} <span class="muted small">${esc(fmtTime(ho.at))}</span>
        <div class="small">${esc(ho.priceNote || '')} ${ho.note || ''}${ho.readError ? ' ' + esc(ho.readError) : ''}</div></div>` : '';
    sec.innerHTML = hoBox + `<div class="card-head"><h2>${it.origin === 'scan' ? 'Scan result' : 'Amazon Verification'}</h2><span>${badge(st)} <span class="muted small">${esc(statusText(it, st))}</span></span><span class="grow"></span><button type="button" class="ghost" data-v="close">Close</button></div>
      ${progressGuide(it)}
      <div class="compare verify-grid"><section class="side">${retailCard(it)}</section><section class="side">${right}</section></div>`;
  }
  function statusText(it, st) {
    if (st === 'confirmed') return it.match.by === 'upc' ? `Matched by UPC: Amazon ${it.match.asin}` : `Confirmed by you: Amazon ${it.match.asin}`;
    if (st === 'notfound') return 'No Amazon listing found';
    if (st === 'notmatch') return 'Every Amazon result was marked not a match';
    const n = (it.candidates || []).filter((c) => !c.rejectedAt).length;
    return n ? `${n} possible match${n === 1 ? '' : 'es'} — stays Needs review until you confirm` : 'No Amazon match yet';
  }

  // ---------- actions ----------
  function confirmMatch(it, asin, box) {
    const ap = Math.round(num(box.querySelector('[data-in="apack"]').value));
    const rp = Math.round(num(box.querySelector('[data-in="rpack"]').value));
    if (!(ap >= 1) || !(rp >= 1)) { A.showBanner('Enter how many items are in the Amazon listing and in the retailer listing (1 for a single item).', 'error'); return false; }
    const ack = box.querySelector('[data-in="ack"]');
    if (ack && !ack.checked) { A.showBanner('These listings have differences. Tick the box if you checked and they are the same product, or click Mark not a match.', 'error'); return false; }
    // Different pack counts change the cost of one Amazon unit: ask for an explicit tick.
    const packAck = box.querySelector('[data-in="packack"]');
    if (ap !== rp && !(packAck && packAck.checked)) {
      if (packAck) packAck.closest('label').hidden = false;
      const lbl = packAck && packAck.closest('label').querySelector('span');
      if (lbl) lbl.textContent = `The pack counts differ (Amazon ${ap}, ${it.store || 'retailer'} ${rp}). I checked: one Amazon unit needs ${round2(ap / rp)} × the ${it.store || 'retailer'} listing, and the Amazon listing contains nothing else (no bundled extras).`;
      A.showBanner('The pack counts differ. Tick the box under the counts to confirm how many retailer items make one Amazon unit, or click Mark not a match.', 'error');
      return false;
    }
    if (ap % rp !== 0) A.showBanner(`Note: an Amazon ${ap}-item listing can’t be made from whole ${rp}-item listings — the cost uses ${round2(ap / rp)} listings per Amazon unit.`);
    const at = nowIso();
    it.match = { status: 'confirmed', asin, at, amazonPack: ap, retailPack: rp, by: 'you' };
    if (!it.packCount || it.fieldSrc.packCount !== 'you') { it.packCount = rp; it.fieldSrc.packCount = 'you'; }
    addCandidate(it, asin, 'you').rejectedAt = null;
    const item = A.ensureItem(asin);
    item.fieldSrc = item.fieldSrc || {};
    item.packCount = ap; item.fieldSrc.packCount = 'manual';
    // Same pack size: the retailer's UPC also identifies this Amazon listing (helps future scans).
    const code = Core.retailCode(it);
    if (code && ap === rp && !(item.upcs || []).length) { item.upcs = [code]; item.fieldSrc.upcs = 'confirmed'; }
    item.updatedAt = at;
    Store.save('amazon-items');
    it.updatedAt = at;
    syncOffer(it);
    saveRetail();
    return true;
  }
  function addAsinTo(it, raw) {
    const s = String(raw || '').trim();
    const parsed = s ? A.parseLookup(s) : { error: 'Paste an ASIN or Amazon link.' };
    if (parsed.error || !parsed.asin) { A.showBanner(esc(parsed.error || 'That isn’t an ASIN or an Amazon product link (short amzn.to links: open them first and copy the full address).'), 'error'); return false; }
    const c = addCandidate(it, parsed.asin, 'you');
    c.rejectedAt = null;
    if (it.match && it.match.status === 'notfound') it.match = {};
    it.updatedAt = nowIso();
    saveRetail();
    V.sel = parsed.asin;
    A.showBanner(`Added ${esc(parsed.asin)} as a possible match. It is <b>not confirmed</b>: open both listings, compare them, then click Confirm this match. To fill in its details, open it on Amazon and right-click → Send Amazon product to DealShelf.`);
    return true;
  }
  async function keepaLookup(it) {
    const code = Core.retailCode(it);
    if (!code || V.keepaBusy) return;
    V.keepaBusy = true; V.keepaMsg = null; renderPanel();
    try {
      const res = await A.fetchProducts({ codes: code });
      const found = (res.products || []).filter((p) => p.found && p.asin);
      for (const p of found) { A.productCache.set(p.asin, p); Store.upsertFromKeepa(p); addCandidate(it, p.asin, 'keepa'); }
      V.keepaMsg = found.length ? `Keepa found ${found.length} Amazon listing${found.length === 1 ? '' : 's'} with UPC ${esc(code)} — check each one before confirming.` : `Keepa found no Amazon listing with UPC ${esc(code)}. Try the title search, or mark it Not found on Amazon.`;
      it.updatedAt = nowIso();
      saveRetail();
    } catch (e) {
      V.keepaMsg = `<span class="neg">Keepa lookup failed: ${esc(e.message)}</span>`;
    }
    V.keepaBusy = false;
    renderAll();
  }
  function saveEdit(it, form) {
    const g = (n) => form.elements[n].value.trim();
    const set = (f, v) => { const cur = it[f] == null ? '' : String(it[f]); if (String(v == null ? '' : v) !== cur) { it[f] = v === '' ? null : v; it.fieldSrc[f] = 'you'; } };
    for (const f of ['title', 'brand', 'model', 'size', 'color', 'variant']) set(f, g(f).slice(0, f === 'title' ? 300 : 80));
    const url = g('url');
    if (url && url !== it.url) {
      const L = Core.retailerLink(url);
      if (L.error && !safeUrl(url)) { A.showBanner('The product link must start with https://', 'error'); return false; }
      it.url = L.url || url; if (L.itemId) it.itemId = L.itemId; if (L.store) it.store = L.store;
    }
    const code = g('code').replace(/\D/g, '');
    if (code !== (Core.retailCode(it) || '')) {
      if (code && ![8, 12, 13, 14].includes(code.length)) { A.showBanner('A UPC has 12 digits (EAN 13, GTIN 8 or 14).', 'error'); return false; }
      it.upc = code.length === 12 ? code : null; it.ean = code.length === 13 ? code : null; it.gtin = [8, 14].includes(code.length) ? code : null;
      it.fieldSrc.upc = 'you';
      addSavedUpcCandidate(it);
    }
    const pk = g('packCount');
    if (pk !== String(it.packCount || '')) { it.packCount = pk ? Math.max(1, Math.round(num(pk))) : null; it.fieldSrc.packCount = 'you'; }
    const price = g('price');
    if (price !== '' && num(price) >= 0 && num(price) !== it.price) addRetailPrice(it, round2(num(price)), nowIso(), 'manual');
    const ship = g('shipping');
    it.shipping = ship === '' ? null : Math.max(0, round2(num(ship) || 0));
    const av = g('availability');
    if (av !== (it.availability || '')) { it.availability = av || null; it.fieldSrc.availability = 'you'; }
    const q = g('qty');
    it.qty = q === '' ? null : Math.max(0, Math.round(num(q)));
    it.updatedAt = nowIso();
    syncOffer(it);
    saveRetail();
    return true;
  }

  // ---------- fixes, used in the panel and in the Review Queue rows ----------
  function fixRow(it, i) {
    const d = retailDeal(it);
    const asin = it.match && it.match.status === 'confirmed' ? it.match.asin : null;
    let ctl = '';
    switch (i.code) {
      case 'upc': ctl = `<input data-in="upc" placeholder="UPC" inputmode="numeric" maxlength="14"><button type="button" data-fix="upc" data-id="${it.id}">Save UPC</button>`; break;
      case 'nomatch': ctl = `<input data-in="asin" placeholder="ASIN or Amazon link"><button type="button" data-fix="asin" data-id="${it.id}">Choose Amazon result</button> <button type="button" data-fix="open" data-id="${it.id}">Verify on Amazon</button>`; break;
      case 'multi': case 'name': case 'confirm': case 'size': ctl = matchCtl(it); break;
      case 'pack': ctl = asin ? `<button type="button" data-fix="open" data-id="${it.id}">Check pack counts</button>` : matchCtl(it); break;
      case 'notfound': case 'notmatch': ctl = `<button type="button" data-fix="open" data-id="${it.id}">Open and search again</button>`; break;
      case 'amzprice': case 'amzstale': ctl = `<a class="btn" href="https://www.amazon.com/dp/${esc(asin)}" target="_blank" rel="noopener noreferrer">Open Amazon listing ↗</a><input data-in="amz" type="number" min="0" step="0.01" placeholder="Amazon price $"><button type="button" data-fix="amzprice" data-id="${it.id}" data-asin="${esc(asin)}">Save</button>`; break;
      case 'fee': ctl = `<a class="btn" href="${RC_URL}" target="_blank" rel="noopener noreferrer">Revenue Calculator ↗</a><input data-in="fee" type="number" min="0" step="0.01" placeholder="FBA fee $"><button type="button" data-fix="fee" data-id="${it.id}" data-asin="${esc(asin)}">Save</button>`; break;
      case 'cost': case 'stale': ctl = `${it.url ? `<a class="btn" href="${esc(it.url)}" target="_blank" rel="noopener noreferrer">Open at ${esc(it.store || 'retailer')} ↗</a>` : ''}<input data-in="price" type="number" min="0" step="0.01" placeholder="Price today $"><button type="button" data-fix="price" data-id="${it.id}">Save</button>`; break;
      case 'stock': ctl = `<select data-in="stock"><option>Out of stock</option><option>Limited</option><option>In stock</option></select><button type="button" data-fix="stock" data-id="${it.id}">Save</button>`; break;
      default: ctl = '';
    }
    void d;
    return `<div class="fix" data-id="${it.id}"><span class="issue">${esc(i.text)}</span><span class="row tight wrap">${ctl}</span></div>`;
  }
  function matchCtl(it) {
    const live = (it.candidates || []).filter((c) => !c.rejectedAt);
    if (!live.length) return `<button type="button" data-fix="open" data-id="${it.id}">Verify on Amazon</button>`;
    const opt = (c) => { const p = A.productFor(c.asin); const conf = Core.matchConfidence(it, evidence(p, c.asin)); return `<option value="${esc(c.asin)}">${esc(c.asin)} — ${esc(((p && p.title) || 'title unavailable').slice(0, 50))} (${esc(conf.level)})</option>`; };
    const first = A.productFor(live[0].asin);
    const conflicts = live.some((c) => Core.matchConfidence(it, evidence(A.productFor(c.asin), c.asin)).conflicts.length);
    return `<select data-in="cand">${live.map(opt).join('')}</select>
      <label class="small">Amazon items <input data-in="apack" type="number" min="1" step="1" value="${esc((first && first.packCount) || '')}" style="width:56px"></label>
      <label class="small">${esc(it.store || 'Retailer')} items <input data-in="rpack" type="number" min="1" step="1" value="${esc(it.packCount || '')}" style="width:56px"></label>
      ${conflicts ? '<label class="check small"><input type="checkbox" data-in="ack"> I checked the differences</label>' : ''}
      <button type="button" class="primary" data-fix="confirm" data-id="${it.id}">Confirm this match</button>
      <button type="button" data-fix="reject" data-id="${it.id}">Not a match</button>
      <button type="button" data-fix="open" data-id="${it.id}">Compare side by side</button>`;
  }

  function applyFix(btn) {
    const it = byId(btn.dataset.id);
    if (!it) return;
    const box = btn.closest('.fix, .cand, .confirm-box, .vprod, dd, form') || btn.parentElement;
    const inp = (n) => { const el = (box && box.querySelector(`[data-in="${n}"]`)) || (btn.parentElement && btn.parentElement.querySelector(`[data-in="${n}"]`)); return el ? el.value.trim() : ''; };
    const k = btn.dataset.fix;
    let msg = '';
    if (k === 'open') { setActive(it.id); A.switchTab('single'); renderAll(); const s = $('#verifySection'); if (s) s.scrollIntoView({ block: 'start' }); return; }
    if (k === 'upc') {
      const code = inp('upc').replace(/\D/g, '');
      if (![8, 12, 13, 14].includes(code.length)) { A.showBanner('Enter the UPC (12 digits), EAN (13) or GTIN (8 or 14).', 'error'); return; }
      it.upc = code.length === 12 ? code : null; it.ean = code.length === 13 ? code : null; it.gtin = [8, 14].includes(code.length) ? code : null;
      it.fieldSrc.upc = 'you';
      addSavedUpcCandidate(it);
      msg = `Saved UPC ${code} for future searches.`;
    } else if (k === 'asin') {
      if (!addAsinTo(it, inp('asin'))) return;
    } else if (k === 'confirm') {
      const asin = inp('cand');
      const fake = { querySelector: (sel) => box.querySelector(sel) };
      if (!confirmMatch(it, asin, fake)) return;
      msg = `Confirmed: ${esc(asin)} is the same product.`;
    } else if (k === 'reject') {
      const asin = inp('cand');
      const c = (it.candidates || []).find((x) => x.asin === asin);
      if (c) c.rejectedAt = nowIso();
      msg = `${esc(asin)} marked not a match.`;
    } else if (k === 'amzprice') {
      const v = num(inp('amz'));
      if (!(v > 0)) { A.showBanner('Type the Amazon price you see on the listing.', 'error'); return; }
      A.recordAmazonPrice(btn.dataset.asin, round2(v), 'Entered by you');
      msg = `Recorded the Amazon price ${money(v)} for ${esc(btn.dataset.asin)} (Manual, ${esc(fmtTime(nowIso()))}).`;
    } else if (k === 'fee') {
      const v = num(inp('fee'));
      if (!(v >= 0) || inp('fee') === '') { A.showBanner('Type the FBA fee from Amazon’s Revenue Calculator.', 'error'); return; }
      const item = A.ensureItem(btn.dataset.asin);
      item.manualFbaFee = { value: round2(v), checkedAt: nowIso() };
      item.updatedAt = nowIso();
      Store.save('amazon-items');
      msg = `Saved the FBA fee ${money(v)} for ${esc(btn.dataset.asin)}.`;
    } else if (k === 'price') {
      const v = num(inp('price'));
      if (!(v > 0)) { A.showBanner('Type today’s price from the retailer page.', 'error'); return; }
      addRetailPrice(it, round2(v), nowIso(), 'manual');
      msg = `Saved ${esc(it.store)} price ${money(v)} (Manual, today).`;
    } else if (k === 'stock') {
      it.availability = inp('stock') || null; it.fieldSrc.availability = 'you';
      msg = `Stock set to ${esc(it.availability)}.`;
    }
    it.updatedAt = nowIso();
    syncOffer(it);
    saveRetail();
    afterChange(it, msg);
  }

  // After any fix: recalculate, re-rank and say where the product stands now.
  function afterChange(it, msg) {
    renderAll();
    const ranked = rankedDeals();
    const pos = ranked.findIndex((x) => x.it.id === it.id);
    const left = issuesOf(it);
    const where = pos >= 0 ? `Now ranked <b>#${pos + 1}</b> of ${ranked.length} confirmed deals.` : left.length ? `Still needed: ${left.slice(0, 3).map((i) => esc(i.text)).join('; ')}.` : '';
    A.showBanner(`${msg} ${where}`);
  }

  // ---------- barcode scans: scanned item -> product review ----------
  // Confirmed / Uncertain / Different for one Amazon listing.
  function verdictOf(it, c, conf) {
    conf = conf || Core.matchConfidence(it, evidence(A.productFor(c.asin), c.asin));
    const st = Core.retailStatus(it);
    const confirmed = st === 'confirmed' && it.match.asin === c.asin ? (it.match.by === 'upc' ? 'upc' : 'you') : null;
    return Core.matchVerdict(conf, { confirmed, rejected: Boolean(c.rejectedAt) });
  }
  // Why DealShelf needs you to type the ASIN for a scanned item.
  function asinReason(it, live, allDiff) {
    const sc = it.scan || {};
    if (allDiff) return 'Every Amazon listing found differs from the scanned item (see the red details), so none can be used.';
    const off = [];
    if (sc.keepa === 'off') off.push('Keepa isn’t connected');
    if (sc.keepa === 'phone') off.push('Keepa needs the computer version');
    if (sc.upcitemdb === 'off') off.push('the free UPCitemdb lookup is off (Settings)');
    if (sc.upcitemdb === 'phone' && sc.catalog !== 'found') off.push('the phone catalog had no product details');
    const found = [];
    if (sc.keepa === 'none') found.push('Keepa has no Amazon listing with this UPC');
    if (sc.upcitemdb === 'none') found.push('UPCitemdb doesn’t know this UPC');
    if (sc.upcitemdb === 'noasin') found.push('UPCitemdb knows the product but lists no Amazon ASIN');
    const parts = [];
    if (found.length) parts.push(found.join(', ') + '.');
    parts.push('None of your saved products or supplier lists has this UPC.');
    if (off.length) parts.push('Automatic lookup isn’t available: ' + off.join(', ') + '.');
    return parts.join(' ') + ' Search Amazon above, open the right listing and paste its link or ASIN here.';
  }
  // Scan → Identify → Find on Amazon → Verify → Costs → Profit → Buy List, with the next action highlighted.
  function guideFor(it) {
    const st = Core.retailStatus(it);
    const live = (it.candidates || []).filter((c) => !c.rejectedAt);
    const d = retailDeal(it);
    const asin = st === 'confirmed' ? it.match.asin : null;
    const s = A.settings();
    const m = it.match || {};
    // What is still missing, from both the profit row and the item's own issue list (the row can't list the
    // Amazon price or fee while the buy cost is missing).
    let missing = null;
    if (st === 'confirmed') {
      const codes = new Set(issuesOf(it).map((i) => i.code));
      missing = [...new Set([...(d && d.r ? d.r.missing : []).filter((x) => x !== 'confirmed Amazon match'),
        ...(codes.has('amzprice') ? ['Amazon price'] : []), ...(codes.has('fee') ? ['FBA fee'] : []), ...(codes.has('cost') ? ['buy cost'] : [])])];
    }
    return Core.scanProgress({
      code: Core.retailCode(it), identified: Boolean(it.title), identWhy: it.title ? '' : noNameReason(it),
      match: st === 'confirmed' ? 'confirmed' : st === 'notfound' ? 'notfound' : st === 'notmatch' ? 'notmatch' : live.length ? 'candidates' : 'none',
      candidates: live.length, packsOk: st === 'confirmed' && !m.packsAssumed && m.amazonPack > 0 && m.retailPack > 0,
      missing, profit: d && d.ok ? d.profit : null,
      meets: Boolean(d && d.ok && d.profit >= s.targetProfit && d.roi * 100 >= s.targetRoi),
      eligibility: asin ? A.eligibility(asin).code : 'unchecked',
      onBuyList: Boolean(asin && Store.buyList.some((e) => e.asin === asin && e.supplier && e.supplier.retailId === it.id)),
    });
  }
  function progressGuide(it) {
    if (it.origin !== 'scan') return '';
    const g = guideFor(it);
    const icon = { done: '✓', next: '→', todo: '', warn: '!', stop: '■' };
    const nx = g.steps.find((x) => x.state === 'next');
    const warn = g.steps.filter((x) => x.state === 'warn');
    const stop = g.steps.find((x) => x.state === 'stop');
    const box = stop ? `<div class="guide-next g-stop"><b>Stopped at ${esc(stop.label)}.</b> ${esc(stop.text)}</div>`
      : nx ? `<div class="guide-next"><b>Next: ${esc(nx.label)}.</b> ${esc(nx.text)}${warn.length ? `<div class="small muted">${warn.map((w) => esc(w.text)).join(' ')}</div>` : ''}</div>`
      : '<div class="guide-next g-done"><b>Every step is done.</b> Open the Buy List to tick its checklist before you order.</div>';
    return `<div class="guide-wrap"><ol class="guide" aria-label="Progress from scan to Buy List">${g.steps.map((x, i) => `<li class="g-${x.state}" title="${esc(x.text)}"${x.state === 'next' ? ' aria-current="step"' : ''}><span class="g-n">${icon[x.state] || i + 1}</span><span class="g-l">${esc(x.label)}</span></li>`).join('')}</ol>${box}</div>`;
  }
  function scanSummary(it) {
    if (it.origin !== 'scan' || !it.scan) return '';
    const sc = it.scan;
    const T = { found: (n) => `found ${n || ''}`.trim(), none: () => 'nothing found', off: () => 'not connected', offline: () => 'offline', phone: () => 'not on the phone app', error: () => 'failed', noasin: () => 'product found, no ASIN', skip: () => 'not needed' };
    const line = (name, k, n) => `<span class="ss ss-${k}">${esc(name)}: ${esc((T[k] || (() => k))(n))}</span>`;
    const live = (it.candidates || []).filter((c) => !c.rejectedAt);
    const counts = { confirmed: 0, uncertain: 0, different: 0 };
    for (const c of live) counts[verdictOf(it, c).verdict]++;
    return `<div class="lookup-summary"><div class="small"><b>${esc(sc.type || 'Barcode')} ${esc(Core.retailCode(it) || '')}</b> scanned ${esc(fmtTime(sc.at))} · checked:
      ${line('Your products', sc.saved > 0 ? 'found' : 'none', sc.saved)} ${line('Supplier lists', sc.lists > 0 ? 'found' : 'none', sc.lists)}
      ${line('Keepa', sc.keepa, sc.keepaN)} ${line('UPCitemdb', sc.upcitemdb)} ${sc.catalog ? line('Open product catalog', sc.catalog) : ''}</div>
      ${live.length ? `<div class="small">Amazon listings: <span class="vpill v-confirmed">${counts.confirmed} confirmed</span> <span class="vpill v-uncertain">${counts.uncertain} uncertain</span> <span class="vpill v-different">${counts.different} different</span></div>` : ''}
      ${sc.errors && sc.errors.length ? `<div class="small neg">${sc.errors.map(esc).join(' · ')}</div>` : ''}</div>`;
  }
  // Copy details from a source onto the scanned item, never over what you typed or what a page showed.
  function fillScanned(it, d, src) {
    for (const f of ['title', 'brand', 'model', 'size', 'color', 'packCount', 'image', 'category', 'description']) {
      const v = d[f];
      if (v == null || v === '') continue;
      const cur = it.fieldSrc[f];
      if (cur === 'you' || cur === 'page') continue;
      if (it[f] == null || it[f] === '' || cur === src) { it[f] = v; it.fieldSrc[f] = src; }
    }
  }
  function scanItemFor(b) {
    Store.retail = Store.retail || [];
    const keys = [b.code].concat(b.alts).map(Core.canonCode).filter(Boolean);
    let it = Store.retail.filter((x) => keys.includes(Core.canonCode(Core.retailCode(x))))
      .sort((a, c) => String(c.updatedAt || '').localeCompare(String(a.updatedAt || '')))[0];
    if (!it) {
      it = { id: newId('R'), createdAt: nowIso(), origin: 'scan', store: null, fieldSrc: {}, candidates: [], match: {}, history: [], shipping: null, readAt: nowIso() };
      Store.retail.push(it);
    }
    it.fieldSrc = it.fieldSrc || {};
    if (!Core.retailCode(it)) {
      const c = b.code;
      it.upc = c.length === 12 ? c : null; it.ean = c.length === 13 ? c : null; it.gtin = [8, 14].includes(c.length) ? c : null;
      it.fieldSrc[it.upc ? 'upc' : it.ean ? 'ean' : 'gtin'] = 'scan';
    }
    return it;
  }
  // Is the UPC on this Amazon product Amazon's own data (Keepa or the Amazon page), not something you saved?
  function upcFromAmazon(asin) {
    const i = Store.items[asin];
    if (!i) return false;
    const src = i.fieldSrc && i.fieldSrc.upcs;
    if (src === 'confirmed' || src === 'manual') return false;
    return Boolean(i.keepa) || src === 'amazon-page';
  }

  // A scanned or typed UPC/EAN: find the product details and the possible Amazon listings, match
  // automatically when the evidence is strong, then open the scan result.
  async function scanCode(raw, o = {}) {
    await A.storeReady;
    const b = Core.readBarcode(raw, o.format);
    if (!b.code || !b.valid) { A.showBanner('Barcode not accepted: ' + esc(b.error || 'that isn’t a barcode number.'), 'error'); return null; }
    // The same barcode again while it is being looked up, or within a few seconds (camera double-read,
    // scanner gun repeat): show the result already on screen instead of looking it up twice.
    const prev = V.lastScan;
    if (prev && prev.code === b.code && (prev.busy || (!o.again && Date.now() - prev.at < 4000))) {
      const it = await prev.run.catch(() => null);
      A.showBanner(`${esc(b.type)} ${esc(b.code)} was just scanned — the result is below.`);
      return it;
    }
    const cur = { code: b.code, at: Date.now(), busy: true };
    V.lastScan = cur;
    cur.run = runScan(b, o);
    try { return await cur.run; }
    finally { cur.busy = false; cur.at = Date.now(); }
  }
  async function runScan(b, o) {
    const it = scanItemFor(b);
    const keys = [b.code].concat(b.alts).map(Core.canonCode);
    const sc = { at: nowIso(), code: b.code, type: b.type, source: o.source || 'typed', saved: 0, lists: 0, keepa: 'off', keepaN: 0, upcitemdb: 'off', catalog: null, errors: [] };
    A.showBanner(`<span class="spinner" aria-hidden="true"></span> ${esc(b.type)} ${esc(b.code)} read. Looking for the product…`);
    // 1. Your saved Amazon products with this UPC.
    for (const item of Object.values(Store.items)) {
      if ((item.upcs || []).some((u) => keys.includes(Core.canonCode(u)))) {
        addCandidate(it, item.asin, 'saved-upc'); sc.saved++;
        fillScanned(it, { title: item.title, brand: item.brand, image: Core.safeImage(item.image) }, 'saved-upc');
      }
    }
    // 2. Your supplier lists: product details and the ASIN in the row, if any.
    for (const l of Store.lists || []) {
      for (const r of l.rows || []) {
        if (!r.upc || !keys.includes(Core.canonCode(r.upc))) continue;
        sc.lists++;
        fillScanned(it, { title: r.title, brand: r.brand, size: r.size, packCount: r.packSrc === 'csv' ? r.packCount : null }, 'csv');
        if (r.asin) addCandidate(it, r.asin, 'supplier-list');
      }
    }
    // Free public catalogs (computer and phone): name, picture, brand, size, category, description.
    // A catalog entry identifies the product only. It is never evidence that an Amazon listing is
    // the same item, and it has no price.
    if (window.ProductLookup) {
      const result = await window.ProductLookup.lookup(b.code, { fresh: Boolean(o.again) });
      sc.catalog = result.status;
      sc.catalogAt = result.checkedAt || nowIso();
      sc.catalogCached = Boolean(result.cached);
      sc.catalogSources = result.sources || [];
      if (result.item) {
        const ci = result.item;
        // A pack count only when the catalog states one ("6 x 330 ml"), never guessed.
        const m = ci.size && String(ci.size).match(/^\s*(\d{1,3})\s*[x×]\s*\d/i);
        fillScanned(it, { title: ci.title, brand: ci.brand, image: Core.safeImage(ci.image), size: ci.size, category: ci.category, description: ci.description, packCount: m ? parseInt(m[1], 10) : null }, 'open-catalog');
        sc.catalogSource = ci.source;
        sc.catalogUrl = ci.url;
      }
    } else sc.catalog = 'unavailable';
    // 3. Keepa (computer version with a key): every Amazon listing with this UPC.
    if (PHONE) sc.keepa = 'phone';
    else if (A.canKeepa()) {
      try {
        const res = await A.fetchProducts({ codes: b.code });
        const found = (res.products || []).filter((p) => p.found && p.asin);
        for (const p of found) { A.productCache.set(p.asin, p); Store.upsertFromKeepa(p); addCandidate(it, p.asin, 'keepa'); }
        sc.keepa = found.length ? 'found' : 'none'; sc.keepaN = found.length;
      } catch (e) { sc.keepa = 'error'; sc.errors.push('Keepa: ' + e.message); }
    }
    // 4. Free UPCitemdb lookup (computer version, when turned on): picture, title, brand, size, color, and an ASIN if it lists one.
    const conn = A.connections ? A.connections() : {};
    if (PHONE) sc.upcitemdb = 'phone';
    else if (conn.upcitemdb && conn.upcitemdb.enabled) {
      try {
        const res = await A.api('/api/upc/lookup?upc=' + encodeURIComponent(b.code));
        if (res.limits && A.setConnLimits) A.setConnLimits(res.limits);
        const u = res.items && res.items.length ? Core.upcItem(res.items[0]) : null;
        if (u) {
          fillScanned(it, { title: u.title, brand: u.brand, model: u.model, size: u.size, color: u.color, packCount: u.packCount, image: u.images[0] || null }, 'upcitemdb');
          if (u.asin) addCandidate(it, u.asin, 'upcitemdb');
          sc.upcitemdb = u.asin ? 'found' : 'noasin';
        } else sc.upcitemdb = 'none';
      } catch (e) { sc.upcitemdb = 'error'; sc.errors.push('UPCitemdb: ' + e.message); }
    }
    // Details for a candidate that came from UPCitemdb or a supplier list (Keepa, when connected).
    if (!PHONE && A.canKeepa()) {
      const need = (it.candidates || []).filter((c) => !c.rejectedAt && !A.productCache.get(c.asin) && !(Store.items[c.asin] && Store.items[c.asin].keepa)).map((c) => c.asin).slice(0, 20);
      if (need.length) {
        try { const res = await A.fetchProducts({ asins: need.join(',') }); for (const p of (res.products || []).filter((x) => x.found)) { A.productCache.set(p.asin, p); Store.upsertFromKeepa(p); } }
        catch (e) { sc.errors.push('Keepa details: ' + e.message); }
      }
    }
    // 5. Automatic match: only one listing carries this UPC in Amazon's own data, and nothing conflicts.
    if (Core.retailStatus(it) !== 'confirmed') {
      const live = (it.candidates || []).filter((c) => !c.rejectedAt);
      const am = Core.autoMatch(it, live.map((c) => ({ asin: c.asin, product: A.productFor(c.asin), upcFromAmazon: upcFromAmazon(c.asin) })));
      sc.auto = am.reason;
      // The one listing whose own Amazon data carries this UPC is the strongest lead, but it stays
      // Needs review until you have checked the listing and its pack size and clicked Confirm.
      if (am.asin) sc.lead = am.asin;
    }
    it.scan = sc;
    it.updatedAt = nowIso();
    syncOffer(it);
    saveRetail();
    setActive(it.id);
    if (sc.lead && Core.retailStatus(it) !== 'confirmed') V.sel = sc.lead;
    A.switchTab('single');
    renderAll();
    const sec = $('#verifySection');
    if (sec) sec.scrollIntoView({ block: 'start' });
    const live = (it.candidates || []).filter((c) => !c.rejectedAt);
    const st = Core.retailStatus(it);
    // Three different things: the barcode was read; the product was identified; an Amazon listing was verified.
    const ident = it.title ? `Product identified: <b>${esc(it.title.slice(0, 90))}</b>.` : 'Product not identified — see why below.';
    const amz = st === 'confirmed' ? `Amazon listing ${esc(it.match.asin)} was confirmed earlier.`
      : sc.lead ? `Amazon listing ${esc(sc.lead)} carries this UPC — <b>not verified yet</b>: check the listing and pack size, then confirm.`
        : live.length > 1 ? `${live.length} possible Amazon listings — none verified yet.`
          : live.length === 1 ? 'One possible Amazon listing — not verified yet.'
            : it.title ? 'Next: Search Amazon by exact title.' : 'Next: Search Amazon by UPC.';
    A.showBanner(`Barcode read: ${esc(b.type)} ${esc(b.code)}. ${ident} ${amz}`);
    return it;
  }

  // ---------- Review Queue (Product Finder) ----------
  function rankedDeals() {
    const out = [];
    for (const it of Store.retail || []) {
      if (Core.retailStatus(it) !== 'confirmed') continue;
      if (issuesOf(it).length) continue;
      const d = retailDeal(it);
      if (d && d.ok) out.push({ it, d });
    }
    const key = ($('#rqSort') && $('#rqSort').value) || 'profit';
    out.sort((a, b) => (key === 'roi' ? b.d.roi - a.d.roi : key === 'cost' ? a.d.buyCost - b.d.buyCost : b.d.profit - a.d.profit));
    return out;
  }
  function renderQueue() {
    const box = $('#rqItems');
    if (!box) return;
    const show = $('#rqShow').value;
    const q = $('#rqQ').value.trim().toLowerCase();
    const all = (Store.retail || []).map((it) => ({ it, st: Core.retailStatus(it), issues: issuesOf(it) }));
    const needs = all.filter((x) => x.issues.length && x.st !== 'notfound' && x.st !== 'notmatch');
    const list = all.filter((x) => {
      if (show === 'needs' && !(x.issues.length && x.st !== 'notfound' && x.st !== 'notmatch')) return false;
      if (['confirmed', 'review', 'notfound', 'notmatch'].includes(show) && x.st !== show) return false;
      if (q && ![x.it.title, x.it.brand, x.it.upc, x.it.store, x.it.match && x.it.match.asin].some((v) => v && String(v).toLowerCase().includes(q))) return false;
      return true;
    }).sort((a, b) => String(b.it.updatedAt).localeCompare(String(a.it.updatedAt)));
    const cnt = (st) => all.filter((x) => x.st === st).length;
    const scanN = A.scanReviewCount ? A.scanReviewCount() : null;
    $('#rqSummary').innerHTML = `<span class="stat flag"><b>${needs.length}</b><span>need attention</span></span>
      <span class="stat"><b>${cnt('confirmed')}</b><span>${ST.confirmed}</span></span><span class="stat"><b>${cnt('review')}</b><span>${ST.review}</span></span>
      <span class="stat"><b>${cnt('notfound')}</b><span>${ST.notfound}</span></span><span class="stat"><b>${cnt('notmatch')}</b><span>${ST.notmatch}</span></span>
      ${scanN != null ? `<span class="stat"><b>${scanN}</b><span>supplier-list rows to review <button type="button" class="link" id="rqScan">open</button></span></span>` : ''}`;
    const rq = $('#rqScan');
    if (rq) rq.addEventListener('click', () => { A.switchSub('scan'); const s = $('#scanShow'); if (s) { s.value = 'review'; s.dispatchEvent(new Event('change')); } });
    $('#rqCount').textContent = needs.length ? String(needs.length) : '';
    const ranked = rankedDeals();
    $('#rqRanked').innerHTML = ranked.length ? `<table class="data"><thead><tr><th>#</th><th>Product</th><th>Store</th><th class="num">Delivered cost / Amazon unit</th><th class="num">Amazon price</th><th class="num">Profit</th><th class="num">ROI</th><th>Checked</th><th></th></tr></thead><tbody>${ranked.map((x, i) => `<tr>
        <td>${i + 1}</td><td>${esc((x.it.title || '').slice(0, 70))}<span class="sub">Amazon ${esc(x.it.match.asin)} ${badge('confirmed')}</span></td><td>${esc(x.it.store)}</td>
        <td class="num">${money(x.d.buyCost)}</td><td class="num">${money(x.d.sell.value)} ${badge(x.d.sell.src)}</td>
        <td class="num ${signCls(x.d.profit)}">${money(x.d.profit)}</td><td class="num">${pctFmt(x.d.roi)}</td>
        <td class="small">${esc(fmtTime(x.it.checkedAt || x.it.readAt))}</td>
        <td><button type="button" data-rq="deal" data-id="${x.it.id}">Deal Check</button> <button type="button" data-rq="buy" data-id="${x.it.id}">Add to Buy List</button></td></tr>`).join('')}</tbody></table>`
      : '<p class="muted">No confirmed deals with every number yet. Fix the rows below and they move here, ranked.</p>';
    box.innerHTML = list.length ? list.map(({ it, st, issues }) => {
      const d = retailDeal(it);
      return `<div class="rq-row" data-id="${it.id}">
        <div class="vprod">${it.image ? `<img src="${esc(it.image)}" alt="" referrerpolicy="no-referrer">` : '<div class="noimg">No picture</div>'}
          <div><div class="title">${it.url ? `<a href="${esc(it.url)}" target="_blank" rel="noopener noreferrer">${esc(it.title || it.url)}</a>` : esc(it.title || 'Untitled')}</div>
          <div class="small">${esc(it.store || '')} · ${it.price != null ? money(it.price) + ' ' + badge(priceSrcOf(it) === 'page' ? 'page' : 'manual') : '<span class="unavail">Price unavailable</span>'} · checked ${esc(fmtTime(it.checkedAt || it.readAt))} · ${Core.retailCode(it) ? 'UPC ' + esc(Core.retailCode(it)) : '<span class="unavail">UPC unavailable</span>'}</div>
          <div class="small">${badge(st)} ${st === 'confirmed' ? `Amazon ${esc(it.match.asin)}` : ''} ${d && d.ok ? `· profit <b class="${signCls(d.profit)}">${money(d.profit)}</b> · ROI ${pctFmt(d.roi)}` : st === 'confirmed' ? '· <span class="muted">profit not calculated yet</span>' : ''}</div></div>
          <span class="grow"></span><div class="row tight"><button type="button" data-fix="open" data-id="${it.id}">Open in Verification</button><button type="button" class="ghost" data-rq="del" data-id="${it.id}">Delete</button></div></div>
        ${issues.length ? `<div class="fixes">${issues.map((i) => fixRow(it, i)).join('')}</div>` : '<div class="small pos">Nothing to fix.</div>'}
      </div>`;
    }).join('') : `<p class="muted">${(Store.retail || []).length ? 'Nothing here with this filter.' : 'No retailer products yet. On a Walmart or Target product page, right-click → <b>Send product to DealShelf</b>, or add one by hand above.'}</p>`;
  }

  function addToBuy(it) {
    const d = retailDeal(it);
    if (!d || !d.ok) { A.showBanner(`Only verified deals go on the Buy List. Still needed: ${esc((d ? d.missing : ['confirmed Amazon match']).join(', '))}.`, 'error'); return; }
    A.addToBuyList({
      asin: it.match.asin,
      supplier: { kind: 'manual', store: it.store, url: it.url, title: it.title, packCount: it.match.retailPack, offerId: it.offerId, retailId: it.id, matchConfirmed: true, matchIssues: [], stock: it.availability || null },
      supplierPrice: { value: it.price, shipping: it.shipping || 0, taxPct: A.settings().taxPct || 0, buyQty: 1, src: priceSrcOf(it) === 'page' ? 'page' : 'manual', checkedAt: it.checkedAt || it.readAt },
    });
  }

  function openDeal(it) {
    const d = retailDeal(it);
    if (!d) return;
    A.openDealCheck(it.match.asin, d.x.ov);
  }

  // Add a retailer product by hand (no extension): link, title and price.
  function addByHand(form) {
    const g = (n) => form.elements[n].value.trim();
    const L = Core.retailerLink(g('url'));
    if (L.error) { A.showBanner(esc(L.error), 'error'); return; }
    const price = g('price') === '' ? null : num(g('price'));
    const d = Core.cleanRetailRead({ store: L.store, url: L.url, title: g('title') || L.titleHint, upc: g('upc'), price, readAt: nowIso() });
    const { it } = upsertRetail(d);
    for (const f of ['title', 'upc']) if (it[f] != null) it.fieldSrc[f] = 'you';
    if (price != null) it.fieldSrc.price = 'you';
    if (it.history.length) it.history[it.history.length - 1].src = 'manual';
    saveRetail();
    form.reset();
    setActive(it.id);
    A.switchTab('single');
    renderAll();
    A.showBanner(`Added the ${esc(it.store)} product. Verify its Amazon match below.`);
  }

  // ---------- Product Finder rows for retailer products ----------
  function finderRows() {
    return (Store.retail || []).map((it) => {
      const st = Core.retailStatus(it);
      const d = retailDeal(it);
      const p = d ? d.p : null;
      const r = d && d.r ? d.r : A.resolve(null, A.freshOverrides());
      return {
        kind: 'retail', retailId: it.id, source: it.store || (it.origin === 'scan' ? 'Scanned item' : 'Retailer'), store: it.store || (it.origin === 'scan' ? 'Scanned item' : 'Retailer'), title: it.title, brand: it.brand, size: it.size,
        pack: p && p.packCount, asin: st === 'confirmed' ? it.match.asin : null, upc: Core.retailCode(it), category: (p && p.rootCategory) || '',
        buy: d ? d.buyCost : it.price != null ? Math.round((it.price + (it.shipping || 0)) * 100) / 100 : null, buySrc: priceSrcOf(it) === 'page' ? 'page' : 'manual', buyAt: it.checkedAt || it.readAt, buyVerb: d ? 'checked' : 'per listing (no Amazon match yet),', ratio: 1, p, r, ov: d ? d.x.ov : null,
        sell: d && d.sell ? d.sell.value : null, profit: d && d.ok ? d.profit : null, roi: d && d.ok ? d.roi : null,
        maxBuy: d && d.r && d.r.maxBuy ? d.r.maxBuy.value : null, feeMissing: Boolean(d && d.r && d.r.mode === 'FBA' && d.r.fee.missing), matchStatus: st, stock: it.availability,
      };
    });
  }

  function renderAll() { renderPanel(); renderQueue(); }

  // ---------- events ----------
  document.addEventListener('click', (e) => {
    const fb = e.target.closest('[data-fix]');
    if (fb) { e.preventDefault(); applyFix(fb); return; }
    const rq = e.target.closest('[data-rq]');
    if (rq) {
      const it = byId(rq.dataset.id);
      if (!it) return;
      if (rq.dataset.rq === 'deal') openDeal(it);
      else if (rq.dataset.rq === 'buy') addToBuy(it);
      else if (rq.dataset.rq === 'del' && confirm(`Delete “${(it.title || it.url || 'this product').slice(0, 60)}” from your retailer products? Its saved price checks go too.`)) {
        Store.retail = Store.retail.filter((x) => x.id !== it.id);
        const f = it.offerId && Store.offers.find((o) => o.id === it.offerId);
        if (f) f.matchConfirmedAt = null;
        saveRetail(); Store.save('offers');
        renderAll();
      }
      return;
    }
    const vb = e.target.closest('#verifySection [data-v]');
    if (!vb || vb.tagName === 'FORM') return;
    const it = activeItem();
    if (!it) return;
    const k = vb.dataset.v;
    if (k === 'close') { setActive(null); renderAll(); return; }
    if (k === 'rescan') { scanCode(Core.retailCode(it), { again: true, source: 'again' }); return; }
    if (k === 'edit') { V.edit = !V.edit; renderPanel(); return; }
    if (k === 'choose') { V.sel = vb.dataset.asin; renderPanel(); return; }
    if (k === 'keepa') { keepaLookup(it); return; }
    if (k === 'confirm') {
      const box = vb.closest('.confirm-box');
      if (confirmMatch(it, box.dataset.asin, box)) afterChange(it, `Confirmed: ${esc(box.dataset.asin)} is the same product as the ${esc(it.store)} listing.`);
      return;
    }
    if (k === 'reject' || k === 'unreject') {
      const c = (it.candidates || []).find((x) => x.asin === vb.dataset.asin);
      if (c) c.rejectedAt = k === 'reject' ? nowIso() : null;
      if (k === 'reject' && it.match && it.match.asin === vb.dataset.asin) { dropConfirmUpc(it.match.asin); it.match = {}; }
      it.updatedAt = nowIso(); syncOffer(it); saveRetail();
      afterChange(it, k === 'reject' ? `${esc(vb.dataset.asin)} marked not a match.` : `${esc(vb.dataset.asin)} is a possible match again.`);
      return;
    }
    if (k === 'notfound') { it.match = { status: 'notfound', at: nowIso() }; it.updatedAt = nowIso(); saveRetail(); afterChange(it, 'Marked Not found on Amazon.'); return; }
    if (k === 'unnotfound') { it.match = {}; saveRetail(); renderAll(); return; }
    if (k === 'unconfirm') { dropConfirmUpc(it.match.asin); it.match = {}; syncOffer(it); saveRetail(); afterChange(it, 'Confirmation undone — this product is Needs review again.'); return; }
    if (k === 'checkpacks') { const asin = it.match.asin; it.match = {}; syncOffer(it); saveRetail(); V.sel = asin; renderAll(); A.showBanner('Enter how many items are in the Amazon listing and in the scanned item, then confirm.'); return; }
    if (k === 'dealcheck') { openDeal(it); return; }
    if (k === 'wtb') { A.openDealCheck(it.match.asin).then(() => A.switchTab('wtb')); return; }
    if (k === 'buy') { addToBuy(it); return; }
  });
  document.addEventListener('submit', (e) => {
    const f = e.target;
    if (f.matches('#verifySection form[data-v="addform"]')) {
      e.preventDefault();
      const it = activeItem();
      if (it && addAsinTo(it, f.querySelector('[data-in="asin"]').value)) renderAll();
    } else if (f.matches('#verifySection form.vedit')) {
      e.preventDefault();
      const it = byId(f.dataset.id);
      if (it && saveEdit(it, f)) { V.edit = false; afterChange(it, 'Saved the details.'); }
    } else if (f.matches('#verifySection form[data-v="storeprice"]')) {
      e.preventDefault();
      const it = byId(f.dataset.id);
      if (!it) return;
      const store = f.querySelector('[data-in="store"]').value.trim().slice(0, 60);
      const pv = f.querySelector('[data-in="price"]').value.trim();
      const v = pv === '' ? null : num(pv);
      if (pv !== '' && !(v > 0)) { A.showBanner('Type the price on the shelf or price tag.', 'error'); return; }
      if (store) { it.store = store; it.fieldSrc.store = 'you'; }
      if (v != null) addRetailPrice(it, round2(v), nowIso(), 'manual');
      const stk = f.querySelector('[data-in="stock"]').value;
      if (stk) { it.availability = stk; it.fieldSrc.availability = 'you'; }
      it.updatedAt = nowIso(); syncOffer(it); saveRetail();
      afterChange(it, `Saved${store ? ' ' + esc(store) : ''}${v != null ? ' price ' + money(v) + ' (Manual, today)' : ''}.`);
    } else if (f.id === 'rqAddForm') {
      e.preventDefault();
      addByHand(f);
    }
  });
  for (const id of ['#rqShow', '#rqQ', '#rqSort']) { const el = $(id); if (el) el.addEventListener(id === '#rqQ' ? 'input' : 'change', renderQueue); }
  // Re-render when data changes, but not while you're typing in the panel or a Review Queue row.
  const typing = () => { const el = document.activeElement; return el && el.matches('input, select, textarea') && el.closest('#verifySection, #rqItems, #rqAddForm'); };
  document.addEventListener('apd:store', () => { if (A.Store.loaded && !typing()) renderAll(); });
  document.addEventListener('apd:settings', renderAll);
  document.addEventListener('apd:eligibility', renderAll);
  A.storeReady.then(renderAll);

  Object.assign(A, { saveAmazonRead, addAmazonCandidate: (id, asin, src) => { const it = byId(id); if (!it) return null; if (it.match && it.match.asin === asin) return it; const c = addCandidate(it, asin, src || 'you'); c.rejectedAt = null; it.updatedAt = nowIso(); saveRetail(); return it; }, scanCode, retailAddToBuy: (id) => { const it = byId(id); if (it) addToBuy(it); }, receiveRetail, receiveAmazon, retailFinderRows: finderRows, retailDeal, retailIssues: issuesOf, activeRetail: activeItem, setActiveRetail: (id) => { setActive(id); renderAll(); } });
  A.receiveOffer = receiveRetail; // older extension versions
})();
