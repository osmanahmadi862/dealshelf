// DealShelf: Find Where to Buy (in Deal Check), the match check, Product Finder, Scan Supplier List
// and the Amazon-details editor.
(function () {
  'use strict';
  // Was this offer made from a barcode scan (a store price you typed), not read by the Edge extension?
  const scannedOffer = (f) => Boolean(f.retailId && (window.APD.Store.retail || []).some((r) => r.id === f.retailId && r.origin === 'scan'));
  const A = window.APD;
  const { $, esc, money, pctFmt, signCls, nowIso, fmtTime, when, badge, num, Store } = A;
  const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
  const safeUrl = (u) => (u && /^https?:\/\//i.test(u) ? u : null);
  const srcBadge = (src) => (src === 'title' ? '<span class="src src-est" title="Read from the product name — check it">From name</span>' : src ? badge(src) : '');
  const fmtRatio = (r) => (Number.isInteger(r) ? String(r) : r.toFixed(2));
  const localInput = (d) => { const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000); return z.toISOString().slice(0, 16); };

  // ================= Amazon listing details dialog =================
  let dlgDone = null;
  let dlgPrefill = {};
  function editItem(seed, onSave) {
    seed = seed || {};
    const dlg = $('#itemDialog');
    const p = seed.asin ? A.productFor(seed.asin) : null;
    const it = seed.asin ? Store.items[seed.asin] : null;
    dlgPrefill = {
      asin: seed.asin || '',
      upc: [...new Set([...(p ? p.upcList : []), ...(seed.upc ? [seed.upc] : [])])].join(', '),
      title: (p && p.title) || seed.title || '',
      brand: (p && p.brand) || seed.brand || '',
      size: (p && p.size) || seed.size || '',
      variant: (p && p.variant) || seed.variant || '',
      pack: (p && p.packCount) || seed.packCount || '',
      cat: (p && p.rootCategory) || seed.category || '',
      price: it && it.manualPrice ? it.manualPrice.value : '',
      fee: it && it.manualFbaFee ? it.manualFbaFee.value : '',
      ref: it && it.manualReferralPct ? it.manualReferralPct.value : '',
      weight: it && it.weightLb ? round2(it.weightLb) : '',
      image: (p && p.image) || '',
    };
    const map = { asin: '#idAsin', upc: '#idUpc', title: '#idTitle', brand: '#idBrand', size: '#idSize', variant: '#idVariant', pack: '#idPack', cat: '#idCat', price: '#idPrice', fee: '#idFee', ref: '#idRef', weight: '#idWeight', image: '#idImage' };
    for (const [k, sel] of Object.entries(map)) $(sel).value = dlgPrefill[k];
    $('#idAsin').readOnly = Boolean(seed.asin);
    const k = p && !p.manualOnly;
    $('#idHint').innerHTML = [
      it && it.manualPrice ? `Amazon price you last recorded: ${money(it.manualPrice.value)} on ${esc(fmtTime(it.manualPrice.checkedAt))}. A new price is added to the price history with today's time.` : 'An Amazon price you type is saved with today\'s time in the price history.',
      k ? 'Fields from Keepa stay labelled Keepa unless you change them.' : '',
      'FBA fee: use Amazon’s Revenue Calculator (Seller Central) for the exact fee.',
    ].filter(Boolean).join(' ');
    const cats = new Set();
    for (const x of Object.values(Store.items)) if (x.category) cats.add(x.category);
    for (const l of Store.lists) for (const r of l.rows) if (r.category) cats.add(r.category);
    $('#catList').innerHTML = [...cats].sort().map((c) => `<option>${esc(c)}</option>`).join('');
    updateDlgLinks();
    dlgDone = onSave || null;
    dlg.showModal();
    (seed.asin ? $('#idPrice') : $('#idAsin')).focus();
  }
  function updateDlgLinks() {
    const asin = Core.cleanAsin($('#idAsin').value);
    const o = $('#idOpenAmazon');
    if (asin) { o.href = 'https://www.amazon.com/dp/' + asin; o.hidden = false; } else o.hidden = true;
    const q = ($('#idUpc').value.split(',')[0] || '').trim() || $('#idTitle').value.trim();
    const s = $('#idSearchAmazon');
    if (q) { s.href = 'https://www.amazon.com/s?k=' + encodeURIComponent(q); s.hidden = false; } else s.hidden = true;
  }
  ['#idAsin', '#idUpc', '#idTitle'].forEach((sel) => $(sel).addEventListener('input', updateDlgLinks));
  $('#idCancel').addEventListener('click', () => $('#itemDialog').close());
  $('#itemForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const asin = Core.cleanAsin($('#idAsin').value);
    if (!asin) { $('#idHint').innerHTML = '<span class="neg">Enter the 10-character ASIN from the Amazon listing.</span>'; return; }
    const imgIn = $('#idImage').value.trim();
    if (imgIn && imgIn !== dlgPrefill.image && !Core.safeImage(imgIn)) {
      $('#idHint').innerHTML = '<span class="neg">That picture link can’t be shown. Use the picture’s own address from Amazon (https://m.media-amazon.com/…) or Walmart (https://i5.walmartimages.com/…).</span>';
      return;
    }
    const it = A.ensureItem(asin);
    it.fieldSrc = it.fieldSrc || {};
    const now = nowIso();
    if (imgIn !== String(dlgPrefill.image || '')) { it.image = imgIn ? Core.safeImage(imgIn) : null; it.fieldSrc.image = imgIn ? 'manual' : undefined; }
    const txt = (sel, key, field) => {
      const v = $(sel).value.trim();
      if (v !== String(dlgPrefill[key] == null ? '' : dlgPrefill[key]) || (v && !it[field])) {
        it[field] = v || null;
        it.fieldSrc[field] = v ? 'manual' : undefined;
      }
    };
    txt('#idTitle', 'title', 'title');
    txt('#idBrand', 'brand', 'brand');
    txt('#idSize', 'size', 'size');
    txt('#idVariant', 'variant', 'variant');
    txt('#idCat', 'cat', 'category');
    const pack = num($('#idPack').value);
    if (String(pack || '') !== String(dlgPrefill.pack || '')) { it.packCount = pack > 0 ? Math.round(pack) : null; it.fieldSrc.packCount = pack > 0 ? 'manual' : undefined; }
    const typedUpcs = $('#idUpc').value.split(/[,\s]+/).filter(Boolean);
    it.upcs = Core.uniqCodes([...(it.upcs || []), ...typedUpcs]);
    if (typedUpcs.length) { it.fieldSrc = it.fieldSrc || {}; it.fieldSrc.upcs = 'manual'; }
    const price = num($('#idPrice').value);
    if (price > 0 && String(price) !== String(dlgPrefill.price)) Core.addPriceHistory(it, price, now, 'manual', 'Entered in Amazon details');
    if (!$('#idPrice').value.trim() && dlgPrefill.price !== '') it.manualPrice = null;
    const fee = num($('#idFee').value);
    if (String(fee == null ? '' : fee) !== String(dlgPrefill.fee)) it.manualFbaFee = fee != null && fee >= 0 && $('#idFee').value.trim() ? { value: fee, checkedAt: now } : null;
    const ref = num($('#idRef').value);
    if (String(ref == null ? '' : ref) !== String(dlgPrefill.ref)) it.manualReferralPct = ref > 0 ? { value: ref, checkedAt: now } : null;
    const w = num($('#idWeight').value);
    if (String(w == null ? '' : w) !== String(dlgPrefill.weight)) { it.weightLb = w > 0 ? w : null; it.fieldSrc.weightLb = w > 0 ? 'manual' : undefined; }
    it.updatedAt = now;
    Store.save('amazon-items');
    $('#itemDialog').close();
    if (dlgDone) dlgDone(it);
  });

  // ================= Find Where to Buy (a section of Deal Check) =================
  // Offers for the product open in Deal Check: rows from your saved supplier lists and retailer offers
  // you entered. Everything is compared as the cost of ONE Amazon sellable unit.
  const W = { asin: null };

  document.addEventListener('apd:product', (e) => {
    const p = e.detail;
    W.asin = p && p.asin ? p.asin : null;
    renderWtb();
  });

  function wtbProduct() {
    if (!W.asin) return null;
    return A.productFor(W.asin) || Core.productFromItem({ asin: W.asin, upcs: [], fieldSrc: {} }, null);
  }

  function amazonPriceLine(p) {
    const a = p && Core.amazonPrice(p);
    if (!a) return '<span class="neg">No Amazon price yet.</span> Record the price you see on Amazon to calculate profit.';
    const lbl = a.source === 'manual' ? `recorded by you ${esc(fmtTime(a.checkedAt))}` : `${esc(a.label)}, Keepa checked ${when(a.checkedAt)}`;
    let s = `<b>Amazon price:</b> ${money(a.value)} ${badge(a.source)} ${lbl}`;
    if (a.other) s += ` <span class="muted">· also ${badge(a.other.source)} ${money(a.other.value)} checked ${when(a.other.checkedAt)}</span>`;
    return s;
  }

  function renderWtb() {
    const p = wtbProduct();
    $('#wtbSection').hidden = !p;
    if (!p) return;
    renderStores(p);
    renderOffers(p);
    const s = A.settings();
    $('#ofTax').placeholder = String(s.taxPct || 0);
    $('#ofTaxNote').textContent = `Leave sales tax blank to use your default (${s.taxPct || 0}% in Settings). Shipping is split across the quantity you'll buy.`;
    if (!$('#ofChecked').value) $('#ofChecked').value = localInput(new Date());
  }

  // ---------- Find this item at other stores: Walmart/Target buttons, "only an ASIN" prompt,
  // pasted product links, and the free UPCitemdb lookup (when you've turned it on in Settings) ----------
  // DealShelf never reads Walmart or Target pages itself: it opens their pages in your browser.
  const STORES = ['Walmart', 'Target'];
  const U = { key: null, loading: false, data: null, error: null, search: null, searchQ: null };
  const upcOn = () => Boolean(A.connections && A.connections().upcitemdb && A.connections().upcitemdb.enabled);

  // The best saved listing at a store for this product: a confirmed link to the store's own product page.
  function storeListing(p, store) {
    const offers = Store.offers.filter((o) => o.asin === p.asin && Core.retailerOfUrl(o.url) === store);
    offers.sort((a, b) => (Boolean(b.matchConfirmedAt || b.confirmedAt) - Boolean(a.matchConfirmedAt || a.confirmedAt)) || String(b.checkedAt || '').localeCompare(String(a.checkedAt || '')));
    return offers[0] || null;
  }

  function renderStores(p) {
    const q = Core.walmartQueries(p);
    const img = Core.safeImage(p.image) || (U.data && U.data.item && U.data.item.images[0]) || null;
    const box = $('#wtbWalmart');
    const keep = {};
    for (const id of ['wmLink', 'wmPrice', 'wmShip', 'wmPack', 'wmImg', 'wmAskIn']) { const el = box.querySelector('#' + id); if (el) keep[id] = el.value; }
    const facts = [p.brand, p.size, p.variant, p.packCount ? `pack of ${p.packCount}` : 'pack size unknown'].filter(Boolean).join(' · ');
    const storeBtns = STORES.map((store) => {
      const l = storeListing(p, store);
      const open = l ? `<a class="btn primary st-btn st-${store.toLowerCase()}" data-open-store="${store}" target="_blank" rel="noopener noreferrer" href="${esc(l.url)}">Open at ${store} ↗</a>
        <span class="sub">${l.matchConfirmedAt || l.confirmedAt ? 'Your confirmed listing' : 'Saved listing — not confirmed yet'}${l.price != null ? ` · ${money(l.price)} checked ${when(l.checkedAt)}` : ' · price not entered'}</span>` : '';
      const search = q.primary
        ? `<a class="btn ${l ? '' : 'st-' + store.toLowerCase()} st-btn" data-search-store="${store}" target="_blank" rel="noopener noreferrer" href="${esc(Core.retailerSearch(store, q.primary.q))}">Search ${store} (${q.primary.how}) ↗</a>${q.byName ? `<a class="btn ghost st-btn2" target="_blank" rel="noopener noreferrer" href="${esc(Core.retailerSearch(store, q.byName.q))}">Search ${store} by name ↗</a>` : ''}`
        : `<button type="button" class="st-btn st-${store.toLowerCase()}" data-need-id="1">Search ${store} ↗</button>`;
      return `<div class="st-col"><div class="st-name">${store}</div>${open}${search}${!l ? '<span class="sub">No confirmed listing yet — search, open the item, then paste its link below.</span>' : ''}</div>`;
    }).join('');
    const ask = !q.primary ? `<div class="wm-ask" id="wmAsk">
        <p class="small"><b>Only an Amazon ASIN so far.</b> Stores can't search by ASIN. Enter this product's <b>UPC</b> (Amazon listing → Product details, or the barcode on the package) or its <b>exact product name</b>. It's saved, so you're only asked once.</p>
        <div class="row"><input id="wmAskIn" type="text" placeholder="UPC (12 digits) or exact product name" spellcheck="false"><button type="button" class="primary" id="wmAskGo">Save</button></div>
        ${upcOn() ? '<span class="sub">With a name, DealShelf also asks the free UPCitemdb lookup for matching products so you can pick the right UPC.</span>' : ''}
      </div>` : '';
    box.innerHTML = `<div class="wm-head">
        <div class="wm-pic">${img ? `<img src="${esc(img)}" alt="Product picture" referrerpolicy="no-referrer">` : `<span class="muted small">No picture</span><button type="button" class="link" id="wmAddPic">Add picture link</button>`}</div>
        <div class="wm-prod"><b>${esc(p.title || 'No title recorded')}</b>
          <span class="sub">ASIN <a href="https://www.amazon.com/dp/${esc(p.asin)}" target="_blank" rel="noopener noreferrer">${esc(p.asin)} ↗</a>${q.upc ? ' · UPC ' + esc(q.upc) : ' · <span class="neg">no UPC</span>'}</span>
          <span class="sub">${esc(facts)}${!p.packCount ? ' — <button type="button" class="link" id="wmSetPack">set it</button>' : ''}</span>
          ${ask}</div>
      </div>
      <div class="st-row">${storeBtns}</div>
      <div id="upcBox">${renderUpcBox(p, q)}</div>
      <form class="wm-link" id="wmLinkForm">
        <div class="grow2"><label for="wmLink">Paste a Walmart or Target product link you found</label><input id="wmLink" type="url" placeholder="https://www.walmart.com/ip/…  or  https://www.target.com/p/…/-/A-…" spellcheck="false"></div>
        <div><label for="wmPrice">Item price $</label><input id="wmPrice" type="number" min="0" step="0.01" placeholder="optional"></div>
        <div><label for="wmShip">Shipping $</label><input id="wmShip" type="number" min="0" step="0.01" placeholder="0"></div>
        <div><label for="wmPack">Items in listing</label><input id="wmPack" type="number" min="1" step="1" placeholder="1"></div>
        <div class="grow1"><label for="wmImg">Picture link</label><input id="wmImg" type="url" placeholder="optional: right-click picture → Copy image address" spellcheck="false"></div>
        <div><button type="submit" class="primary">Save listing</button></div>
      </form>
      <p class="hint">Saved listings appear in the offers table below with an <b>Open at Walmart/Target</b> button that goes straight to the item. Add the price now or later; profit appears once the price and pack size are in.</p>`;
    for (const [id, v] of Object.entries(keep)) { const el = box.querySelector('#' + id); if (el) el.value = v; }
    if (upcOn() && q.upc && U.key !== 'upc:' + q.upc && !U.loading) upcLookup(q.upc);
  }

  // ----- free UPCitemdb lookup -----
  function renderUpcBox(p, q) {
    if (!upcOn()) return `<p class="hint">Automatic retailer matching is off. You can turn on the free UPCitemdb lookup (100 a day, no sign-up) in <button type="button" class="link" id="upcSettings">Settings → Retailer lookup</button>.</p>`;
    let out = '';
    if (U.search && U.searchQ) {
      const items = U.search.items || [];
      out += `<div class="upc-pick"><b>UPCitemdb products named like “${esc(U.searchQ)}”</b> <span class="src src-upcitemdb">UPCitemdb</span>${items.length ? ' — pick the exact one (same brand, size, variant and pack):' : ' — none found. Type the UPC instead.'}
        ${items.map((it, i) => `<div class="upc-cand">${it.images[0] ? `<img class="thumb" src="${esc(it.images[0])}" alt="" referrerpolicy="no-referrer">` : ''}<span>${esc(it.title || '—')}<span class="sub">${esc([it.brand, it.size, it.packCount ? 'pack ' + it.packCount : ''].filter(Boolean).join(' · '))} · UPC ${esc(it.upc || '?')}</span></span><button type="button" data-upc-pick="${i}">This is it</button></div>`).join('')}</div>`;
    }
    if (!q.upc) return out || '<p class="hint">The free UPCitemdb lookup needs a UPC. Enter it above, or type the product name to search.</p>';
    if (U.loading) return out + '<p class="hint">Looking up the UPC on UPCitemdb…</p>';
    if (U.error) return out + `<p class="hint neg">UPCitemdb: ${esc(U.error)} <button type="button" class="link" id="upcRetry">Try again</button></p>`;
    const d = U.data;
    if (!d || U.key !== 'upc:' + q.upc) return out;
    const it = d.item;
    if (!it) return out + `<p class="hint">UPCitemdb doesn't know UPC ${esc(q.upc)} (checked ${when(d.at)}). Use the search buttons above.</p>`;
    const fill = [];
    if (!p.title && it.title) fill.push('title');
    if (!p.brand && it.brand) fill.push('brand');
    if (!p.image && it.images[0]) fill.push('picture');
    const stale = A.settings().staleDays || 7;
    out += `<div class="upc-res"><div class="upc-head"><b>Offers UPCitemdb has seen for UPC ${esc(q.upc)}</b> <span class="src src-upcitemdb">UPCitemdb</span> <span class="muted small">${d.cached ? 'saved lookup from ' : 'looked up '}${when(d.at)}</span>
        ${fill.length ? `<button type="button" class="link" id="upcFill">Use its ${fill.join(', ')} for this product</button>` : ''}
        <span class="sub">Leads to check, not confirmed prices: open the item, check the price and pack size, then paste the store's own link above (or click <b>Save as lead</b>).${it.title ? ` UPCitemdb's name: “${esc(it.title)}”.` : ''}</span></div>`;
    if (!it.offers.length) out += '<p class="hint">No US store offers recorded for this UPC.</p>';
    else out += `<table class="data upc-offers"><thead><tr><th>Store</th><th>Listing name</th><th class="num">Item price</th><th class="num">Shipping</th><th>Pack</th><th>Price last seen</th><th></th></tr></thead><tbody>${it.offers.map((o, i) => {
      const old = o.ageDays != null && o.ageDays > stale;
      return `<tr><td><b>${esc(o.store)}</b></td><td>${esc(o.title || '—')}</td><td class="num">${money(o.price)}</td><td class="num">${o.shipping != null ? money(o.shipping) : `<span class="muted">${esc(o.shippingText || 'unknown')}</span>`}</td>
        <td>${o.packCount ? o.packCount + (p.packCount && o.packCount !== p.packCount ? ' <span class="neg">≠ Amazon ' + p.packCount + '</span>' : '') : '<span class="muted">?</span>'}</td>
        <td class="${old ? 'neg' : ''}">${o.seenAt ? esc(fmtTime(o.seenAt)) : '—'}${o.ageDays != null ? `<span class="sub">${o.ageDays} day${o.ageDays === 1 ? '' : 's'} ago${old ? ' — recheck' : ''}</span>` : ''}</td>
        <td><div class="acts">${o.link ? `<a class="btn" target="_blank" rel="noopener noreferrer" href="${esc(o.link)}">Open at ${esc(o.store)} ↗</a><span class="sub">via upcitemdb.com</span>` : ''}${STORES.includes(o.store) ? `<a class="btn ghost" target="_blank" rel="noopener noreferrer" href="${esc(Core.retailerSearch(o.store, q.upc))}">Search ${esc(o.store)} (UPC) ↗</a>` : ''}<button type="button" class="ghost" data-upc-save="${i}">Save as lead</button></div></td></tr>`;
    }).join('')}</tbody></table>`;
    return out + '</div>';
  }
  async function upcLookup(upc, refresh) {
    U.key = 'upc:' + upc; U.loading = true; U.error = null;
    const p0 = wtbProduct();
    if (p0) $('#upcBox').innerHTML = renderUpcBox(p0, Core.walmartQueries(p0));
    try {
      const r = await A.api('/api/upc/lookup?upc=' + encodeURIComponent(upc) + (refresh ? '&refresh=1' : ''));
      U.data = { at: r.at, cached: r.cached, item: (r.items || []).map((x) => Core.upcItem(x)).find(Boolean) || null };
      A.setConnLimits(r.limits);
    } catch (e) { U.error = e.message; }
    U.loading = false;
    const p = wtbProduct();
    if (p && U.key === 'upc:' + upc) { const b = $('#upcBox'); if (b) b.innerHTML = renderUpcBox(p, Core.walmartQueries(p)); }
  }
  async function upcSearch(name) {
    U.searchQ = name; U.search = { items: [] };
    try {
      const r = await A.api('/api/upc/search?s=' + encodeURIComponent(name));
      U.search = { items: (r.items || []).map((x) => Core.upcItem(x)).filter((x) => x && x.upc).slice(0, 6) };
      A.setConnLimits(r.limits);
    } catch (e) { U.search = { items: [] }; A.showBanner('UPCitemdb: ' + esc(e.message), 'error'); }
    renderWtb();
  }

  function saveIds(p, { upc, title }) {
    const it = A.ensureItem(p.asin);
    it.fieldSrc = it.fieldSrc || {};
    if (upc) it.upcs = Core.uniqCodes([...(it.upcs || []), upc]);
    if (title) { it.title = title.slice(0, 300); it.fieldSrc.title = 'manual'; }
    it.updatedAt = nowIso();
    Store.save('amazon-items');
    A.refreshCurrentProduct();
  }
  function askSearch() {
    const p = wtbProduct();
    const v = ($('#wmAskIn').value || '').trim();
    if (!p) return;
    if (!v) { A.showBanner('Type the UPC or the exact product name first.', 'error'); $('#wmAskIn').focus(); return; }
    const digits = v.replace(/[\s-]/g, '');
    if (/^\d{8,14}$/.test(digits)) {
      if (!Core.canonCode(digits)) { A.showBanner('That doesn’t look like a valid UPC/EAN (the check digit is wrong). Check the digits, or type the product name instead.', 'error'); return; }
      saveIds(p, { upc: digits });
      renderWtb();
      A.showBanner(`Saved UPC ${esc(digits)} to ${esc(p.asin)}. Use the Search Walmart / Search Target buttons.`);
    } else {
      saveIds(p, { title: v });
      if (upcOn()) upcSearch(v);
      renderWtb();
      A.showBanner(`Saved the product name to ${esc(p.asin)}.${upcOn() ? ' Looking for matching products on UPCitemdb…' : ' Use the Search Walmart / Search Target buttons.'}`);
    }
  }
  function saveListing(e) {
    e.preventDefault();
    const p = wtbProduct();
    if (!p) return;
    const L = Core.retailerLink($('#wmLink').value);
    if (L.error) { A.showBanner(esc(L.error), 'error'); $('#wmLink').focus(); return; }
    const priceIn = $('#wmPrice').value.trim();
    const price = priceIn === '' ? null : num(priceIn);
    if (priceIn !== '' && !(price >= 0)) { A.showBanner('Enter the price as a number, or leave it blank.', 'error'); return; }
    const imgIn = $('#wmImg').value.trim();
    const image = imgIn ? Core.safeImage(imgIn) : null;
    if (imgIn && !image) { A.showBanner('That picture link can’t be shown. Use the picture’s own address (https://i5.walmartimages.com/… or https://target.scene7.com/…), or leave it blank.', 'error'); return; }
    const now = nowIso();
    let f = Store.offers.find((o) => o.asin === p.asin && ((L.store === 'Walmart' && o.walmartId === L.itemId) || (L.store === 'Target' && o.targetId === L.itemId)));
    const isNew = !f;
    if (!f) {
      f = { id: 'O' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), asin: p.asin, createdAt: now, source: 'link', stock: 'Unknown', shipping: 0, buyQty: 1, taxPct: A.settings().taxPct || 0, price: null, checkedAt: null };
      Store.offers.push(f);
    }
    Object.assign(f, { upcs: p.upcList || [], title: p.title, store: L.store, url: L.url, retailerTitle: f.retailerTitle || L.titleHint, updatedAt: now });
    if (L.store === 'Walmart') f.walmartId = L.itemId; else f.targetId = L.itemId;
    const packIn = num($('#wmPack').value);
    if (packIn >= 1) f.packCount = Math.round(packIn); else if (!f.packCount) f.packCount = null;
    const shipIn = $('#wmShip').value.trim();
    if (shipIn !== '') f.shipping = Math.max(0, num(shipIn) || 0);
    if (image) f.image = image;
    if (price != null) { f.price = price; f.checkedAt = now; }
    Store.save('offers');
    ['#wmLink', '#wmPrice', '#wmShip', '#wmPack', '#wmImg'].forEach((sel) => { $(sel).value = ''; });
    renderWtb();
    const missing = [f.price == null ? 'price' : '', !f.packCount ? 'items in the listing' : ''].filter(Boolean);
    A.showBanner(`${isNew ? 'Saved' : 'Updated'} the ${esc(L.store)} listing (item ${esc(L.itemId)}) for ${esc(p.asin)}.${missing.length ? ` Enter its ${missing.join(' and ')} in the offers table to see profit.` : ''} Use <b>Check match…</b> to confirm the pack size.`);
  }
  function saveUpcLead(i) {
    const p = wtbProduct();
    const o = U.data && U.data.item && U.data.item.offers[i];
    if (!p || !o) return;
    const now = nowIso();
    let f = Store.offers.find((x) => x.asin === p.asin && x.source === 'upcitemdb' && x.store === o.store && x.url === o.link);
    const isNew = !f;
    if (!f) { f = { id: 'O' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), asin: p.asin, createdAt: now, source: 'upcitemdb', stock: 'Unknown', buyQty: 1, taxPct: A.settings().taxPct || 0 }; Store.offers.push(f); }
    Object.assign(f, {
      upcs: p.upcList || [], title: p.title, store: o.store, url: o.link, price: o.price, shipping: o.shipping || 0, packCount: o.packCount || null,
      retailerTitle: o.title, retailerUpc: U.data.item.upc, checkedAt: o.seenAt, priceSrc: 'upcitemdb', image: U.data.item.images[0] || null, updatedAt: now,
    });
    Store.save('offers');
    renderWtb();
    A.showBanner(`${isNew ? 'Saved' : 'Updated'} the ${esc(o.store)} lead from UPCitemdb. It stays in <b>Needs review</b> until you open the item, check the price and confirm the pack size.`);
  }
  $('#wtbWalmart').addEventListener('click', (e) => {
    const t = e.target.closest('button, a');
    if (!t) return;
    if (t.dataset.needId) { const el = $('#wmAskIn'); if (el) { el.focus(); el.scrollIntoView({ block: 'center' }); } A.showBanner('Stores can’t search by an Amazon ASIN — enter the UPC or the exact product name first.'); }
    else if (t.id === 'wmAskGo') askSearch();
    else if (t.id === 'wmAddPic' || t.id === 'wmSetPack') { const p = wtbProduct(); if (p) editItem({ asin: p.asin }, () => { A.refreshCurrentProduct(); renderWtb(); }); }
    else if (t.id === 'upcSettings') { A.switchTab('settings'); $('#upcDbCard').scrollIntoView({ block: 'center' }); }
    else if (t.id === 'upcRetry') { const p = wtbProduct(); const q = p && Core.walmartQueries(p); if (q && q.upc) upcLookup(q.upc, true); }
    else if (t.dataset.upcSave != null) saveUpcLead(+t.dataset.upcSave);
    else if (t.dataset.upcPick != null) {
      const p = wtbProduct();
      const it = U.search && U.search.items[+t.dataset.upcPick];
      if (!p || !it) return;
      saveIds(p, { upc: it.upc });
      const item = A.ensureItem(p.asin);
      if (!item.image && it.images[0]) { item.image = it.images[0]; item.fieldSrc.image = 'upcitemdb'; Store.save('amazon-items'); A.refreshCurrentProduct(); }
      U.search = null; U.searchQ = null;
      renderWtb();
      A.showBanner(`Saved UPC ${esc(it.upc)} to ${esc(p.asin)}. Check it matches the Amazon listing.`);
    } else if (t.id === 'upcFill') {
      const p = wtbProduct();
      const it = U.data && U.data.item;
      if (!p || !it) return;
      const item = A.ensureItem(p.asin);
      item.fieldSrc = item.fieldSrc || {};
      if (!p.title && it.title) { item.title = it.title; item.fieldSrc.title = 'upcitemdb'; }
      if (!p.brand && it.brand) { item.brand = it.brand; item.fieldSrc.brand = 'upcitemdb'; }
      if (!p.image && it.images[0]) { item.image = it.images[0]; item.fieldSrc.image = 'upcitemdb'; }
      item.updatedAt = nowIso();
      Store.save('amazon-items');
      A.refreshCurrentProduct();
      renderWtb();
      A.showBanner('Added UPCitemdb’s details to this product (labelled UPCitemdb). Check them against the Amazon listing.');
    }
  });
  $('#wtbWalmart').addEventListener('keydown', (e) => { if (e.target.id === 'wmAskIn' && e.key === 'Enter') { e.preventDefault(); askSearch(); } });
  $('#wtbWalmart').addEventListener('submit', (e) => { if (e.target.id === 'wmLinkForm') saveListing(e); });
  document.addEventListener('apd:connections', () => { U.key = null; renderWtb(); });

  // Cost of one Amazon unit from an offer:
  //   one supplier unit, delivered = price × (1 + tax) + shipping ÷ quantity you buy
  //   one Amazon unit = that × supplier units needed (Amazon 2-pack from singles = × 2)
  function offerCalc(p, o) {
    const amzPack = p && p.packCount ? p.packCount : null;
    const ratio = Core.packRatio(amzPack, o.packCount);
    if (o.price == null) return { ratio, base: null, unitDelivered: null, buyCost: null, minOrder: null, minOrderNote: '', r: null, ov: null, amzPackKnown: Boolean(amzPack), noPrice: true };
    const unitDelivered = Core.deliveredUnitCost({ price: o.price, shipping: o.shipping, taxPct: o.taxPct, buyQty: o.buyQty });
    const base = round2(o.price * ratio);
    const buyCost = round2(unitDelivered * ratio);
    // The least you pay to place one order.
    let minOrder = null;
    let minOrderNote = '';
    if (o.casePack) {
      minOrder = round2(o.casePrice != null ? o.casePrice : o.price * o.casePack);
      minOrderNote = `1 case of ${o.casePack}`;
    } else if (o.kind === 'manual') {
      // At least enough listings for one Amazon unit (an Amazon 2-pack from singles = 2 listings).
      const q = Math.max(1, o.buyQty || 1, Math.ceil(ratio));
      minOrder = round2(o.price * q * (1 + (o.taxPct || 0) / 100) + (o.shipping || 0));
      minOrderNote = `${q} × listing, with tax and shipping`;
    }
    let r = null;
    let ov = null;
    if (p) {
      const f = o.offer || {};
      ov = { buyCost: { value: buyCost, src: o.kind === 'csv' ? 'csv' : o.priceSrc === 'page' ? 'page' : 'manual', at: o.checkedAt, note: `${o.ref}${ratio !== 1 ? ` × ${fmtRatio(ratio)}` : ''}${o.shipping ? ' + shipping' : ''}${o.taxPct ? ` + ${o.taxPct}% tax` : ''}`,
        parts: { store: o.store || null, url: o.url || null, price: o.price, shipping: o.shipping || 0, taxPct: o.taxPct || 0, buyQty: o.buyQty || 1, ratio, stock: o.stock || null, checkedAt: o.checkedAt || null, priceSrc: o.kind === 'csv' ? 'csv' : o.priceSrc || 'manual', caseQty: o.casePack || 0, casePrice: o.casePrice || null, minUnits: (o.offer && o.offer.minUnits) || 0, minDollars: (o.offer && o.offer.minDollars) || 0, ref: o.ref },
        match: { by: (o.offer && o.offer.matchBy) || (o.confirmed ? 'you' : null), packsAssumed: Boolean(o.offer && o.offer.packsAssumed), confirmed: Boolean(o.confirmed), at: f.matchConfirmedAt || (o.kind === 'csv' && o.confirmed ? o.confirmedAt : null) || null, ref: o.kind === 'csv' ? o.ref : `${o.store}${f.walmartId ? ' item ' + f.walmartId : f.targetId ? ' item ' + f.targetId : ''}`, store: o.store, url: o.url || null, offerId: o.id || null, retailId: f.retailId || null } } };
      r = A.resolve(p, Object.assign(A.freshOverrides(), ov));
    }
    return { ratio, base, unitDelivered: round2(unitDelivered), buyCost, minOrder, minOrderNote, r, ov, amzPackKnown: Boolean(amzPack) };
  }

  function offerRows(p) {
    const target = { asin: p.asin, upcs: p.upcList || [], title: p.title, brand: p.brand };
    const matches = Core.matchOffers(target, Store.lists, Store.offers, { titleMatches: $('#wtbTitles').checked });
    const s = A.settings();
    const out = [];
    for (const m of matches) {
      let o;
      let issues;
      if (m.row) {
        const r = m.row;
        const key = m.list.id + ':' + r.n;
        const dec = Store.decisions[key];
        if (dec && dec.reject) continue; // you said it's not the same product
        const confirmed = Boolean(dec && dec.asin === p.asin);
        const side = Core.supplierSide(r, confirmed ? dec : null);
        o = {
          kind: 'csv', key, confirmed, list: m.list, row: r, store: r.store || m.list.name, listName: m.list.name, url: safeUrl(r.url),
          title: r.title, brand: r.brand, size: r.size, sizeSrc: r.sizeSrc, variant: r.variant,
          packCount: side.packCount, packSrc: confirmed && dec.supplierPack ? 'manual' : r.packSrc, stock: r.stock,
          price: r.unitCost, shipping: 0, taxPct: 0, buyQty: 1, casePack: r.casePack, casePrice: r.casePrice,
          checkedAt: r.checkedAt || m.list.importedAt, checkedVerb: r.checkedAt ? 'price date' : 'imported', ref: `${m.list.name} row ${r.n}`,
        };
        issues = Core.compareDetails(p, side, { verified: confirmed });
        if (m.type === 'title' && !confirmed) issues.unshift({ code: 'name', text: `Matched by name only (${Math.round(m.score * 100)}% similar) — no UPC or ASIN to prove it's the same item` });
      } else {
        const f = m.offer;
        o = {
          kind: 'manual', id: f.id, offer: f, confirmed: Boolean(f.matchConfirmedAt), store: f.store, url: safeUrl(f.url),
          title: f.retailerTitle || f.title, brand: f.brand || f.retailerBrand || null, size: f.size || null, variant: f.variant || null,
          packCount: f.packCount || null, packSrc: f.source === 'upcitemdb' && f.priceSrc === 'upcitemdb' && !f.matchConfirmedAt ? 'title' : 'manual',
          stock: [f.stock, f.qty != null ? f.qty + ' available' : ''].filter((x) => x && x !== 'Unknown').join(', ') || null,
          price: f.price, shipping: f.shipping || 0, taxPct: f.taxPct != null ? f.taxPct : s.taxPct || 0, buyQty: f.buyQty || 1,
          checkedAt: f.checkedAt, checkedVerb: f.priceSrc === 'upcitemdb' ? 'last seen by UPCitemdb' : f.source === 'extension' ? (f.priceSrc === 'page' ? 'read from page, confirmed by you,' : 'typed by you,') : 'checked',
          priceSrc: f.priceSrc === 'upcitemdb' ? 'upcitemdb' : f.priceSrc === 'page' ? 'page' : 'manual', fromUpc: f.source === 'upcitemdb',
          notes: f.notes, ref: f.store, fromExtension: f.source === 'extension' && !scannedOffer(f), fromScan: f.source === 'extension' && scannedOffer(f), fromLink: f.source === 'link', image: Core.safeImage(f.image), walmartId: f.walmartId || null,
        };
        issues = Core.compareDetails(p, o, { verified: o.confirmed });
        const linkStore = Core.retailerOfUrl(o.url);
        if (o.url && linkStore && linkStore !== 'UPCitemdb' && linkStore !== o.store) issues.push({ code: 'link', text: `The link goes to ${linkStore === 'Amazon' ? 'amazon.com' : linkStore}, not ${o.store} — paste the ${o.store} product link` });
        if (o.price == null) issues.push({ code: 'cost', text: 'Price missing — open the item and enter its price' });
        else if (o.priceSrc === 'upcitemdb') issues.push({ code: 'lead', text: `Price is what UPCitemdb last saw (${o.checkedAt ? A.ago(o.checkedAt) : 'date unknown'}) — open the item and enter today's price` });
        if (!f.packCount) issues.push({ code: 'pack', text: 'Items in this listing not entered — set the pack size with Check match…' });
      }
      if (!p.packCount) issues.push({ code: 'pack', text: 'Amazon pack size unknown — confirm it with Check match… (needed for the cost of one Amazon unit)' });
      if (!o.confirmed) issues.push({ code: 'unconfirmed', text: `${m.type === 'upc' ? 'Same UPC' : m.type === 'asin' ? 'Same ASIN' : 'Name match'} — not confirmed by you yet (Check match…)` });
      if (/out of stock/i.test(o.stock || '')) issues.push({ code: 'stock', text: 'Out of stock' });
      if (o.price != null && o.priceSrc !== 'upcitemdb' && Core.isStale(o.checkedAt, s.staleDays || 7)) issues.push({ code: 'stale', text: `Price checked ${o.checkedAt ? A.ago(o.checkedAt) : 'at an unknown time'} — recheck it (older than ${s.staleDays || 7} days)` });
      const c = offerCalc(p, o);
      const has = Boolean(c.r && c.r.sell && c.r.now);
      // Profit only for a match you confirmed, with every number present.
      const ok = has && o.confirmed && c.r.verdictReady;
      out.push(Object.assign({ m, o, issues, review: issues.length > 0, total: c.r ? c.r.model.costs : null, profit: ok ? c.r.now.profit : null, roi: ok ? c.r.now.roi : null, verified: ok }, c));
    }
    return out;
  }

  function supplierFromOffer(x) {
    const o = x.o;
    return {
      kind: o.kind, store: o.store, url: o.url, title: o.title, brand: o.brand, size: o.size, variant: o.variant, packCount: o.packCount || null,
      caseQty: o.casePack || null, casePrice: o.casePrice != null ? o.casePrice : null, listName: o.listName || null, listId: o.list ? o.list.id : null,
      rowN: o.row ? o.row.n : null, offerId: o.id || null, matchConfirmed: Boolean(o.confirmed), matchIssues: x.issues.map((i) => i.text),
    };
  }

  function renderOffers(p) {
    const rows = offerRows(p);
    const key = $('#wtbSort').value || 'total';
    const nn = (v, d) => (v == null ? d : v);
    const cmp = (a, b) => {
      if (key === 'roi') return nn(b.roi, -1e9) - nn(a.roi, -1e9);
      if (key === 'total') return nn(a.buyCost, 1e9) - nn(b.buyCost, 1e9);
      if (key === 'checked') return String(b.o.checkedAt || '').localeCompare(String(a.o.checkedAt || ''));
      return nn(b.profit, -1e9) - nn(a.profit, -1e9);
    };
    // Comparable offers first (ranked), then the ones that need review.
    rows.sort((a, b) => (a.review - b.review) || cmp(a, b));
    let rank = 0;
    for (const x of rows) x.rank = x.review ? null : ++rank;
    const review = rows.length - rank;
    $('#wtbOffersTitle').textContent = rows.length
      ? `Offers — ${rank} confirmed match${rank === 1 ? '' : 'es'} ranked${review ? `, ${review} in review (not ranked)` : ''}`
      : 'Offers';

    // Side-by-side: Amazon listing vs the top offers.
    const top = rows.slice(0, 3);
    const flag = (x, code) => x.issues.some((i) => i.code === code || (code === 'pack' && i.code === 'pack'));
    const line = (label, amz, get, code) => `<div class="h">${label}</div><div><b>${esc(amz || '—')}</b></div>` +
      top.map((x) => `<div class="${code && flag(x, code) ? 'diff' : ''}">${esc(get(x.o) || '—')}</div>`).join('') + '<div></div>'.repeat(3 - top.length);
    $('#wtbCompare').innerHTML = top.length ? `<div class="compare-strip">
      <div class="h"></div><div class="h">Amazon listing</div>${top.map((x) => `<div class="h">${esc(x.o.store)}${x.rank ? ` (#${x.rank})` : ''}</div>`).join('')}${'<div></div>'.repeat(3 - top.length)}
      ${line('Brand', p.brand, (o) => o.brand, 'brand')}
      ${line('Size', p.size, (o) => o.size, 'size')}
      ${line('Variant', p.variant, (o) => o.variant, 'variant')}
      ${line('Pack count', p.packCount ? String(p.packCount) : '', (o) => (o.packCount ? String(o.packCount) : ''), 'pack')}
    </div>` : '';

    const t = $('#wtbTable');
    t.classList.add('wtb-table');
    if (!rows.length) {
      t.innerHTML = `<tr><td class="muted">No supplier list or saved offer has this item yet. ${Store.lists.length ? 'Use Search Walmart / Search Target above, open the exact item and paste its link.' : 'Use Search Walmart / Search Target above, or import a supplier list in <b>Product Finder → Supplier lists &amp; CSV import</b>.'}</td></tr>`;
    } else {
      t.innerHTML = `<thead><tr><th>#</th><th>Store</th><th>Product · brand · size · variant</th><th class="num">Item price</th><th class="num">Shipping</th><th class="num">Tax</th><th>Pack</th><th class="num" title="Price × items needed for one Amazon unit, plus sales tax and shipping split over the quantity you buy">Delivered cost for 1 Amazon unit</th><th class="num">Profit · ROI</th><th>Stock</th><th class="num">Min order</th><th>Last price update</th><th>Match status</th><th></th></tr></thead><tbody>` +
        rows.map((x, i) => {
          const o = x.o;
          const matchTag = x.m.type === 'upc' ? '<span class="match match-upc">UPC match</span>' : x.m.type === 'asin' ? '<span class="match match-asin">ASIN match</span>' : '<span class="match match-title">Name only</span>';
          const costLines = [];
          if (x.ratio !== 1 && !x.noPrice) costLines.push(`${fmtRatio(x.ratio)} × ${money(o.price)} = ${money(x.base)} before tax and shipping`);
          if (o.taxPct && !x.noPrice) costLines.push(`+ ${o.taxPct}% sales tax`);
          if (o.shipping && !x.noPrice) costLines.push(`+ ${money(o.shipping)} shipping ÷ ${o.buyQty || 1}`);
          const taxAmt = !x.noPrice && o.taxPct ? round2(o.price * x.ratio * o.taxPct / 100) : 0;
          const ls = Core.retailerOfUrl(o.url);
          const openBtn = o.url ? (ls === 'Walmart' || ls === 'Target'
            ? `<a class="btn primary st-${ls.toLowerCase()}" target="_blank" rel="noopener noreferrer" href="${esc(o.url)}">Open at ${ls} ↗</a>`
            : `<a class="btn" target="_blank" rel="noopener noreferrer" href="${esc(o.url)}">${ls === 'UPCitemdb' ? `Open at ${esc(o.store)} ↗ <span class="small">(via upcitemdb.com)</span>` : `View at ${esc(ls || o.store)} ↗`}</a>`) : '';
          const searchBtn = !o.url && STORES.includes(o.store) && (p.upcList && p.upcList[0] || p.title) ? `<a class="btn ghost" target="_blank" rel="noopener noreferrer" href="${esc(Core.retailerSearch(o.store, (p.upcList && p.upcList[0]) || p.title))}">Search ${esc(o.store)} ↗</a>` : '';
          const profitCell = x.profit != null ? `<b class="${signCls(x.profit)}">${money(x.profit)}</b><span class="sub">ROI ${pctFmt(x.roi)}</span>${x.review ? '<span class="sub neg">recheck before buying</span>' : ''}` : x.noPrice ? '<span class="neg">Enter price</span>' : !o.confirmed ? '<span class="muted">Confirm the match first</span>' : x.r && !x.r.verdictReady ? `<span class="muted">Needs ${esc(x.r.missing.join(', '))}</span>` : '—';
          return `<tr${o.id ? ` data-oid="${esc(o.id)}"` : ''} class="${x.review ? 'review' : 'confirmed'}">
            <td class="rank">${x.rank || ''}</td>
            <td>${o.image ? `<img class="thumb offer-pic" src="${esc(o.image)}" alt="" referrerpolicy="no-referrer">` : ''}<b>${esc(o.store)}</b>${o.fromExtension ? '<span class="sub muted">via Edge extension</span>' : ''}${o.fromScan ? '<span class="sub muted">from your barcode scan</span>' : ''}${o.fromLink ? `<span class="sub muted">saved link${o.walmartId ? ' · item ' + esc(o.walmartId) : ''}</span>` : ''}${o.fromUpc ? `<span class="sub">${badge('upcitemdb')} lead</span>` : ''}${o.kind === 'csv' && o.store !== o.listName ? `<span class="sub">list: ${esc(o.listName)}</span>` : ''}<span class="sub">${matchTag}</span></td>
            <td class="detail">${esc(o.title || '—')}<span class="sub">${esc(o.brand || 'brand ?')} · ${o.size ? esc(o.size) + ' ' + srcBadge(o.sizeSrc) : 'size ?'} · ${esc(o.variant || 'variant —')}</span>${o.notes ? `<span class="sub">${esc(o.notes)}</span>` : ''}</td>
            <td class="num">${o.price == null
              ? `<span class="neg">Price not entered</span><form class="wprice" data-wprice="${esc(o.id)}"><input type="number" min="0" step="0.01" placeholder="$" aria-label="Item price" required><button type="submit">Save</button></form>`
              : `${money(o.price)} ${o.priceSrc === 'upcitemdb' ? badge('upcitemdb') : badge(o.kind === 'csv' ? 'csv' : o.priceSrc === 'page' ? 'page' : 'manual')}<span class="sub">per ${o.casePack ? 'unit (case of ' + o.casePack + ')' : 'listing'}</span>${o.priceSrc === 'upcitemdb' ? `<form class="wprice" data-wprice="${esc(o.id)}"><input type="number" min="0" step="0.01" placeholder="today $" aria-label="Today's price" required><button type="submit">Save</button></form>` : ''}`}</td>
            <td class="num">${o.kind === 'csv' ? '<span class="muted">in list price</span>' : money(o.shipping || 0)}${o.kind !== 'csv' && o.buyQty > 1 ? `<span class="sub">÷ ${o.buyQty}</span>` : ''}${o.kind !== 'csv' && o.offer && o.offer.shippingEntered === false ? '<span class="sub muted">not entered</span>' : ''}</td>
            <td class="num">${x.noPrice ? '—' : o.taxPct ? `${money(taxAmt)}<span class="sub">${o.taxPct}%</span>` : `${money(0)}<span class="sub">0% (Settings)</span>`}</td>
            <td><b>${o.packCount || '?'}</b> ${o.packCount ? srcBadge(o.packSrc) : ''}${p.packCount ? `<span class="sub">Amazon: ${p.packCount}</span>` : '<span class="sub neg">Amazon: ?</span>'}${x.ratio !== 1 && o.packCount ? `<span class="sub">buy ×${fmtRatio(x.ratio)}</span>` : ''}</td>
            <td class="num">${x.buyCost != null ? `<b>${money(x.buyCost)}</b>${costLines.map((c) => `<span class="cost-sub">${c}</span>`).join('')}` : '<span class="neg">—</span>'}</td>
            <td class="num">${profitCell}</td>
            <td>${o.stock ? esc(o.stock) : '<span class="unavail">Unavailable</span>'}</td>
            <td class="num">${x.minOrder != null ? `${money(x.minOrder)}<span class="sub">${esc(x.minOrderNote)}</span>` : '—'}</td>
            <td>${o.checkedAt ? `${esc(fmtTime(o.checkedAt))}<span class="sub">${esc(o.checkedVerb)} ${when(o.checkedAt)}</span>` : '<span class="muted">never</span>'}</td>
            <td>${o.confirmed ? `${badge('confirmed')}<span class="sub">by you${o.offer && o.offer.matchConfirmedAt ? ' ' + esc(fmtTime(o.offer.matchConfirmedAt)) : ''}</span>` : badge('review')}${x.issues.map((it) => `<span class="cost-sub">${esc(it.text)}</span>`).join('')}</td>
            <td><div class="acts">
              ${openBtn}${searchBtn}
              <button class="primary" data-wbuy="${i}" ${x.verified ? '' : `disabled title="${esc(!o.confirmed ? 'Confirm the match first (Check match…)' : 'Needs ' + ((x.r && x.r.missing.join(', ')) || 'the price'))}"`}>Add to Buy List</button>
              <button data-wmatch="${i}">Check match…</button>
              <button class="ghost" data-wdeal="${i}" ${x.noPrice ? 'disabled' : ''}>Use this cost</button>
              ${o.kind === 'manual' ? `<button class="ghost" data-wdel="${esc(o.id)}">Delete</button>` : ''}
            </div></td>
          </tr>`;
        }).join('') + '</tbody>';
    }
    t._rows = rows;
    $('#wtbSearch').innerHTML = rows.length && !rank ? '<span class="muted small"><b>No confirmed match yet.</b> Use the Search Walmart / Search Target buttons above, open the exact item, and paste its link.</span>' : '';
  }

  $('#wtbTable').addEventListener('submit', (e) => {
    const f = e.target.closest('form[data-wprice]');
    if (!f) return;
    e.preventDefault();
    const v = num(f.querySelector('input').value);
    const o = Store.offers.find((x) => x.id === f.dataset.wprice);
    if (!o || !(v >= 0)) return;
    o.price = v;
    o.checkedAt = nowIso();
    o.updatedAt = o.checkedAt;
    o.priceSrc = 'manual';
    Store.save('offers');
    renderWtb();
    A.showBanner(`Saved the ${esc(o.store)} price ${money(v)} (checked now).`);
  });
  $('#wtbTable').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const p = wtbProduct();
    const rows = $('#wtbTable')._rows || [];
    if ('wdel' in b.dataset) {
      const i = Store.offers.findIndex((o) => o.id === b.dataset.wdel);
      if (i >= 0 && confirm(`Delete the ${Store.offers[i].store} offer?`)) { Store.offers.splice(i, 1); Store.save('offers'); renderWtb(); }
      return;
    }
    const k = ['wbuy', 'wmatch', 'wdeal'].find((n) => n in b.dataset);
    const x = k && rows[+b.dataset[k]];
    if (!x || !p) return;
    if (k === 'wdeal') {
      A.openDealCheck(p.asin, x.ov);
      A.showBanner(`Using ${esc(x.o.store)}'s cost for one Amazon unit (${money(x.buyCost)}) in the calculator.`);
    } else if (k === 'wbuy') {
      const o = x.o;
      A.addToBuyList({
        asin: p.asin, supplier: supplierFromOffer(x),
        supplierPrice: { value: o.price, shipping: o.shipping || 0, taxPct: o.taxPct || 0, buyQty: o.buyQty || 1, src: o.kind === 'csv' ? 'csv' : 'manual', checkedAt: o.checkedAt },
      });
    } else if (k === 'wmatch') {
      if (x.o.kind === 'csv') matchRowDialog(p, x.o.list, x.o.row, x.m.type === 'title' ? x.issues[0].text : null, renderWtb);
      else matchOfferDialog(p, x.o.offer, renderWtb);
    }
  });
  $('#wtbSort').addEventListener('change', renderWtb);
  $('#wtbTitles').addEventListener('change', renderWtb);

  $('#offerForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const p = wtbProduct();
    if (!p) return A.showBanner('Check a product in Deal Check first.', 'error');
    const price = num($('#ofPrice').value);
    if (!(price >= 0)) return;
    const url = $('#ofUrl').value.trim();
    if (url && !safeUrl(url)) return A.showBanner('The product link must start with http:// or https://', 'error');
    const checked = $('#ofChecked').value ? new Date($('#ofChecked').value) : new Date();
    const taxIn = $('#ofTax').value.trim();
    const store = $('#ofStore').value.trim();
    Store.offers.push({
      id: 'O' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      asin: p.asin, upcs: p.upcList || [], title: p.title,
      store, url: url || null, price, shipping: num($('#ofShip').value) || 0,
      taxPct: taxIn === '' ? A.settings().taxPct || 0 : Math.max(0, num(taxIn) || 0),
      buyQty: Math.max(1, Math.round(num($('#ofBuyQty').value) || 1)),
      packCount: Math.max(1, Math.round(num($('#ofPack').value) || 1)), stock: $('#ofStock').value, qty: num($('#ofQty').value),
      brand: $('#ofBrand').value.trim() || null, size: $('#ofSize').value.trim() || null, variant: $('#ofVariant').value.trim() || null,
      checkedAt: isNaN(checked) ? nowIso() : checked.toISOString(), notes: $('#ofNotes').value.trim() || null, createdAt: nowIso(),
    });
    Store.save('offers');
    ['#ofUrl', '#ofPrice', '#ofShip', '#ofPack', '#ofQty', '#ofNotes', '#ofBuyQty', '#ofTax', '#ofBrand', '#ofSize', '#ofVariant'].forEach((s) => { $(s).value = ''; });
    $('#ofChecked').value = localInput(new Date());
    renderWtb();
    A.showBanner(`Saved the ${esc(store)} offer for ${esc(p.asin)}.`);
  });

  // ================= Check a match (Find Where to Buy and Scan Supplier List) =================
  // You compare both items, set both pack counts and confirm. The Amazon pack count is saved to the Amazon
  // details; the supplier pack count is saved with your decision.
  const MD = { p: null, side: null, onConfirm: null, onReject: null };
  function openMatch({ p, side, onConfirm, onReject }) {
    Object.assign(MD, { p, side, onConfirm, onReject });
    const kv = (k, v) => `<div class="kv">${k}: <b>${v ? esc(v) : '—'}</b></div>`;
    $('#mdAmazon').innerHTML = `<div class="ptitle">${esc(p.title || 'No title recorded')}</div>
      <div class="kv">ASIN <b>${esc(p.asin)}</b> · UPC <b>${esc((p.upcList || []).slice(0, 2).join(', ') || '—')}</b></div>` +
      kv('Brand', p.brand) + kv('Size', p.size) + kv('Variant', p.variant) + `<div class="kv">${amazonPriceLine(p)}</div>`;
    $('#mdSupplier').innerHTML = `<div class="ptitle">${esc(side.title || '—')}</div>
      <div class="kv">${esc(side.where || '')}${side.upc ? ' · UPC <b>' + esc(side.upc) + '</b>' : ''}${side.asin ? ' · ASIN <b>' + esc(side.asin) + '</b>' : ''}</div>` +
      kv('Brand', side.brand) + kv('Size', side.size) + kv('Variant', side.variant) +
      `<div class="kv">Price: <b>${side.unitCost != null ? money(side.unitCost) : '—'}</b> per supplier unit${side.casePack ? ` · case of ${side.casePack}` : ''}</div>`;
    const issues = Core.compareDetails(p, side).filter((i) => i.code !== 'pack');
    if (side.nameOnly) issues.unshift({ code: 'name', text: side.nameOnly });
    $('#mdIssues').innerHTML = issues.length
      ? `<div class="warn">${issues.map((i) => esc(i.text)).join('<br>')}</div>`
      : '<div class="match-box good">Brand, size and variant don’t conflict. Still compare them on both pages.</div>';
    $('#mdAmzPack').value = p.packCount || '';
    $('#mdSupPack').value = side.packCount || '';
    $('#mdConfirm').checked = false;
    $('#mdErr').textContent = '';
    $('#mdOpenAmazon').href = 'https://www.amazon.com/dp/' + p.asin;
    const su = safeUrl(side.url);
    const os = $('#mdOpenSupplier');
    if (su) { os.href = su; os.hidden = false; } else os.hidden = true;
    mdMath();
    $('#matchDialog').showModal();
  }
  function mdMath() {
    const ap = num($('#mdAmzPack').value);
    const sp = num($('#mdSupPack').value);
    const el = $('#mdMath');
    if (!(ap >= 1) || !(sp >= 1)) { el.innerHTML = '<span class="muted">Enter both pack counts to see the cost of one Amazon unit.</span>'; return; }
    const r = ap / sp;
    const c = MD.side && MD.side.unitCost;
    if (r < 1) el.innerHTML = `<span class="neg">The supplier ${sp}-pack is bigger than the Amazon ${ap}-pack — you'd have to split it.</span>`;
    else if (Math.abs(r - Math.round(r)) > 1e-9) el.innerHTML = `<span class="neg">An Amazon ${ap}-pack can't be made from whole ${sp}-packs.</span>`;
    else el.innerHTML = `One Amazon unit (${ap}-pack) = <b>${r}</b> supplier unit${r === 1 ? '' : 's'} (${sp}-pack)${c != null ? ` → ${r} × ${money(c)} = <b>${money(round2(c * r))}</b> before tax and shipping` : ''}.`;
  }
  ['#mdAmzPack', '#mdSupPack'].forEach((s) => $(s).addEventListener('input', mdMath));
  $('#mdCancel').addEventListener('click', () => $('#matchDialog').close());
  $('#mdReject').addEventListener('click', () => { $('#matchDialog').close(); if (MD.onReject) MD.onReject(); });
  $('#mdForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const ap = num($('#mdAmzPack').value);
    const sp = num($('#mdSupPack').value);
    const err = (m) => { $('#mdErr').textContent = m; };
    if (!(ap >= 1) || !(sp >= 1)) return err('Enter both pack counts (1 if it is a single item).');
    const r = ap / sp;
    if (r < 1 || Math.abs(r - Math.round(r)) > 1e-9) return err(`An Amazon ${ap}-pack can't be made from whole ${sp}-packs. If those counts are right, click Not a match.`);
    if (!$('#mdConfirm').checked) return err('Tick the box to confirm brand, size and variant match.');
    const p = MD.p;
    if (Math.round(ap) !== (p.packCount || null)) {
      const it = A.ensureItem(p.asin);
      it.packCount = Math.round(ap);
      it.fieldSrc = it.fieldSrc || {};
      it.fieldSrc.packCount = 'manual';
      it.updatedAt = nowIso();
      Store.save('amazon-items');
      A.refreshCurrentProduct();
    }
    $('#matchDialog').close();
    if (MD.onConfirm) MD.onConfirm(Math.round(sp));
    A.showBanner(`Match confirmed: Amazon ${Math.round(ap)}-pack = ${r} × supplier ${Math.round(sp)}-pack.`);
  });

  function matchRowDialog(p, list, row, nameOnly, done) {
    const key = list.id + ':' + row.n;
    const dec = Store.decisions[key];
    const side = Object.assign({}, Core.supplierSide(row, dec && dec.asin === p.asin ? dec : null), {
      title: row.title, upc: row.upc, asin: row.asin, url: row.url, unitCost: row.unitCost, casePack: row.casePack, where: `${list.name} row ${row.n}`, nameOnly,
    });
    openMatch({
      p, side,
      onConfirm: (sp) => { Store.decisions[key] = { asin: p.asin, supplierPack: sp, at: nowIso() }; Store.save('match-decisions'); if (done) done(); },
      onReject: () => { Store.decisions[key] = { reject: true, at: nowIso() }; Store.save('match-decisions'); if (done) done(); },
    });
  }
  function matchOfferDialog(p, f, done) {
    const side = {
      title: f.retailerTitle || f.title, brand: f.brand || f.retailerBrand, size: f.size, variant: f.variant, packCount: f.packCount,
      url: f.url, unitCost: f.price, where: f.store, upc: f.retailerUpc,
    };
    openMatch({
      p, side,
      onConfirm: (sp) => { f.packCount = sp; f.matchConfirmedAt = nowIso(); Store.save('offers'); if (done) done(); },
      onReject: () => {
        const i = Store.offers.indexOf(f);
        if (i >= 0 && confirm(`Delete the ${f.store} offer? You said it isn't the same product.`)) { Store.offers.splice(i, 1); Store.save('offers'); }
        if (done) done();
      },
    });
  }
  A.matchRowDialog = matchRowDialog;

  // ================= Offer sent from a Walmart/Target page (Edge extension) =================
  // Nothing is saved until you confirm. Fields the extension couldn't read arrive empty.
  const RV = { data: null, asin: null };
  const clip = (v, n) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null);

  function cleanOffer(d) {
    const price = typeof d.price === 'number' && d.price > 0 && d.price < 100000 ? round2(d.price) : null;
    const readAt = d.readAt && !isNaN(new Date(d.readAt)) ? new Date(d.readAt).toISOString() : nowIso();
    return {
      store: clip(d.store, 60), url: safeUrl(clip(d.url, 2000)), title: clip(d.title, 300), brand: clip(d.brand, 80),
      price, upc: d.upc ? Core.canonCode(String(d.upc)) : null, availability: clip(d.availability, 40), readAt,
      readError: clip(d.readError, 200),
    };
  }

  async function receiveOffer(raw) {
    await A.storeReady;
    const d = cleanOffer(raw || {});
    RV.data = d;
    const upcItem = d.upc ? Store.itemByCode(d.upc) : null;
    RV.asin = (upcItem && upcItem.asin) || A.research().current || W.asin || null;
    if (RV.asin && W.asin !== RV.asin) await A.openDealCheck(RV.asin);
    A.switchTab('wtb');
    // Prefill: only what the page showed. Blank = the extension couldn't read it.
    const packFromTitle = d.title ? Core.parsePack(d.title) : null;
    $('#rvStore').value = d.store || '';
    $('#rvUrl').value = d.url || '';
    $('#rvPrice').value = d.price != null ? d.price.toFixed(2) : '';
    $('#rvShip').value = '';
    $('#rvPack').value = packFromTitle || '';
    $('#rvStock').value = d.availability === 'In stock' || d.availability === 'Out of stock' || d.availability === 'Limited' ? d.availability : 'Unknown';
    $('#rvQty').value = '';
    $('#rvNotes').value = '';
    $('#rvConfirm').checked = false;
    $('#rvAddUpc').checked = false;
    $('#rvAsinOther').value = '';
    $('#rvErr').textContent = '';
    const tag = (sel, ok, okTxt, blankTxt) => { const el = $(sel); el.textContent = ok ? okTxt : blankTxt; el.className = 'fld-src' + (ok ? '' : ' blank'); };
    tag('#rvStoreSrc', d.store, 'Read from page', 'Couldn’t read — fill in');
    tag('#rvUrlSrc', d.url, 'Read from page', 'Couldn’t read — paste it');
    tag('#rvPriceSrc', d.price != null, 'Displayed price read from page — check it', 'Couldn’t read — type the price you see');
    tag('#rvPackSrc', packFromTitle, 'From the product name — check it', 'Not shown — enter how many items you get');
    tag('#rvStockSrc', d.availability, 'Read from page', 'Not read');
    $('#rvHead').textContent = `Review ${d.store || 'retailer'} offer`;
    $('#rvIntro').textContent = `Read from the ${d.store || 'retailer'} page ${fmtTime(d.readAt)}. Nothing is saved until you check it and click Save offer.` +
      (d.readError ? ' The extension couldn’t read this page, so only the store and link are filled in. Type the rest from the page.' : '');
    const ro = $('#rvOpenRetailer');
    if (d.url) { ro.href = d.url; ro.hidden = false; } else ro.hidden = true;
    rvFillSelect();
    rvRender();
    $('#offerDialog').showModal();
    (d.price == null ? $('#rvPrice') : !packFromTitle ? $('#rvPack') : $('#rvConfirm')).focus();
  }

  function rvFillSelect() {
    const d = RV.data;
    const upcItem = d.upc ? Store.itemByCode(d.upc) : null;
    const cur = A.research().current;
    const list = [...new Set([upcItem && upcItem.asin, RV.asin, cur, W.asin, ...A.research().recent].filter(Boolean))];
    const label = (asin) => {
      const p = A.productFor(asin);
      const tags = [asin === cur ? 'researching now' : '', upcItem && upcItem.asin === asin ? 'UPC matches' : ''].filter(Boolean);
      return `${asin} — ${(p && p.title ? p.title : 'no title yet').slice(0, 70)}${tags.length ? ' (' + tags.join(', ') + ')' : ''}`;
    };
    $('#rvAsinSel').innerHTML = (list.length ? '' : '<option value="">No Amazon product yet — type its ASIN →</option>') +
      list.map((a) => `<option value="${esc(a)}"${a === RV.asin ? ' selected' : ''}>${esc(label(a))}</option>`).join('');
  }

  function rvProduct() {
    if (!RV.asin) return null;
    return A.productFor(RV.asin) || Core.productFromItem({ asin: RV.asin, upcs: [], fieldSrc: {} }, null);
  }

  function rvRender() {
    const d = RV.data;
    if (!d) return;
    const p = rvProduct();
    const fs = (p && p.fieldSrc) || {};
    $('#rvRetailer').innerHTML = `
      <div class="ptitle">${d.title ? esc(d.title) : '<span class="muted">Product name not read</span>'}</div>
      <div class="kv">Store: <b>${esc(d.store || '—')}</b></div>
      <div class="kv">Brand: <b>${esc(d.brand || '—')}</b></div>
      <div class="kv">UPC: <b>${esc(d.upc || 'not shown')}</b></div>
      <div class="kv">Displayed price: <b>${d.price != null ? money(d.price) : 'not read'}</b> <span class="muted">read ${esc(A.ago(d.readAt))}</span></div>`;
    $('#rvAmazon').innerHTML = !p ? '<p class="muted">Pick the Amazon product, or type its ASIN. Use <b>Record Amazon price / details…</b> to add a new one.</p>' : `
      <div class="ptitle">${p.title ? esc(p.title) + ' ' + srcBadge(fs.title) : '<span class="muted">No title yet</span>'}</div>
      <div class="kv">ASIN <a href="https://www.amazon.com/dp/${esc(p.asin)}" target="_blank" rel="noopener noreferrer">${esc(p.asin)} ↗</a> · UPC <b>${esc((p.upcList || []).slice(0, 2).join(', ') || '—')}</b></div>
      <div class="kv">Brand: <b>${esc(p.brand || '—')}</b> · Size: <b>${esc(p.size || '—')}</b> · Pack count: <b>${p.packCount || '—'}</b> ${p.packCount ? srcBadge(fs.packCount) : ''}</div>
      <div class="kv">${amazonPriceLine(p)}</div>`;

    // Match hints
    const box = $('#rvMatch');
    const amzUpcs = (p && p.upcList ? p.upcList : []).map((x) => Core.canonCode(String(x))).filter(Boolean);
    let cls = '';
    let msg;
    if (!p) msg = 'Choose the Amazon product this offer is for.';
    else if (d.upc && amzUpcs.includes(d.upc)) { cls = 'good'; msg = `✓ UPC ${esc(d.upc)} matches the Amazon listing. Still check the pack count.`; }
    else if (d.upc && amzUpcs.length) { cls = 'bad'; msg = `UPC differs: retailer ${esc(d.upc)}, Amazon ${esc(amzUpcs.join(', '))}. This is probably a different product, size or pack.`; }
    else if (d.upc) msg = `Retailer UPC ${esc(d.upc)}. The Amazon listing has no UPC saved, so compare brand, size, flavor/color and count yourself.`;
    else msg = 'No UPC on the retailer page. Compare brand, size, flavor/color and count yourself.';
    if (p && d.title && p.title) msg += ` <span class="muted">Names are ${Math.round(Core.similarity(d.title, p.title) * 100)}% alike.</span>`;
    box.className = 'match-box' + (cls ? ' ' + cls : '');
    box.innerHTML = msg;

    const showUpc = Boolean(p && d.upc && !amzUpcs.length);
    $('#rvUpcWrap').hidden = !showUpc;
    if (showUpc) $('#rvAddUpcTxt').textContent = `Also save UPC ${d.upc} to Amazon listing ${p.asin}, so supplier lists match it`;
    rvCalc();
  }

  function rvValues() {
    return {
      store: $('#rvStore').value.trim(), url: $('#rvUrl').value.trim(), price: num($('#rvPrice').value), shipping: num($('#rvShip').value) || 0,
      pack: num($('#rvPack').value), stock: $('#rvStock').value, qty: num($('#rvQty').value), notes: $('#rvNotes').value.trim(),
    };
  }

  function rvCalc() {
    const p = rvProduct();
    const v = rvValues();
    const el = $('#rvCalc');
    const cell = (k, val, cls) => `<div><div class="k">${k}</div><div class="v ${cls || ''}">${val}</div></div>`;
    if (!p) { el.innerHTML = '<div class="wide muted">Choose the Amazon product to see profit and ROI.</div>'; return; }
    if (!(v.price > 0) || !(v.pack >= 1)) { el.innerHTML = '<div class="wide muted">Enter the price and the number of items in this listing to see profit and ROI.</div>'; return; }
    const s = A.settings();
    const c = offerCalc(p, { kind: 'manual', price: v.price, shipping: v.shipping, packCount: Math.round(v.pack), taxPct: s.taxPct || 0, buyQty: 1, checkedAt: nowIso(), ref: v.store || 'offer' });
    const r = c.r;
    const has = r && r.sell;
    const ratioTxt = c.ratio !== 1 ? `Buy ×${fmtRatio(c.ratio)} of this listing per Amazon unit (Amazon pack ${p.packCount}, this listing ${Math.round(v.pack)}).` : c.amzPackKnown ? '' : 'Amazon pack count unknown — set it with Record Amazon price / details so packs compare correctly.';
    let verdict = '';
    if (has && r.maxBuy) verdict = c.buyCost <= r.maxBuy.value ? `<span class="pos">Meets your target</span> — max buy cost ${money(r.maxBuy.value)}.` : `<span class="neg">Over your max buy cost of ${money(r.maxBuy.value)}</span> (target $${s.targetProfit} profit and ${s.targetRoi}% ROI).`;
    el.innerHTML = cell('Cost per Amazon unit', money(c.buyCost)) +
      cell('Total cost/unit', has ? money(r.model.costs) : '—') +
      cell('Amazon price', has ? `${money(r.sell.value)} ${badge(r.sell.src)}` : '—') +
      cell('Profit/unit', has ? money(r.now.profit) : '—', has ? signCls(r.now.profit) : '') +
      cell('ROI', has ? pctFmt(r.now.roi) : '—') +
      `<div class="wide">${has ? '' : '<span class="neg">No Amazon price yet.</span> Click <b>Record Amazon price / details…</b> and type the price you see on Amazon. '}${verdict} ${esc(ratioTxt)}${(s.taxPct || 0) > 0 ? ` <span class="muted">Includes ${s.taxPct}% sales tax.</span>` : ''}</div>`;
  }

  ['#rvPrice', '#rvShip', '#rvPack', '#rvStore'].forEach((sel) => $(sel).addEventListener('input', rvCalc));
  $('#rvAsinSel').addEventListener('change', () => { RV.asin = $('#rvAsinSel').value || null; $('#rvAsinOther').value = ''; rvRender(); });
  $('#rvAsinOther').addEventListener('input', () => {
    const a = Core.cleanAsin($('#rvAsinOther').value);
    if (a) { RV.asin = a; $('#rvAsinSel').value = ''; rvRender(); }
  });
  $('#rvEditAmazon').addEventListener('click', () => editItem(RV.asin ? { asin: RV.asin } : { upc: RV.data && RV.data.upc }, (it) => { RV.asin = it.asin; rvFillSelect(); rvRender(); }));
  $('#rvCancel').addEventListener('click', () => $('#offerDialog').close());
  $('#rvForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const d = RV.data;
    const v = rvValues();
    const err = (m) => { $('#rvErr').textContent = m; };
    if (!RV.asin) return err('Choose the Amazon product, or type its ASIN.');
    if (!v.store) return err('Enter the store name.');
    if (!(v.price > 0)) return err('Enter the price you see on the retailer page.');
    if (!(v.pack >= 1)) return err('Enter how many items you get in this listing (1 if it is a single item).');
    if (v.url && !safeUrl(v.url)) return err('The product link must start with http:// or https://');
    if (!$('#rvConfirm').checked) return err('Tick the box to confirm the price, pack count and product match.');
    const p = rvProduct();
    const now = nowIso();
    const priceFromPage = d.price != null && round2(v.price) === d.price;
    const offer = {
      id: 'O' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      asin: RV.asin, upcs: p && p.upcList ? p.upcList : [], title: p ? p.title : null,
      store: v.store, url: v.url || null, price: round2(v.price), shipping: v.shipping, packCount: Math.round(v.pack),
      stock: v.stock, qty: v.qty, notes: v.notes || null, taxPct: A.settings().taxPct || 0, buyQty: 1,
      checkedAt: priceFromPage ? d.readAt : now, createdAt: now, confirmedAt: now,
      source: 'extension', priceSrc: priceFromPage ? 'page' : 'manual',
      retailerTitle: d.title, retailerBrand: d.brand, retailerUpc: d.upc, pageReadAt: d.readAt,
    };
    Store.offers.push(offer);
    Store.save('offers');
    if (!$('#rvUpcWrap').hidden && $('#rvAddUpc').checked && d.upc) {
      const it = A.ensureItem(RV.asin);
      it.upcs = Core.uniqCodes([...(it.upcs || []), d.upc]);
      it.updatedAt = now;
      Store.save('amazon-items');
    }
    A.noteResearch(RV.asin);
    $('#offerDialog').close();
    if (W.asin !== RV.asin) await A.openDealCheck(RV.asin);
    renderWtb();
    A.switchTab('wtb');
    const rows = $('#wtbTable')._rows || [];
    const row = rows.find((x) => x.o.id === offer.id);
    const tr = $(`#wtbTable tr[data-oid="${offer.id}"]`);
    if (tr) { tr.classList.add('flash'); tr.scrollIntoView({ block: 'center' }); }
    if (row && row.r && row.r.sell) {
      A.showBanner(`Saved the ${esc(offer.store)} offer for ${esc(RV.asin)}: <b>${money(row.profit)}</b> profit per unit, <b>${pctFmt(row.roi)}</b> ROI (cost per Amazon unit ${money(row.buyCost)}). <button id="rvDealBtn">Open in Deal Check</button>`);
      $('#rvDealBtn').addEventListener('click', () => A.openDealCheck(offer.asin, row.ov));
    } else {
      A.showBanner(`Saved the ${esc(offer.store)} offer for ${esc(RV.asin)}. Record the Amazon price to see profit and ROI.`);
    }
  });

  // Open Find Where to Buy for an ASIN (or a UPC, which Deal Check links to an Amazon listing first).
  async function openWhereToBuy(id) {
    const asin = /^[A-Z0-9]{10}$/i.test(id || '') ? id.toUpperCase() : null;
    if (asin) { await A.openDealCheck(asin); A.switchTab('wtb'); return; }
    await A.checkDeal(id);
    if (W.asin) A.switchTab('wtb');
  }

  // The cost of a supplier-list row, with where it comes from and whether you confirmed the match,
  // so Deal Check shows the full breakdown and the right match status.
  function listBuyCost(list, row, buy, ratio, confirmed, dec) {
    return {
      value: buy, src: 'csv', at: row.checkedAt || list.importedAt, note: `${list.name} row ${row.n}${ratio !== 1 ? ` × ${fmtRatio(ratio)}` : ''}`,
      parts: { store: row.store || list.name, url: safeUrl(row.url), price: row.unitCost, shipping: 0, taxPct: 0, buyQty: 1, ratio, stock: row.stock || null, checkedAt: row.checkedAt || list.importedAt, priceSrc: 'csv', caseQty: row.casePack || 0, casePrice: row.casePrice || null, minUnits: 0, minDollars: 0, ref: `${list.name} row ${row.n}` },
      // Only a confirmed match travels: an unconfirmed row keeps Deal Check's own “I checked it” box.
      match: !confirmed ? undefined : { confirmed: true, by: 'you', at: (dec && dec.at) || null, ref: `${list.name} row ${row.n}`, store: row.store || list.name, url: safeUrl(row.url) },
    };
  }

  // ================= Product Finder =================
  const F = { rows: [], sort: { key: 'profit', dir: -1 }, dirty: true };

  function buildFinder() {
    const rows = [];
    for (const list of Store.lists) {
      for (const row of list.rows) {
        const item = (row.asin && Store.items[row.asin]) || (row.upc && Store.itemByCode(row.upc)) || null;
        const asin = item ? item.asin : row.asin || null;
        const p = asin ? A.productFor(asin) : null;
        const ratio = Core.packRatio(p && p.packCount, row.packCount);
        // A row without a cost stays without one: never counted as $0.
        const buy = row.unitCost != null && isFinite(row.unitCost) ? round2(row.unitCost * ratio) : null;
        const ov = A.freshOverrides();
        const dec = Store.decisions[list.id + ':' + row.n];
        const matchStatus = dec && dec.reject ? 'notmatch' : dec && asin && dec.asin === asin ? 'confirmed' : asin ? 'review' : 'notfound';
        if (buy != null) ov.buyCost = listBuyCost(list, row, buy, ratio, matchStatus === 'confirmed', dec);
        if (row.sell && !(p && Core.amazonPrice(p))) { ov.sellRef = 'manual'; ov.sellManual = { value: row.sell, src: 'csv', note: `${list.name} row ${row.n}` }; }
        const r = A.resolve(p, ov);
        const okL = matchStatus === 'confirmed' && r.verdictReady && r.sell && r.sell.src !== 'csv';
        rows.push({
          kind: 'list', source: list.name, store: row.store || list.name, matchStatus, stock: row.stock || null, title: (p && p.title) || row.title, brand: (p && p.brand) || row.brand, size: (p && p.size) || row.size,
          pack: p && p.packCount, rowPack: row.packCount, asin, upc: row.upc, category: (p && p.rootCategory) || row.category || '',
          buy, buyAt: row.checkedAt || list.importedAt, buyVerb: row.checkedAt ? 'price date' : 'imported', ratio, p, r, ov, row, list,
          sell: r.sell ? r.sell.value : null, profit: okL ? r.now.profit : null, roi: okL ? r.now.roi : null,
          maxBuy: r.maxBuy ? r.maxBuy.value : null, feeMissing: r.mode === 'FBA' && Boolean(r.fee.missing),
        });
      }
    }
    if (A.retailFinderRows) rows.push(...A.retailFinderRows());
    A.savedList().forEach((s) => {
      const p = s.product;
      const mm = p && p.asin && Store.items[p.asin] && Store.items[p.asin].manualMatch;
      const sbc = s.ov && s.ov.buyCost;
      const confirmedS = Boolean(mm || (sbc && sbc.match && sbc.match.confirmed));
      const r = A.resolve(p, Object.assign({}, s.ov, { needMatch: Boolean(p && p.asin && !confirmedS) }));
      rows.push({
        kind: 'saved', source: 'Saved', store: (sbc && sbc.match && sbc.match.store) || 'Saved', matchStatus: confirmedS ? 'confirmed' : 'review', title: p ? p.title : 'Manual calculation', brand: p && p.brand, size: p && p.size, pack: p && p.packCount,
        asin: p ? p.asin : null, upc: p && p.upcList ? p.upcList[0] : null, category: (p && p.rootCategory) || '',
        buy: r.buyCost ? r.buyCost.value : null, buySrc: r.buyCost ? r.buyCost.src : null, buyAt: s.savedAt, buyVerb: 'saved', ratio: 1, p, r, ov: s.ov, saved: s,
        sell: r.sell ? r.sell.value : null, profit: r.verdictReady ? r.now.profit : null, roi: r.verdictReady ? r.now.roi : null,
        maxBuy: r.maxBuy ? r.maxBuy.value : null, feeMissing: r.mode === 'FBA' && Boolean(r.fee.missing),
      });
    });
    // Amazon products you checked in Deal Check that have no supplier, retailer offer or saved
    // calculation yet: listed so you can see their recorded price and what's still missing (a cost).
    const seen = new Set(rows.map((x) => x.asin).filter(Boolean));
    Object.keys(Store.items || {}).forEach((asin) => {
      if (seen.has(asin)) return;
      const it = Store.items[asin];
      const p = A.productFor(asin);
      const r = A.resolve(p, A.freshOverrides());
      rows.push({
        kind: 'checked', source: 'Checked in Deal Check', store: 'No source yet', matchStatus: it && it.manualMatch ? 'confirmed' : 'review',
        title: p && p.title, brand: p && p.brand, size: p && p.size, pack: p && p.packCount, asin,
        upc: (p && p.upcList && p.upcList[0]) || (it && it.upcs && it.upcs[0]) || null, category: (p && p.rootCategory) || '',
        buy: null, buyAt: null, buyVerb: '', ratio: 1, p, r, ov: null,
        sell: r.sell ? r.sell.value : null, profit: null, roi: null, maxBuy: r.maxBuy ? r.maxBuy.value : null,
        feeMissing: r.mode === 'FBA' && Boolean(r.fee.missing),
      });
    });
    F.rows = rows;
    F.dirty = false;
    // Filter dropdowns
    const cats = [...new Set(rows.map((x) => x.category).filter(Boolean))].sort();
    const fc = $('#fcat'); const cur = fc.value;
    fc.innerHTML = '<option value="">All categories</option>' + cats.map((c) => `<option ${c === cur ? 'selected' : ''}>${esc(c)}</option>`).join('');
    const fs = $('#fsrc'); const curS = fs.value;
    const srcs = [...new Set(rows.map((x) => x.store || x.source).filter(Boolean))].sort();
    fs.innerHTML = '<option value="">All stores &amp; suppliers</option>' + srcs.map((c) => `<option ${c === curS ? 'selected' : ''}>${esc(c)}</option>`).join('');
  }

  function filteredFinder() {
    const q = $('#fq').value.trim().toLowerCase();
    const cat = $('#fcat').value;
    const src = $('#fsrc').value;
    const pmin = num($('#fpmin').value), pmax = num($('#fpmax').value);
    const minP = num($('#fprofit').value), minR = num($('#froi').value);
    const hasPrice = $('#fhasPrice').checked, meets = $('#fmeets').checked;
    const fresh = $('#ffresh').value, psrc = $('#fpsrc').value;
    const fmatch = $('#fmatch').value, cmax = num($('#fcmax').value);
    const fstatus = $('#fstatus').value, fmissing = $('#fmissing').value;
    const s = A.settings();
    return F.rows.filter((x) => {
      const a = assessRow(x);
      if (fstatus === 'ranked' && a.tier !== 'ranked') return false;
      if (fstatus === 'meets' && !a.meetsTarget) return false;
      if ((fstatus === 'review' || fstatus === 'missing' || fstatus === 'notmatch') && a.tier !== fstatus) return false;
      if (fstatus === 'recheck' && !a.warnings.length) return false;
      if (fmissing === 'any' && !a.missing.length) return false;
      if (fmissing === 'match' && !a.review.some((t) => t.startsWith('Amazon match'))) return false;
      if (fmissing && !['any', 'match'].includes(fmissing) && !a.missing.some((t) => t.startsWith(fmissing))) return false;
      if (fresh) {
        const st = rowStale(x);
        if (fresh === 'fresh' && (st.amz || st.buy || x.sell == null)) return false;
        if (fresh === 'stale' && !(st.amz || st.buy)) return false;
      }
      if (psrc && (psrc === 'none' ? x.r.sell : !(x.r.sell && x.r.sell.src === psrc))) return false;
      if (q && ![x.title, x.brand, x.asin, x.upc, x.source].some((v) => v && String(v).toLowerCase().includes(q))) return false;
      if (cat && x.category !== cat) return false;
      if (src && (x.store || x.source) !== src) return false;
      if (fmatch && x.matchStatus !== fmatch) return false;
      if (cmax != null && !(x.buy != null && x.buy <= cmax)) return false;
      if (hasPrice && x.sell == null) return false;
      if (pmin != null && !(x.sell >= pmin)) return false;
      if (pmax != null && !(x.sell <= pmax)) return false;
      if (minP != null && !(x.profit >= minP)) return false;
      if (minR != null && !(x.roi != null && x.roi * 100 >= minR)) return false;
      if (meets && !(x.profit != null && !x.feeMissing && x.profit >= s.targetProfit && x.roi * 100 >= s.targetRoi)) return false;
      return true;
    });
  }

  // Is either price older than your "recheck" setting?
  function rowStale(x) {
    const lim = A.settings().staleDays || 7;
    const sell = x.r.sell;
    const amzAt = sell ? (sell.src === 'keepa' ? x.p && x.p.keepaLastUpdate : sell.at) : null;
    return { amz: Boolean(sell) && sell.src !== 'csv' && Core.isStale(amzAt, lim), buy: x.buy != null && Core.isStale(x.buyAt, lim), amzAt };
  }

  // Ranking for one row: see Core.finderAssess. Uses only recorded values; demand only from Keepa.
  function sellOf(x) {
    const sell = x.r && x.r.sell;
    if (!sell) return null;
    return { value: sell.value, src: sell.src, at: sell.src === 'keepa' ? x.p && x.p.keepaLastUpdate : sell.at };
  }
  function demandOf(p) {
    if (!p || p.manualOnly) return null;
    const rank = p.salesRank && p.salesRank.value != null ? p.salesRank.value : null;
    return rank != null || p.monthlySold ? { rank, monthly: p.monthlySold || null, at: p.keepaLastUpdate } : null;
  }
  function assessRow(x) {
    const s = A.settings();
    return Core.finderAssess({
      matchStatus: x.matchStatus, asin: x.asin, sell: sellOf(x), buy: x.buy, buyAt: x.buyAt,
      feeMissing: x.feeMissing, profit: x.profit, roi: x.roi, demand: demandOf(x.p),
    }, { targetProfit: s.targetProfit, targetRoi: s.targetRoi, staleDays: s.staleDays, now: Date.now() });
  }
  // A real profit from real prices when only the match check is left: shown as "if confirmed", never ranked.
  function potentialOf(x, a) {
    const sell = x.r && x.r.sell;
    if (a.tier !== 'review' || !sell || sell.src === 'csv' || x.buy == null || x.feeMissing || !x.r.now) return null;
    return x.r.now.profit;
  }

  const FSORT = {
    best: null, // groups first (see Core.finderGroup), then profit
    profit: (x) => x.profit, roi: (x) => x.roi, cost: (x) => (x.buy == null ? null : -x.buy),
    sell: (x) => x.sell, checked: (x) => { const s = sellOf(x); return s && s.at ? Date.parse(s.at) : null; },
    title: (x) => (x.title || '').toLowerCase(),
  };

  function renderFinder() {
    if (F.dirty) buildFinder();
    const all = F.rows.map((x) => Object.assign(x, { a: assessRow(x) }));
    const list = filteredFinder();
    const sortKey = $('#fsort').value || 'best';
    const by = (fn, dir) => (p, q) => {
      const va = fn(p), vb = fn(q);
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      return (va > vb ? 1 : va < vb ? -1 : 0) * dir;
    };
    if (sortKey === 'best') {
      const pot = (x) => (x.a.tier === 'ranked' ? x.profit : x.a.tier === 'review' ? potentialOf(x, x.a) : -x.a.missing.length);
      list.sort((p, q) => Core.finderGroup(p.a) - Core.finderGroup(q.a) || by(pot, -1)(p, q) || by(FSORT.roi, -1)(p, q));
    } else list.sort(by(FSORT[sortKey], sortKey === 'title' ? 1 : -1));

    // Summary: one chip per group, click to filter.
    const n = (f) => all.filter(f).length;
    const counts = {
      ranked: n((x) => x.a.tier === 'ranked'), meets: n((x) => x.a.meetsTarget), review: n((x) => x.a.tier === 'review'),
      missing: n((x) => x.a.tier === 'missing'), recheck: n((x) => x.a.warnings.length), notmatch: n((x) => x.a.tier === 'notmatch'),
    };
    const cur = $('#fstatus').value;
    const chip = (key, label, cls) => `<button type="button" class="stat ${cls || ''} ${cur === key ? 'active' : ''}" data-fstatus="${key}"><b>${counts[key].toLocaleString()}</b><span>${label}</span></button>`;
    const one = (key, a, b) => (counts[key] === 1 ? a : b);
    $('#finderSummary').innerHTML = F.rows.length ? chip('ranked', one('ranked', 'ranked deal', 'ranked deals'), 'good') + chip('meets', one('meets', 'meets your target', 'meet your target'), 'good') +
      chip('review', one('review', 'needs review', 'need review'), 'flag') + chip('missing', 'missing data', 'flag') + chip('recheck', one('recheck', 'price to recheck', 'prices to recheck'), 'flag') +
      (counts.notmatch ? chip('notmatch', 'not a match') : '') : '';

    const kinds = { list: n((x) => x.kind === 'list'), retail: n((x) => x.kind === 'retail'), saved: n((x) => x.kind === 'saved'), checked: n((x) => x.kind === 'checked') };
    const k = A.canKeepa();
    $('#finderCount').textContent = `${list.length.toLocaleString()} of ${F.rows.length.toLocaleString()} products`;
    $('#finderSources').innerHTML = `From ${kinds.list.toLocaleString()} supplier-list row${kinds.list === 1 ? '' : 's'}, ${kinds.retail} retailer product${kinds.retail === 1 ? '' : 's'}, ${kinds.saved} saved calculation${kinds.saved === 1 ? '' : 's'} and ${kinds.checked} checked product${kinds.checked === 1 ? '' : 's'} with no source yet. ` +
      (k ? 'Demand from Keepa where looked up.' : '<b>Demand: data unavailable</b> without a connected data source — DealShelf never estimates sales.');
    const missingKeepa = F.rows.filter((x) => x.kind === 'list' && (x.asin || x.upc) && !(x.p && !x.p.manualOnly)).length;
    const kb = $('#finderKeepa');
    kb.hidden = !(k && missingKeepa);
    kb.textContent = `Look up ${missingKeepa} on Keepa`;

    const t = $('#finderTable');
    if (!F.rows.length) {
      t.innerHTML = `<tbody><tr><td class="empty-cell"><div class="empty"><b>No products to rank yet</b>
        <p>Product Finder ranks products from your own data: imported supplier lists, retailer products you sent from Walmart or Target, and calculations saved in Deal Check.</p>
        <div class="row center"><button type="button" class="primary" data-goto="import">Import a supplier CSV</button><button type="button" data-goto="single">Check a deal</button></div></div></td></tr></tbody>`;
      return;
    }
    if (!list.length) {
      t.innerHTML = '<tbody><tr><td class="empty-cell"><div class="empty"><b>No products match these filters</b><p>Clear a filter or pick another status above.</p><div class="row center"><button type="button" data-freset>Clear filters</button></div></div></td></tr></tbody>';
      return;
    }
    const shown = list.slice(0, 300);
    let rank = 0;
    const head = ['#', 'Product', 'Amazon price', 'Source cost', 'Est. Amazon fees', 'Profit · ROI', 'Demand', 'Status · why', ''];
    t.innerHTML = `<thead><tr>${head.map((h, i) => `<th class="${[2, 3, 4, 5].includes(i) ? 'num' : ''}">${h}</th>`).join('')}</tr></thead><tbody>` +
      shown.map((x) => {
        const a = x.a;
        const i = F.rows.indexOf(x);
        const showRank = sortKey === 'best' && a.tier === 'ranked' && x.profit > 0;
        if (showRank) rank++;
        const sell = sellOf(x);
        const p = x.p;
        const ri = x.kind === 'retail' ? (Store.retail || []).find((r) => r.id === x.retailId) : null;
        const picSrc = (p && p.image) || (ri && Core.safeImage(ri.image)) || (x.asin && Store.items[x.asin] && Store.items[x.asin].image) || null;
        const img = picSrc ? `<img class="thumb" src="${esc(picSrc)}" alt="" referrerpolicy="no-referrer">` : '<span class="thumb noimg" title="No picture recorded">No image</span>';
        const amz = x.asin ? `<a href="https://www.amazon.com/dp/${esc(x.asin)}" target="_blank" rel="noopener noreferrer">${esc(x.asin)} ↗</a>` : '<span class="missing-txt">No Amazon listing linked</span>';
        const product = `<div class="prod-cell">${img}<span class="t"><span class="pname">${esc(x.title || 'No title recorded')}</span>
          <span class="sub">${esc([x.brand, x.size, x.pack ? 'pack ' + x.pack : x.rowPack ? 'pack ' + x.rowPack : ''].filter(Boolean).join(' · '))}</span>
          <span class="sub">${amz}${x.upc ? ' · UPC ' + esc(x.upc) : ''}${x.category ? ' · ' + esc(x.category) : ''}</span></span></div>`;
        const sellCell = sell
          ? `<b>${money(sell.value)}</b><span class="sub">${badge(sell.src)} ${sell.at ? when(sell.at) : 'date unknown'}</span>`
          : '<span class="missing-txt">Missing</span>';
        const buyCell = x.buy != null
          ? `<b>${money(x.buy)}</b><span class="sub">${x.kind === 'list' ? badge('csv') : x.buySrc ? badge(x.buySrc) : ''} ${when(x.buyAt)}</span><span class="sub">${esc(x.store || x.source)}${x.ratio !== 1 ? ` · ×${fmtRatio(x.ratio)}` : ''}</span>`
          : '<span class="missing-txt">Missing</span>';
        const now = x.r && x.r.now;
        const feeCell = x.feeMissing ? '<span class="missing-txt">FBA fee missing</span>'
          : now ? `<b>${money(now.fees)}</b><span class="sub">referral ${money(now.referral)} · ${x.r.mode === 'FBA' ? 'FBA' : 'FBM ship'} ${money(now.fulfillment)} ${x.r.mode === 'FBA' ? badge(x.r.fee.src) : ''}</span>`
          : '<span class="muted small">needs Amazon price</span>';
        const pot = potentialOf(x, a);
        const profitCell = x.profit != null
          ? `<b class="${signCls(x.profit)}">${money(x.profit)}</b><span class="sub">ROI ${pctFmt(x.roi)}</span>`
          : pot != null ? `<span class="muted">${money(pot)}</span><span class="sub">if you confirm the match</span>` : '<span class="muted">—</span>';
        const d = demandOf(p);
        const demandCell = d ? `${d.rank != null ? '#' + d.rank.toLocaleString() : ''}${d.rank != null && d.monthly ? '<br>' : ''}${d.monthly ? d.monthly.toLocaleString() + '+/mo' : ''}<span class="sub">${badge('keepa')} ${when(d.at)}</span>` : '<span class="unavail">Data unavailable</span>';
        const cls = { ranked: a.meetsTarget ? 'st-good' : x.profit > 0 ? 'st-ok' : 'st-bad', review: 'st-review', missing: 'st-missing', notmatch: 'st-bad' }[a.tier];
        const why = a.tier === 'ranked' ? a.reasons.map((r) => `<li>${esc(r)}</li>`).join('')
          : a.tier === 'missing' ? `<li class="need">Missing: ${esc(a.missing.join(', '))}</li>${a.review.map((r) => `<li class="need">${esc(r)}</li>`).join('')}`
          : a.review.map((r) => `<li class="need">${esc(r)}</li>`).join('');
        const el = x.asin ? A.eligibility(x.asin) : null;
        const eligLi = a.tier === 'ranked' && el && el.code !== 'eligible' ? `<li class="${el.code === 'restricted' ? 'need' : 'warn-li'}">Selling eligibility: ${esc(el.code === 'restricted' ? 'Restricted in Seller Central' : 'Not checked')}</li>` : '';
        const statusCell = `<span class="status ${cls}">${esc(a.status)}</span><ul class="why">${why}${eligLi}${a.warnings.map((w) => `<li class="warn-li">${esc(w)}</li>`).join('')}</ul>`;
        const acts = [];
        const onList = x.asin && Store.buyList.some((e) => e.asin === x.asin);
        // The highlighted button is the next step: link the listing, verify it, or (once every number is in) add it to the Buy List.
        const main = a.canBuy && !onList ? 'buy' : !x.asin && x.kind !== 'retail' ? 'link' : x.kind === 'retail' && a.tier !== 'ranked' ? 'verify' : 'deal';
        if (x.asin) acts.push(`<button type="button" class="${main === 'deal' ? 'primary' : ''}" data-fdeal="${i}">${a.tier === 'ranked' ? 'Open in Deal Check' : 'Review in Deal Check'}</button>`);
        if (x.kind === 'retail') acts.push(`<button type="button" class="${main === 'verify' ? 'primary' : ''}" data-fix="open" data-id="${esc(x.retailId)}">Verification</button>`);
        if (!x.asin && x.kind !== 'retail') acts.push(`<button type="button" class="primary" data-flink="${i}">Link to Amazon</button>`);
        if (a.canBuy) acts.push(`<button type="button" class="${main === 'buy' ? 'primary' : ''}" data-fbuy="${i}">${onList ? 'Update on Buy List' : 'Add to Buy List'}</button>`);
        if (x.kind !== 'retail' && (x.asin || x.upc)) acts.push(`<button type="button" class="ghost" data-fwtb="${i}">Where to buy</button>`);
        return `<tr class="${a.tier === 'notmatch' ? 'dim' : ''}">
          <td class="rank" data-label="Rank">${showRank ? rank : ''}</td>
          <td data-label="Product">${product}</td>
          <td class="num" data-label="Amazon price">${sellCell}</td>
          <td class="num" data-label="Source cost">${buyCell}</td>
          <td class="num" data-label="Est. fees">${feeCell}</td>
          <td class="num" data-label="Profit · ROI">${profitCell}</td>
          <td data-label="Demand">${demandCell}</td>
          <td data-label="Status">${statusCell}</td>
          <td class="acts" data-label="">${acts.join('')}</td>
        </tr>`;
      }).join('') + '</tbody>' +
      (list.length > shown.length ? `<tfoot><tr><td colspan="${head.length}" class="muted">Showing the first 300 of ${list.length.toLocaleString()} — narrow the filters.</td></tr></tfoot>` : '');
  }

  // Add a ranked (verified) deal to the Buy List, with the supplier details it came from.
  function finderToBuyList(x) {
    if (!assessRow(x).canBuy) return A.showBanner('Only ranked deals go on the Buy List: confirm the Amazon match and record every number first.', 'error');
    if (x.kind === 'retail') return A.retailAddToBuy && A.retailAddToBuy(x.retailId);
    if (x.kind === 'list') {
      const row = x.row;
      const dec = Store.decisions[x.list.id + ':' + row.n];
      return A.addToBuyList({
        asin: x.asin,
        supplier: {
          kind: 'csv', store: row.store || x.list.name, url: safeUrl(row.url), title: row.title, brand: row.brand, size: row.size, variant: row.variant,
          packCount: (dec && dec.supplierPack) || row.packCount || null, caseQty: row.casePack || null, casePrice: row.casePrice != null ? row.casePrice : null,
          listName: x.list.name, listId: x.list.id, rowN: row.n, matchConfirmed: true, matchIssues: [],
        },
        supplierPrice: { value: row.unitCost, shipping: 0, taxPct: 0, buyQty: 1, src: 'csv', checkedAt: row.checkedAt || x.list.importedAt },
      });
    }
    const bc = x.ov && x.ov.buyCost;
    return A.addToBuyList({
      asin: x.asin,
      supplier: { kind: 'manual', perAmazonUnit: true, store: bc && bc.match && bc.match.store ? bc.match.store : 'Saved calculation', url: bc && bc.match ? bc.match.url || null : null, title: (bc && bc.note) || null, matchConfirmed: true },
      supplierPrice: { value: x.buy, src: x.buySrc || 'manual', checkedAt: x.buyAt, buyQty: 1 },
    });
  }

  $('#finderSummary').addEventListener('click', (e) => {
    const b = e.target.closest('[data-fstatus]');
    if (!b) return;
    $('#fstatus').value = $('#fstatus').value === b.dataset.fstatus ? '' : b.dataset.fstatus;
    renderFinder();
  });
  $('#finderTable').addEventListener('click', (e) => {
    if (e.target.closest('[data-freset]')) return resetFinderFilters();
    const g = e.target.closest('[data-goto]');
    if (g) return A.switchTab(g.dataset.goto);
    const d = e.target.closest('[data-fdeal]'), w = e.target.closest('[data-fwtb]'), l = e.target.closest('[data-flink]'), b = e.target.closest('[data-fbuy]');
    const el = d || w || l || b;
    const x = el && F.rows[+el.dataset[d ? 'fdeal' : w ? 'fwtb' : l ? 'flink' : 'fbuy']];
    if (!x) return;
    if (d) A.openDealCheck(x.asin, x.ov);
    else if (w) openWhereToBuy(x.asin || x.upc || '');
    else if (b) finderToBuyList(x);
    else if (l) editItem({ upc: x.upc, title: x.title, brand: x.brand, size: x.size, packCount: x.rowPack, category: x.category }, () => { F.dirty = true; renderFinder(); });
  });
  function resetFinderFilters() {
    ['#fq', '#fpmin', '#fpmax', '#fprofit', '#froi', '#fcmax'].forEach((s) => { $(s).value = ''; });
    ['#fcat', '#fsrc', '#ffresh', '#fpsrc', '#fmatch', '#fstatus', '#fmissing'].forEach((s) => { $(s).value = ''; });
    ['#fhasPrice', '#fmeets'].forEach((s) => { $(s).checked = false; });
    renderFinder();
  }
  $('#finderReset').addEventListener('click', resetFinderFilters);
  ['#fq', '#fpmin', '#fpmax', '#fprofit', '#froi', '#fcmax'].forEach((s) => $(s).addEventListener('input', renderFinder));
  ['#fcat', '#fsrc', '#fhasPrice', '#fmeets', '#ffresh', '#fpsrc', '#fmatch', '#fstatus', '#fmissing', '#fsort'].forEach((s) => $(s).addEventListener('change', renderFinder));

  $('#finderKeepa').addEventListener('click', async () => {
    const need = F.rows.filter((x) => x.kind === 'list' && (x.asin || x.upc) && !(x.p && !x.p.manualOnly));
    const asins = [...new Set(need.filter((x) => x.asin).map((x) => x.asin))];
    const codes = [...new Set(need.filter((x) => !x.asin && x.upc).map((x) => x.upc))];
    const per = 1 + (A.settings().buybox ? 2 : 0);
    const est = (asins.length + codes.length) * per;
    if (!confirm(`Look up ${asins.length + codes.length} products on Keepa? This uses about ${est} tokens.`)) return;
    const btn = $('#finderKeepa');
    btn.disabled = true;
    const batches = [];
    for (let i = 0; i < asins.length; i += 100) batches.push({ asins: asins.slice(i, i + 100).join(',') });
    for (let i = 0; i < codes.length; i += 100) batches.push({ codes: codes.slice(i, i + 100).join(',') });
    let done = 0;
    try {
      for (const b of batches) {
        btn.textContent = `Looking up… ${done}/${asins.length + codes.length}`;
        const res = await A.fetchProducts(b);
        for (const p of res.products) if (p.found) { A.productCache.set(p.asin, p); Store.upsertFromKeepa(p); }
        done += (b.asins || b.codes).split(',').length;
      }
    } catch (e) {
      A.showBanner('Keepa stopped: ' + esc(e.message) + ` (${done} looked up). Try again when tokens refill.`, 'error');
    }
    btn.disabled = false;
    F.dirty = true;
    renderFinder();
  });

  $('#finderExport').addEventListener('click', () => {
    const cols = ['status', 'why_or_missing', 'est_amazon_fees', 'source', 'store', 'amazon_match', 'stock', 'title', 'brand', 'size', 'pack_count', 'asin', 'upc', 'category', 'buy_cost', 'buy_cost_source', 'buy_cost_date', 'amazon_price', 'amazon_price_source', 'amazon_price_checked', 'profit', 'roi_pct', 'max_buy_cost', 'flags', 'sales_rank', 'bought_per_month', 'new_offers', 'keepa_checked'];
    // Quote for CSV and stop spreadsheet apps from treating text as a formula.
    const q = (v) => {
      let s = v == null ? '' : String(v);
      if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s;
      return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    const lines = [cols.join(',')];
    for (const x of filteredFinder()) {
      const s = x.r.sell;
      const p = x.p && !x.p.manualOnly ? x.p : null;
      const a = assessRow(x);
      lines.push([a.status, (a.tier === 'ranked' ? a.reasons : a.missing.map((m) => 'Missing: ' + m).concat(a.review)).concat(a.warnings).join(' | '),
        x.r && x.r.now && !x.feeMissing ? x.r.now.fees : '', x.source, x.store || x.source, Core.MATCH_STATUS[x.matchStatus] || '', x.stock || '', x.title, x.brand, x.size, x.pack || x.rowPack, x.asin, x.upc, x.category, x.buy, x.kind === 'list' ? 'CSV' : x.buySrc, x.buyAt,
        s ? s.value : '', s ? s.src : '', s ? (s.src === 'keepa' ? p && p.keepaLastUpdate : s.at) : '', x.profit, x.roi != null ? (x.roi * 100).toFixed(1) : '', x.maxBuy,
        [x.sell == null ? 'Amazon price missing' : '', x.feeMissing ? 'FBA fee missing' : '', !x.asin ? 'not linked to an Amazon product' : '', x.matchStatus !== 'confirmed' ? 'match not confirmed' : '', x.buy == null ? 'buy cost missing' : ''].filter(Boolean).join(' | '),
        p && p.salesRank ? p.salesRank.value : 'Data unavailable', p && p.monthlySold ? p.monthlySold : 'Data unavailable', p && p.offerCountNew != null ? p.offerCountNew : 'Data unavailable', p ? p.keepaLastUpdate : ''].map(q).join(','));
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([lines.join('\r\n')], { type: 'text/csv' }));
    a.download = 'product-finder.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  });

  // ================= Scan Supplier List =================
  // Matches a saved supplier list to your saved Amazon products and prices each row with the same
  // calculator as Deal Check (A.resolve). No Keepa or extension needed: it uses what's already recorded.
  const SC = { listId: null, rows: [], ran: false, list: null, supEdit: new Set() };
  const loadJ = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch { return d; } };
  const saveJ = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { A.showBanner('Could not save in this browser: ' + esc(e.message), 'error'); } };
  const decKey = (list, row) => list.id + ':' + row.n;
  const floor2 = (n) => Math.floor(n * 100 + 1e-6) / 100;
  const MATCH_TAG = {
    'asin+upc': ['ASIN + UPC match', 'match-upc'], asin: ['ASIN match', 'match-asin'], upc: ['UPC match', 'match-upc'],
    name: ['Name only — check', 'match-name'], confirmed: ['Checked by you', 'match-confirmed'],
  };

  function dateText(at) {
    const d = at ? new Date(at) : null;
    return d && !isNaN(d) ? d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : 'unknown date';
  }

  function scanProducts() {
    const asins = new Set([...Object.keys(Store.items), ...A.productCache.keys()]);
    return [...asins].map((a) => A.productFor(a)).filter(Boolean);
  }

  function scanFill() {
    const sel = $('#scanList');
    let want = SC.listId || loadJ('apd:scanList', null);
    if (!Store.lists.some((l) => l.id === want)) want = Store.lists.length ? Store.lists[Store.lists.length - 1].id : null;
    SC.listId = want;
    sel.innerHTML = Store.lists.length
      ? Store.lists.map((l) => `<option value="${esc(l.id)}" ${l.id === want ? 'selected' : ''}>${esc(l.name)} — ${l.rows.length} rows, imported ${esc(fmtTime(l.importedAt))}</option>`).join('')
      : '<option value="">No saved supplier lists yet</option>';
    sel.disabled = !Store.lists.length;
    $('#scanRun').disabled = !Store.lists.length;
  }

  function scanRow(list, row, idx, decisions) {
    const m = Core.matchSupplierRow(row, idx, decisions[decKey(list, row)]);
    const p = m.product;
    const x = {
      list, row, m, p, asin: p ? p.asin : null, ratio: 1, buy: round2(row.unitCost), r: null, ov: null,
      sell: null, profit: null, roi: null, fees: null, maxBuy: null, maxBuySupplier: null,
      flags: m.issues.map((i) => ({ kind: p ? 'match' : 'none', code: i.code, text: i.text })),
      matchStatus: m.how === 'confirmed' ? 'confirmed' : m.rejected ? 'notmatch' : p ? 'review' : 'notfound',
    };
    // A UPC, ASIN or name match is only a possible match until you confirm it with Check match….
    if (p && m.how !== 'confirmed') x.flags.push({ kind: 'match', code: 'unconfirmed', text: `${m.how === 'upc' ? 'Same UPC' : m.how === 'asin' ? 'Same ASIN' : 'Name match'} — not confirmed by you yet. Click Check match… to confirm the product and pack counts.` });
    if (p) {
      x.ratio = Core.packRatio(p.packCount, m.supplierPack);
      x.buy = round2(row.unitCost * x.ratio);
      const ov = A.freshOverrides();
      ov.buyCost = listBuyCost(list, row, x.buy, x.ratio, m.how === 'confirmed', Store.decisions[list.id + ':' + row.n]);
      if (!Core.amazonPrice(p)) {
        if (row.sell > 0) {
          ov.sellRef = 'manual';
          ov.sellManual = { value: row.sell, src: 'csv', note: `${list.name} row ${row.n}` };
          x.flags.push({ kind: 'price', code: 'csv-price', text: `No Amazon price recorded — using the list's sell price ($${row.sell.toFixed(2)}). Record the price you see on Amazon.` });
        } else x.flags.push({ kind: 'price', code: 'no-price', text: 'No Amazon price recorded, so profit can’t be worked out' });
      }
      const r = A.resolve(p, ov);
      x.r = r;
      x.ov = ov;
      if (r.mode === 'FBA' && r.fee.missing) x.flags.push({ kind: 'fee', code: 'no-fee', text: 'No FBA fee recorded and no package size to estimate it — profit leaves the FBA fee out' });
      if (r.sell && r.now) {
        x.sell = r.sell.value;
        // Profit only for a confirmed match with every number present (no FBA fee = no profit).
        const ok = m.how === 'confirmed' && r.verdictReady && r.sell.src !== 'csv';
        x.profit = ok ? r.now.profit : null;
        x.roi = ok ? r.now.roi : null;
        x.estOnly = !ok;
        x.fees = r.now.fees;
        x.maxBuy = r.maxBuy ? r.maxBuy.value : null;
        if (x.maxBuy != null && x.ratio > 0) x.maxBuySupplier = floor2(x.maxBuy / x.ratio);
      }
    }
    // Price freshness: flag prices checked longer ago than your Settings limit.
    const lim = A.settings().staleDays || 7;
    const supAt = row.checkedAt || list.importedAt;
    x.supAt = supAt;
    x.supStale = Core.isStale(supAt, lim);
    if (x.supStale) x.flags.push({ kind: 'stale', code: 'stale-supplier', text: `Supplier price is over ${lim} days old (${row.checkedAt ? 'checked' : 'imported'} ${dateText(supAt)})` });
    if (x.r && x.r.sell && x.r.sell.src !== 'csv') {
      const at = x.r.sell.src === 'keepa' ? p.keepaLastUpdate : x.r.sell.at || x.r.sell.checkedAt;
      x.amzAt = at;
      x.amzStale = Core.isStale(at, lim);
      if (x.amzStale) x.flags.push({ kind: 'stale', code: 'stale-amazon', text: at ? `Amazon price is over ${lim} days old (checked ${dateText(at)})` : 'Amazon price has no check date' });
    }
    x.kinds = new Set(x.flags.map((f) => f.kind));
    // 0 = complete numbers on a sure match (ranked), 1 = numbers built on a missing price or fee, an uncertain
    // match or a price older than your recheck limit (not ranked until you fix it), 2 = matched but no profit, 3 = not matched
    x.tier = !p ? 3 : x.kinds.has('price') || x.kinds.has('fee') || x.kinds.has('match') || x.kinds.has('stale') ? 1 : x.profit == null ? 2 : 0;
    x.ready = x.tier === 0 && !x.kinds.has('match') && !x.kinds.has('stale');
    return x;
  }

  function runScan() {
    const list = Store.lists.find((l) => l.id === SC.listId);
    if (!list) { SC.ran = false; $('#scanBody').hidden = true; return; }
    saveJ('apd:scanList', list.id);
    const idx = Core.indexProducts(scanProducts());
    const decisions = Store.decisions;
    const rows = list.rows.map((row) => scanRow(list, row, idx, decisions));
    const nn = (v) => (v == null ? -1e9 : v);
    rows.sort((a, b) => a.tier - b.tier || nn(b.profit) - nn(a.profit) || a.row.n - b.row.n);
    let rank = 0;
    for (const x of rows) x.rank = x.tier === 0 ? ++rank : null;
    SC.rows = rows;
    SC.list = list;
    SC.idxSize = idx.all.length;
    SC.ran = true;
    $('#scanBody').hidden = false;
    renderScan();
  }

  function meetsTarget(x) {
    const s = A.settings();
    return x.profit != null && x.roi != null && x.profit >= s.targetProfit && x.roi * 100 >= s.targetRoi;
  }

  function filteredScan() {
    const show = $('#scanShow').value;
    const meets = $('#scanMeets').checked;
    const q = $('#scanQ').value.trim().toLowerCase();
    return SC.rows.filter((x) => {
      if (show === 'ready' && !x.ready) return false;
      if (show === 'review' && x.ready) return false;
      if (['price', 'fee', 'match', 'none', 'stale'].includes(show) && !x.kinds.has(show)) return false;
      if (meets && !meetsTarget(x)) return false;
      if (q && ![x.row.title, x.row.brand, x.row.upc, x.row.asin, x.asin, x.p && x.p.title].some((v) => v && String(v).toLowerCase().includes(q))) return false;
      return true;
    });
  }

  function scanSummary() {
    const R = SC.rows;
    const c = (f) => R.filter(f).length;
    const show = $('#scanShow').value;
    const stat = (key, n, label, flag) => `<button type="button" class="stat ${flag && n ? 'flag' : ''} ${show === key ? 'active' : ''}" data-scanshow="${key}"><b>${n.toLocaleString()}</b><span>${label}</span></button>`;
    const ready = R.filter((x) => x.ready);
    const meet = ready.filter(meetsTarget).length;
    let html = stat('all', R.length, `rows in “${esc(SC.list.name)}”`) +
      stat('ready', ready.length, `verified deals · ${meet} meet your target`) +
      stat('review', c((x) => !x.ready), 'in the Review queue', true) +
      stat('price', c((x) => x.kinds.has('price')), 'missing Amazon price', true) +
      stat('fee', c((x) => x.kinds.has('fee')), 'missing FBA fee', true) +
      stat('match', c((x) => x.kinds.has('match')), 'uncertain product or pack match', true) +
      stat('stale', c((x) => x.kinds.has('stale')), `recheck prices (over ${A.settings().staleDays || 7} days)`, true) +
      stat('none', c((x) => x.kinds.has('none')), 'not matched', true);
    if (!SC.idxSize) html += '<div class="warn" style="flex-basis:100%">You have no saved Amazon products yet, so nothing can match. Check a product in Deal Check and record its price, or use “Link to Amazon…” on a row below.</div>';
    $('#scanSummary').innerHTML = html;
  }

  function feeCell(x) {
    const r = x.r;
    if (!r) return '—';
    const ful = r.now ? r.now.fulfillment : r.fee.value;
    const fsrc = r.mode === 'FBM' ? 'FBM shipping' : r.fee.missing ? '<span class="neg">FBA fee missing</span>'
      : r.fee.src === 'est' ? `FBA ${money(ful)} ${badge('est')} from package size`
      : `FBA ${money(ful)} ${badge(r.fee.src)}${r.fee.at ? ' ' + when(r.fee.at) : ''}`;
    const ref = `Referral ${r.refPct.value}% ${badge(r.refPct.src)}`;
    return `${x.fees != null ? money(x.fees) : '—'}<span class="sub">${fsrc}</span><span class="sub">${ref}</span>`;
  }

  function renderScan() {
    if (!SC.ran) return;
    scanSummary();
    const list = filteredScan();
    const shown = list.slice(0, 500);
    const t = $('#scanTable');
    if (!list.length) { t.innerHTML = '<tr><td class="muted">No rows match this view.</td></tr>'; return; }
    const head = ['#', 'Supplier row', 'Amazon match', 'Pack count', 'Buy cost', 'Amazon price', 'Amazon fees', 'Profit/unit', 'ROI', 'Max buy price', 'Review', ''];
    const numCols = new Set([4, 5, 6, 7, 8, 9]);
    t.innerHTML = '<thead><tr>' + head.map((h, i) => `<th class="${numCols.has(i) ? 'num' : ''}">${h}</th>`).join('') + '</tr></thead><tbody>' +
      shown.map((x) => {
        const i = SC.rows.indexOf(x);
        const row = x.row;
        const p = x.p;
        const url = safeUrl(row.url);
        const supplier = `<span class="t"><b>${esc(row.title || '—')}</b>
          <span class="sub">${esc([row.brand, row.size, row.stock].filter(Boolean).join(' · '))}</span>
          <span class="sub">${esc(SC.list.name)} row ${row.n}${row.upc ? ' · UPC ' + esc(row.upc) : ''}${row.asin ? ' · ASIN ' + esc(row.asin) : ''}</span>
          <span class="sub">${url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">Supplier page ↗</a>` : 'No supplier link in this list'}</span></span>`;
        let match = '<span class="muted">—</span>';
        if (p) {
          const [lbl, cls] = MATCH_TAG[x.m.how] || ['Match', 'match-asin'];
          match = `<span class="match ${x.m.sure ? cls : 'match-unsure'}">${lbl}${x.m.sure || x.m.how === 'name' ? '' : ' — check'}</span>
            <span class="sub"><a href="https://www.amazon.com/dp/${esc(p.asin)}" target="_blank" rel="noopener noreferrer">${esc(p.asin)}</a> ${esc(p.title || 'No title recorded')}</span>`;
        }
        const ap = p && p.packCount;
        const packSrc = (src) => (src === 'title' ? ' <span class="muted">(from name)</span>' : '');
        const sp = x.m.supplierPack || row.packCount;
        const pack = `Supplier: <b>${sp || '?'}</b>${sp !== row.packCount ? ' <span class="muted">(checked by you)</span>' : packSrc(row.packSrc)}${p ? `<span class="sub">Amazon: <b>${ap || '?'}</b>${packSrc(p.fieldSrc && p.fieldSrc.packCount)}</span>` : ''}${x.ratio !== 1 ? `<span class="sub">${fmtRatio(x.ratio)} supplier units per Amazon unit</span>` : ''}${row.casePack ? `<span class="sub">Case of ${row.casePack}</span>` : ''}`;
        const buy = `${money(x.buy)}<span class="sub">${badge('csv')} ${money(row.unitCost)}/unit${x.ratio !== 1 ? ' × ' + fmtRatio(x.ratio) : ''}</span><span class="sub">${row.casePack ? `$${row.cost.toFixed(2)} case ÷ ${row.casePack} · ` : ''}${row.checkedAt ? 'price date' : 'imported'} ${when(row.checkedAt || SC.list.importedAt)}</span>`;
        const sell = x.r && x.r.sell;
        const sellCell = sell
          ? `${money(sell.value)}<span class="sub">${badge(sell.src)} ${sell.src === 'keepa' ? 'Keepa checked ' + when(p.keepaLastUpdate) : sell.src === 'manual' ? 'verified ' + when(sell.at) : 'from the list, not verified'}</span>`
          : '<span class="muted">none</span>';
        const meets = meetsTarget(x);
        const profit = x.profit != null
          ? `<span class="${signCls(x.profit)}">${money(x.profit)}</span>${x.tier === 1 ? `<span class="sub neg">${[...x.kinds].every((k) => k === 'stale') ? 'prices need rechecking — see Review' : 'not reliable — see Review'}</span>` : meets ? '<span class="sub pos">meets target</span>' : ''}`
          : x.p && x.matchStatus !== 'confirmed' ? '<span class="muted small">Confirm the match first</span>' : x.p && x.r && !x.r.verdictReady ? `<span class="muted small">Needs ${esc(x.r.missing.join(', '))}</span>` : x.p && x.r && x.r.sell && x.r.sell.src === 'csv' ? '<span class="muted small">Record the Amazon price</span>' : '—';
        let maxBuy = '—';
        if (x.maxBuy != null) {
          const room = round2(x.maxBuy - x.buy);
          maxBuy = x.maxBuy > 0
            ? `${money(x.maxBuy)}<span class="sub">per Amazon unit</span>${x.ratio !== 1 && x.maxBuySupplier > 0 ? `<span class="sub">≈ ${money(x.maxBuySupplier)} per supplier unit</span>` : ''}${row.casePack && x.maxBuySupplier > 0 ? `<span class="sub">≈ ${money(floor2(x.maxBuySupplier * row.casePack))} per case</span>` : ''}<span class="sub ${room >= 0 ? 'pos' : 'neg'}">${room >= 0 ? `${money(room)} under` : `${money(-room)} over`}</span>`
            : '<span class="neg">none</span><span class="sub">target not reachable at this price</span>';
        }
        // Review queue: fix each issue right here. Corrections are saved and the scan re-ranks at once.
        const fix = (field, label, val, hint) => `<form class="fixform" data-sfix="${i}" data-field="${field}"><label>${label}<input type="number" min="0" step="0.01" value="${val != null ? val : ''}" required></label><button type="submit">Save</button>${hint ? `<span class="sub">${hint}</span>` : ''}</form>`;
        const fixes = [];
        if (p && (x.kinds.has('price') || x.flags.some((f) => f.code === 'stale-amazon'))) fixes.push(fix('amz', 'Amazon price now $', x.r && x.r.sell && x.r.sell.src !== 'csv' ? x.r.sell.value : '', 'Saved to the price history with today’s date'));
        if (p && x.kinds.has('fee')) fixes.push(fix('fee', 'FBA fee $', '', 'From Amazon’s Revenue Calculator'));
        if (x.supStale || SC.supEdit.has(decKey(x.list, row))) fixes.push(fix('sup', 'Supplier price now $ / unit', row.unitCost, 'Updates this row in the saved list'));
        const review = (x.flags.length
          ? `<div class="flags">${x.flags.map((f) => `<span class="flagchip k-${f.kind}">${esc(f.text)}</span>`).join('')}</div>`
          : '<span class="okchip">No issues</span>') + fixes.join('');
        const acts = [];
        if (p) acts.push(`<button data-sdeal="${i}">Deal Check</button>`);
        if (p && (x.kinds.has('price') || x.kinds.has('fee'))) acts.push(`<button data-sedit="${i}">Record price / fee…</button>`);
        else if (p) acts.push(`<button class="ghost" data-sedit="${i}">Edit Amazon details…</button>`);
        if (p) acts.push(`<button class="${x.ready ? 'primary' : ''}" data-sbuy="${i}">Add to Buy List</button>`);
        if (!x.supStale && !SC.supEdit.has(decKey(x.list, row))) acts.push(`<button class="ghost" data-ssup="${i}">Correct supplier price…</button>`);
        if (p && (!x.m.sure || x.kinds.has('match'))) acts.push(`<button data-smatch="${i}">Check match…</button>`, `<button class="ghost" data-sreject="${i}">Not a match</button>`);
        if (x.m.rejected || x.m.how === 'confirmed') acts.push(`<button class="ghost" data-sundo="${i}">Undo my choice</button>`);
        if (!p && !x.m.rejected) acts.push(`<button data-slink="${i}">Link to Amazon…</button>`);
        return `<tr class="${x.ready ? '' : x.p ? 'review' : 'nomatch'}" data-row="${i}">
          <td class="rank">${x.rank || ''}</td>
          <td>${supplier}</td><td>${match}</td><td>${pack}</td>
          <td class="num">${buy}</td><td class="num">${sellCell}</td><td class="num">${feeCell(x)}</td>
          <td class="num">${profit}</td><td class="num">${x.roi != null ? pctFmt(x.roi) : '—'}</td><td class="num">${maxBuy}</td>
          <td>${review}</td><td><div class="acts">${acts.join('')}</div></td>
        </tr>`;
      }).join('') + '</tbody>' +
      (list.length > shown.length ? `<tfoot><tr><td colspan="${head.length}" class="muted">Showing the first 500 of ${list.length.toLocaleString()} rows — use Show or search to narrow it, or export the scan.</td></tr></tfoot>` : '');
  }

  function setDecision(x, val) {
    const k = decKey(x.list, x.row);
    if (val) Store.decisions[k] = Object.assign(val, { at: nowIso() }); else delete Store.decisions[k];
    Store.save('match-decisions');
    runScan();
  }

  $('#scanOpen').addEventListener('click', async () => {
    await A.storeReady;
    A.switchSub('scan');
  });
  $('#scanUpload').addEventListener('click', () => A.switchSub('import'));
  A.scanList = async (id) => {
    await A.storeReady;
    SC.listId = id;
    A.switchTab('scan');
  };
  $('#scanList').addEventListener('change', (e) => { SC.listId = e.target.value; runScan(); });
  $('#scanRun').addEventListener('click', () => { SC.listId = $('#scanList').value; runScan(); });
  $('#scanShow').addEventListener('change', renderScan);
  $('#scanMeets').addEventListener('change', renderScan);
  $('#scanQ').addEventListener('input', renderScan);
  $('#scanSummary').addEventListener('click', (e) => {
    const b = e.target.closest('[data-scanshow]');
    if (!b) return;
    $('#scanShow').value = b.dataset.scanshow;
    renderScan();
  });
  $('#scanTable').addEventListener('submit', (e) => {
    const f = e.target.closest('form[data-sfix]');
    if (!f) return;
    e.preventDefault();
    const x = SC.rows[+f.dataset.sfix];
    const v = num(f.querySelector('input').value);
    if (!x || v == null || v < 0 || (f.dataset.field !== 'fee' && v === 0)) { A.showBanner('Enter a price above $0.', 'error'); return; }
    const row = x.row;
    const field = f.dataset.field;
    if (field === 'amz') A.recordAmazonPrice(x.asin, v, `Scan review: ${x.list.name} row ${row.n}`);
    else if (field === 'fee') {
      const it = A.ensureItem(x.asin);
      it.manualFbaFee = { value: v, checkedAt: nowIso() };
      it.updatedAt = nowIso();
      Store.save('amazon-items');
    } else if (field === 'sup') {
      const list = Store.lists.find((l) => l.id === x.list.id);
      const r = list && list.rows.find((rr) => rr.n === row.n);
      if (!r) return;
      r.unitCost = v;
      r.cost = r.casePack ? round2(v * r.casePack) : v;
      if (r.casePack) r.casePrice = r.cost;
      r.checkedAt = nowIso();
      SC.supEdit.delete(decKey(x.list, row));
      Store.save('supplier-lists');
    }
    runScan();
    const nx = SC.rows.find((y) => y.list.id === x.list.id && y.row.n === row.n);
    A.showBanner(`Saved for <b>${esc(row.title || 'row ' + row.n)}</b>. ${nx && nx.rank ? `It is now ranked <b>#${nx.rank}</b>${nx.ready ? '' : ' (still has a flag to check)'}.` : nx && nx.flags.length ? 'Still in the Review queue: ' + esc(nx.flags.map((q) => q.text).join(' · ')) : ''}`);
  });
  $('#scanTable').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const key = ['sdeal', 'sedit', 'smatch', 'sbuy', 'sreject', 'sundo', 'slink', 'ssup'].find((k) => k in b.dataset);
    const x = key && SC.rows[+b.dataset[key]];
    if (!x) return;
    const row = x.row;
    if (key === 'sdeal') A.openDealCheck(x.asin, x.ov);
    else if (key === 'sedit') editItem({ asin: x.asin }, () => { F.dirty = true; runScan(); });
    else if (key === 'smatch') matchRowDialog(x.p, x.list, row, x.m.how === 'name' ? (x.m.issues[0] || {}).text : null, runScan);
    else if (key === 'sbuy') {
      const conf = x.m.how === 'confirmed';
      A.addToBuyList({
        asin: x.asin,
        supplier: {
          kind: 'csv', store: row.store || x.list.name, url: safeUrl(row.url), title: row.title, brand: row.brand, size: row.size, variant: row.variant,
          packCount: x.m.supplierPack || row.packCount || null, caseQty: row.casePack || null, casePrice: row.casePrice != null ? row.casePrice : null,
          listName: x.list.name, listId: x.list.id, rowN: row.n, matchConfirmed: conf, matchIssues: x.flags.filter((f) => f.kind === 'match').map((f) => f.text),
        },
        supplierPrice: { value: row.unitCost, shipping: 0, taxPct: 0, buyQty: 1, src: 'csv', checkedAt: row.checkedAt || x.list.importedAt },
      });
    }
    else if (key === 'ssup') {
      SC.supEdit.add(decKey(x.list, row));
      renderScan();
      const f = $(`#scanTable form[data-sfix="${b.dataset.ssup}"][data-field="sup"] input`);
      if (f) f.focus();
    }
    else if (key === 'sreject') setDecision(x, { reject: true });
    else if (key === 'sundo') setDecision(x, null);
    else if (key === 'slink') {
      editItem({ asin: row.asin || undefined, upc: row.upc, title: row.title, brand: row.brand, size: row.size, packCount: row.packCount, category: row.category },
        () => { F.dirty = true; runScan(); });
    }
  });

  $('#scanExport').addEventListener('click', () => {
    if (!SC.ran) return;
    const cols = ['rank', 'status', 'review_flags', 'list', 'list_row', 'supplier_title', 'supplier_brand', 'supplier_upc', 'supplier_asin', 'supplier_link',
      'supplier_pack_count', 'case_pack', 'supplier_unit_cost', 'matched_asin', 'match_type', 'amazon_title', 'amazon_pack_count', 'buy_cost_per_amazon_unit',
      'amazon_price', 'amazon_price_source', 'amazon_price_checked', 'fba_fee', 'fba_fee_source', 'referral_pct', 'total_amazon_fees', 'profit', 'roi_pct',
      'max_buy_per_amazon_unit', 'max_buy_per_supplier_unit'];
    // Quote for CSV and stop spreadsheet apps from treating text as a formula.
    const q = (v) => {
      let s = v == null ? '' : String(v);
      if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s;
      return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    const lines = [cols.join(',')];
    for (const x of filteredScan()) {
      const r = x.r;
      const s = r && r.sell;
      const p = x.p;
      lines.push([x.rank || '', x.ready ? 'ready' : x.p ? 'review' : 'not matched', x.flags.map((f) => f.text).join(' | '), x.list.name, x.row.n,
        x.row.title, x.row.brand, x.row.upc, x.row.asin, safeUrl(x.row.url) || '', x.row.packCount, x.row.casePack, x.row.unitCost,
        x.asin, x.m.how || '', p && p.title, p && p.packCount, p ? x.buy : '',
        s ? s.value : '', s ? s.src : '', s ? (s.src === 'keepa' ? p.keepaLastUpdate : s.at || '') : '',
        r && !r.fee.missing ? (r.now ? r.now.fulfillment : r.fee.value) : '', r ? (r.fee.missing ? 'missing' : r.fee.src) : '', r ? r.refPct.value : '',
        x.fees, x.profit, x.roi != null ? (x.roi * 100).toFixed(1) : '', x.maxBuy, x.maxBuySupplier].map(q).join(','));
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([lines.join('\r\n')], { type: 'text/csv' }));
    a.download = `scan-${SC.list.name.replace(/[^\w.-]+/g, '-')}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  });

  // ================= wiring =================
  let currentTab = 'single';
  let currentSub = 'find';
  document.addEventListener('apd:tab', (e) => { currentTab = e.detail; if (currentTab === 'single') renderWtb(); });
  document.addEventListener('apd:sub', (e) => {
    currentSub = e.detail;
    if (currentSub === 'find') renderFinder();
    if (currentSub === 'scan') refreshScan();
  });
  function refreshScan() {
    if ($('#sub-scan').hidden) return;
    scanFill();
    if (SC.listId) runScan();
  }
  const dialogOpen = () => $('#itemDialog').open || $('#matchDialog').open;
  const onData = () => {
    F.dirty = true;
    if (currentTab === 'finder' && currentSub === 'find') renderFinder();
    if (currentTab === 'finder' && currentSub === 'scan' && !dialogOpen()) refreshScan();
    if (currentTab === 'single' && W.asin && !dialogOpen()) renderOffers(wtbProduct());
  };
  document.addEventListener('apd:store', onData);
  document.addEventListener('apd:settings', onData);
  document.addEventListener('apd:eligibility', onData);

  A.editItem = editItem;
  // For Winning Products: the same rows and checks Product Finder uses.
  A.finderData = () => { buildFinder(); F.dirty = true; return F.rows.map((x) => ({ x, a: assessRow(x) })); };
  A.finderToBuyList = finderToBuyList;
  // Winning Products: link a supplier-list row to its Amazon listing (same dialog as Product Finder's Link to Amazon).
  A.finderLinkRow = (x) => editItem({ upc: x.upc, title: x.title, brand: x.brand, size: x.size, packCount: x.rowPack, category: x.category }, () => { F.dirty = true; document.dispatchEvent(new CustomEvent('apd:store')); });
  A.openWhereToBuy = openWhereToBuy;
  A.offerRowsFor = (p) => offerRows(p);
  A.scanReviewCount = () => (SC.ran ? SC.rows.filter((x) => !x.ready && x.p).length : null);
  A.receiveOffer = receiveOffer;
})();
