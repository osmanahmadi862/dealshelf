// Discover Winning Products: real Amazon best sellers you collect in Edge (right-click an Amazon Best Sellers,
// search results or product page → "Collect …" or "Send …"), files you import, or a connected data source. Every number shown was read from the page you
// sent (or Keepa when connected) with its time and source; anything not shown there stays "not available".
// A best seller is not automatically a resale opportunity: that needs your purchase cost, fees and eligibility.
(() => {
  'use strict';
  const A = window.APD;
  const Core = window.Core;
  const { $, esc, money, ago, showBanner } = A;
  const St = () => A.Store;
  const D = { shown: [] };
  const ORIGIN_SHORT = { capture: 'Collected', import: 'Imported', api: 'Data source' };
  const fmtDate = (iso) => { const d = new Date(iso); return isNaN(d) ? '—' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) + ', ' + d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }); };
  // Every reading also becomes a dated observation, so price, rank and ratings can be followed over time.
  function recordObs(read) {
    const r = Core.addObservations(St().observations, Core.observationsOf(read));
    St().observations = r.list;
    if (r.added) St().save('observations');
    return r.added;
  }

  // Real Amazon US Best Sellers pages (checked addresses). Opening them is up to you; DealShelf never loads Amazon itself.
  const CATS = [
    ['All departments', 'https://www.amazon.com/Best-Sellers/zgbs'],
    ['Health & Household', 'https://www.amazon.com/Best-Sellers-Health-Household/zgbs/hpc'],
    ['Home & Kitchen', 'https://www.amazon.com/Best-Sellers-Home-Kitchen/zgbs/home-garden'],
    ['Beauty & Personal Care', 'https://www.amazon.com/Best-Sellers-Beauty-Personal-Care/zgbs/beauty'],
    ['Grocery & Gourmet Food', 'https://www.amazon.com/Best-Sellers-Grocery-Gourmet-Food/zgbs/grocery'],
    ['Toys & Games', 'https://www.amazon.com/Best-Sellers-Toys-Games/zgbs/toys-and-games'],
    ['Pet Supplies', 'https://www.amazon.com/Best-Sellers-Pet-Supplies/zgbs/pet-supplies'],
    ['Electronics', 'https://www.amazon.com/Best-Sellers-Electronics/zgbs/electronics'],
    ['Patio, Lawn & Garden', 'https://www.amazon.com/Best-Sellers-Patio,-Lawn-Garden/zgbs/lawn-garden'],
    ['Clothing, Shoes & Jewelry', 'https://www.amazon.com/Best-Sellers-Clothing,-Shoes-Jewelry/zgbs/fashion'],
    ['Movers & Shakers (biggest 24h gainers)', 'https://www.amazon.com/gp/movers-and-shakers'],
  ];

  // Everything known about one discovered ASIN: the list reading, plus a product page you sent, plus Keepa if fetched.
  function rowOf(d) {
    const it = St().items[d.asin] || null;
    const p = A.productFor(d.asin);
    const kp = p && !p.manualOnly ? p : null;
    const page = it && it.amazonPage ? it.amazonPage : {};
    const pageAt = page.at || null;
    const newer = (a, aAt, b, bAt) => (a != null && b != null ? (Date.parse(aAt || 0) >= Date.parse(bAt || 0) ? a : b) : a != null ? a : b);
    const rating = newer(d.rating, d.ratingAt, page.rating, pageAt);
    const reviews = newer(d.reviews, d.reviewsAt, page.reviews, pageAt);
    const bought = d.bought || (page.bought ? { value: page.bought, at: pageAt } : null);
    const upcs = it && it.upcs && it.upcs.length ? it.upcs : d.upcs && d.upcs.length ? d.upcs : kp && kp.upcList ? kp.upcList : [];
    const srcBsr = page.bsr ? 'Amazon listing page you sent' : d.bsr ? (d.bsrSrc || (d.seen && d.seen[0] && d.seen[0].src) || 'Data source') : 'Amazon, via Keepa';
    const sp = Core.salesPerformance({
      bought, keepaMonthly: kp && kp.monthlySold > 0 ? kp.monthlySold : null, keepaAt: kp && kp.keepaLastUpdate,
      bsr: page.bsr || d.bsr || (kp && kp.salesRank && kp.salesRank.value != null ? [{ rank: kp.salesRank.value, category: kp.rootCategory || 'its category' }] : null),
      bsrAt: page.bsr ? pageAt : d.bsr ? d.bsrAt : kp && kp.keepaLastUpdate, bsrSrc: srcBsr,
      bestseller: d.bestseller, reviews, reviewsAt: d.reviewsAt || pageAt, rating, reviewsSrc: d.reviews != null && d.seen && d.seen[0] ? d.seen[0].src : 'Amazon page',
      offers: d.offers != null ? d.offers : kp && typeof kp.offerCountNew === 'number' && kp.offerCountNew >= 0 ? kp.offerCountNew : null,
      offersAt: d.offers != null ? d.offersAt : kp && kp.keepaLastUpdate, offersSrc: d.offers != null ? (d.seen && d.seen[0] && d.seen[0].src) : 'Keepa',
      estSales: d.estSales || null,
    }, { staleDays: A.settings().staleDays });
    const rows = A.winnersData ? A.winnersData() : [];
    const research = rows.find((r) => r.asin === d.asin) || rows.find((r) => !r.asin && r.leads.some((l) => l.asin === d.asin)) || null;
    return {
      d, it, asin: d.asin, title: (it && it.title) || d.title || null, image: d.image || (it && it.image) || null,
      brand: (it && it.brand) || d.brand || (kp && kp.brand) || null, category: d.category || (d.bestseller && d.bestseller.category) || (it && it.category) || null,
      upc: upcs[0] || null, pack: (it && it.packCount) || d.packCount || (kp && kp.packCount) || null, priceKind: d.priceKind || null,
      price: d.price != null ? d.price : null, priceAt: d.priceAt || null, rating, reviews, sp, research,
      bsr: page.bsr ? page.bsr[0] : d.bsr && d.bsr[0] ? d.bsr[0] : null, sellers: sp.fields.find((f) => f.name === 'Sellers on the listing'),
      updatedAt: d.updatedAt || d.firstSeenAt, source: (d.seen && d.seen[0]) || null, origin: d.origin || ((d.seen && d.seen[0] && d.seen[0].origin) || 'capture'),
      partial: !d.title && !d.image && !(it && it.title),
    };
  }
  // Resale side: only from your own research (cost, fees, profit). A best seller with no cost is "not checked".
  function resaleOf(r) {
    const x = r.research;
    if (!x) return { label: 'Not checked — no supplier or cost yet', cls: 'v-uncertain' };
    if (x.verified) return { label: x.w.status + (x.fin ? ` · ${money(x.fin.profit)} profit` : ''), cls: x.w.ready ? 'v-confirmed' : !x.w.profitable ? 'v-different' : 'v-uncertain' };
    if (!x.asin) return { label: `Possible match for your ${x.store ? x.store + ' ' : ''}product — not confirmed`, cls: 'v-uncertain' };
    return { label: 'In My Research — ' + (x.plan.missing[0] || 'needs a deal check'), cls: 'v-uncertain' };
  }

  async function receiveDiscover(raw) {
    await A.storeReady;
    const read = Core.cleanAmazonList(raw);
    const sponsored = read.items.filter((i) => i.sponsored).length;
    const real = read.items.length - sponsored;
    if (!real) {
      A.switchTab('winners'); showView('discover');
      return showBanner(esc(read.readError || (sponsored ? 'Only sponsored results were on that page — ads aren’t evidence of sales, so nothing was added.' : 'No products could be read from that page.')) + ' Nothing was added.', 'error');
    }
    const res = Core.discoverMerge(St().discover, read);
    St().discover = res.list;
    St().save('discover');
    recordObs(read);
    A.switchTab('winners');
    showView('discover');
    render();
    showBanner(`Received ${real} product${real === 1 ? '' : 's'} from ${esc(read.kind === 'bestsellers' ? 'Amazon Best Sellers' : 'Amazon search results')}${read.category ? ' — ' + esc(read.category) : ''}: ${res.added} new, ${res.updated} updated${sponsored ? `, ${sponsored} sponsored result${sponsored === 1 ? '' : 's'} skipped` : ''}. Read ${esc(ago(read.readAt))}.`);
  }

  // ---------- filters ----------
  const num = (sel) => { const v = parseFloat($(sel).value); return Number.isFinite(v) ? v : null; };
  const FIN = ['#dq', '#dmin', '#dmax', '#drating', '#dreviews'];
  const FSEL = ['#dcat', '#dbrand', '#dsales', '#dorigin', '#dlist', '#dage'];
  // Which Amazon list (or file) a product came from, read from where it was seen.
  function listTypes(r) {
    const t = new Set();
    if (r.origin === 'import') t.add('import');
    for (const s of r.d.seen || []) {
      const src = String(s.src || '') + ' ' + String(s.title || '');
      if (/Movers/i.test(src)) t.add('movers');
      else if (/New Releases/i.test(src)) t.add('new');
      else if (/Best Sellers/i.test(src)) t.add('bestsellers');
      else if (/search/i.test(src)) t.add('search');
      else if (/product page/i.test(src)) t.add('product');
      if (/^Imported file/i.test(src)) t.add('import');
    }
    if (r.d.bestseller && !t.has('movers') && !t.has('new')) t.add('bestsellers');
    return t;
  }
  const sellersOf = (r) => (r.sellers && r.sellers.value != null ? parseInt(r.sellers.value, 10) : null);
  function filtered(rows) {
    const q = $('#dq').value.trim().toLowerCase();
    const lst = $('#dlist').value; const age = parseInt($('#dage').value, 10);
    const cat = $('#dcat').value; const brand = $('#dbrand').value; const sales = $('#dsales').value; const orig = $('#dorigin').value;
    const min = num('#dmin'); const max = num('#dmax'); const rmin = num('#drating'); const revmin = num('#dreviews');
    return rows.filter((r) => {
      if (q && ![r.title, r.asin, r.brand, r.upc, r.category].filter(Boolean).join(' ').toLowerCase().includes(q)) return false;
      if (cat && r.category !== cat) return false;
      if (orig && r.origin !== orig) return false;
      if (brand && r.brand !== brand) return false;
      if (sales === 'bought' && r.sp.monthly == null) return false;
      if (sales === 'list' && !r.d.bestseller) return false;
      if (sales === 'strong' && !(r.sp.monthly >= 1000)) return false;
      if (sales === 'fewsellers') { const n = sellersOf(r); if (!(n != null && n <= 3)) return false; }
      if (sales === 'profitable' && !(r.research && r.research.fin && r.research.fin.profit > 0)) return false;
      if (lst && !listTypes(r).has(lst)) return false;
      if (age > 0 && !(Date.now() - Date.parse(r.updatedAt || 0) <= age * 864e5)) return false;
      if (min != null && !(r.price != null && r.price >= min)) return false;
      if (max != null && !(r.price != null && r.price <= max)) return false;
      if (rmin != null && !(r.rating != null && r.rating >= rmin)) return false;
      if (revmin != null && !(r.reviews != null && r.reviews >= revmin)) return false;
      return true;
    });
  }
  const SORTS = {
    rank: (a, b) => (a.d.bestseller ? a.d.bestseller.rank : 1e9) - (b.d.bestseller ? b.d.bestseller.rank : 1e9),
    bought: (a, b) => (b.sp.monthly == null ? -1 : b.sp.monthly) - (a.sp.monthly == null ? -1 : a.sp.monthly),
    reviews: (a, b) => (b.reviews == null ? -1 : b.reviews) - (a.reviews == null ? -1 : a.reviews),
    priceLow: (a, b) => (a.price == null ? 1e9 : a.price) - (b.price == null ? 1e9 : b.price),
    newest: (a, b) => Date.parse(b.updatedAt || 0) - Date.parse(a.updatedAt || 0),
  };

  // ---------- rendering ----------
  const na = (t) => `<span class="na">${esc(t || 'Not shown')}</span>`;
  const STATUS_CLS = { verified: 'pos', outdated: 'warn-text', unavailable: 'na' };
  function render() {
    if (!$('#winDiscover') || $('#winDiscover').hidden) return;
    const list = St().discover || [];
    const rows = list.map(rowOf);
    const fill = (sel, vals, all) => {
      const el = $(sel); const cur = el.value;
      el.innerHTML = `<option value="">${all}</option>` + vals.map((v) => `<option ${v === cur ? 'selected' : ''}>${esc(v)}</option>`).join('');
      if (cur && !vals.includes(cur)) el.value = '';
    };
    fill('#dcat', [...new Set(rows.map((r) => r.category).filter(Boolean))].sort(), 'All categories');
    fill('#dbrand', [...new Set(rows.map((r) => r.brand).filter(Boolean))].sort(), 'All brands');
    const shown = filtered(rows).sort(SORTS[$('#dsort').value] || SORTS.rank);
    D.shown = shown;
    const byOrigin = (o) => rows.filter((r) => r.origin === o).length;
    $('#dShown').textContent = list.length ? `Showing ${shown.length} of ${list.length} discovered Amazon product${list.length === 1 ? '' : 's'} — ${byOrigin('capture')} collected from Amazon pages, ${byOrigin('import')} imported from files, ${byOrigin('api')} from a data source. Each is a snapshot from when it was collected, not live data. They are not in My Research unless you save or check them.` : '';
    $('#dReset').disabled = !(FIN.some((s) => $(s).value.trim()) || FSEL.some((s) => $(s).value));
    if (!list.length) {
      $('#dBody').innerHTML = `<section class="card win-empty"><h3>No discovered products yet</h3>
        <p>Collect an Amazon Best Sellers page in Edge (right-click → <b>Collect this Amazon list</b>), import a CSV or Excel research file, or connect a data source above. DealShelf never shows sample or made-up products here.</p>
        <p class="small muted">Your ${(A.winnersData ? A.winnersData().length : 0)} saved product(s) are in <b>My Research</b>; they are kept separate from discovered products.</p></section>`;
      return;
    }
    if (!shown.length) {
      $('#dBody').innerHTML = `<section class="card win-empty"><h3>Your filters hide all ${list.length} products</h3><div class="win-empty-acts"><button type="button" class="primary" data-dreset>Reset filters</button></div></section>`;
      return;
    }
    if (D.mode !== 'table') { $('#dBody').innerHTML = gridHtml(shown); return; }
    $('#dBody').innerHTML = `<section class="card win-section"><div class="table-wrap"><table class="data win-table disc-table"><thead><tr>
      <th>Product</th><th>Sales performance</th><th class="num">Amazon price</th><th class="num">Rating · ratings</th><th>Pack · UPC</th><th>Resale opportunity</th><th>Origin · collected</th><th></th></tr></thead><tbody>
      ${shown.map((r, i) => {
        const img = r.image ? `<img class="win-img" src="${esc(r.image)}" alt="" referrerpolicy="no-referrer" loading="lazy">` : '<div class="win-img noimg">No picture</div>';
        const rs = resaleOf(r);
        const bsr = r.bsr ? `<span class="sub">BSR #${r.bsr.rank.toLocaleString('en-US')} in ${esc(r.bsr.category)}</span>` : '';
        const list = r.d.bestseller ? `<span class="sub">#${r.d.bestseller.rank} on Best Sellers — ${esc(r.d.bestseller.category || '')}</span>` : '';
        const out = r.sp.fields.some((f) => f.status === 'outdated') ? '<span class="sub warn-text">Outdated — collect or import it again</span>' : '';
        return `<tr>
          <td><div class="win-prod">${img}<div class="win-prod-text"><button type="button" class="linklike win-name" data-dopen="${i}" title="Open the product page">${esc(r.title || 'Amazon listing ' + r.asin)}</button>${r.partial ? '<span class="sub warn-text">Only the ASIN and rank were collected — the product hadn’t loaded on the page. Scroll to the bottom and collect the page again.</span>' : ''}
            <div class="sub muted">${r.brand ? esc(r.brand) + ' · ' : ''}ASIN <a href="https://www.amazon.com/dp/${esc(r.asin)}" target="_blank" rel="noopener noreferrer">${esc(r.asin)} ↗</a></div>
            ${r.category ? `<div class="sub muted">${esc(r.category)}</div>` : ''}</div></div></td>
          <td><b>${esc(r.sp.level)}</b>${r.sp.monthly != null ? `<span class="sub">${r.sp.monthly.toLocaleString('en-US')}+ bought in past month</span>` : r.d.estSales ? `<span class="sub">≈${Number(r.d.estSales.value).toLocaleString('en-US')}/month — estimate from ${esc(r.d.estSales.src)}, not Amazon</span>` : '<span class="sub na">Monthly sales not shown</span>'}${list}${bsr}${out}</td>
          <td class="num">${r.price != null ? `<b>${money(r.price)}</b>${r.priceKind ? `<span class="sub">${esc(r.priceKind)}</span>` : ''}<span class="sub">${esc(ago(r.priceAt))}</span>` : na('Not shown')}</td>
          <td class="num">${r.rating != null ? `${r.rating}★` : na('—')}<span class="sub">${r.reviews != null ? r.reviews.toLocaleString('en-US') + ' ratings' : 'ratings not shown'}</span></td>
          <td>${r.pack ? esc(r.pack) + '-pack' : na('Pack unknown')}<span class="sub">${r.upc ? 'UPC ' + esc(r.upc) : 'UPC unknown'}</span></td>
          <td><span class="vpill ${rs.cls}">${esc(rs.label)}</span></td>
          <td><span class="opill o-${esc(r.origin)}">${esc(ORIGIN_SHORT[r.origin] || 'Collected')}</span><span class="sub">${r.source && r.source.url ? `<a href="${esc(r.source.url)}" target="_blank" rel="noopener noreferrer">${esc(r.source.src)} ↗</a>` : esc(r.source ? r.source.src : 'Amazon')}</span><span class="sub" title="${esc(new Date(r.updatedAt).toLocaleString())}">Collected ${esc(fmtDate(r.updatedAt))}</span>${r.d.firstSeenAt && r.d.firstSeenAt !== r.updatedAt ? `<span class="sub muted">first ${esc(fmtDate(r.d.firstSeenAt))}</span>` : ''}</td>
          <td class="acts"><button type="button" class="primary" data-dopen="${i}">Details</button><button type="button" class="ghost small" data-ddel="${i}" title="Remove from Discover">Remove</button></td>
        </tr>`;
      }).join('')}</tbody></table></div></section>`;
  }


  // Image-first grid. Shows only what was collected; anything unknown says so. Revenue is shown only as
  // "bought in past month × price" (a lower bound, since Amazon shows "1K+") or another tool's estimate × price.
  function revenueOf(r) {
    if (r.price == null) return null;
    if (r.sp.monthly != null) return { text: `≥ $${Math.round(r.sp.monthly * r.price).toLocaleString('en-US')}/mo`, note: 'bought in past month × price (Amazon shows a minimum)' };
    if (r.d.estSales && r.d.estSales.value != null) return { text: `≈ $${Math.round(r.d.estSales.value * r.price).toLocaleString('en-US')}/mo`, note: `estimate from ${r.d.estSales.src} × price, not Amazon’s figure` };
    return null;
  }
  function gridHtml(shown) {
    const LIST_LABEL = { bestsellers: 'Best Seller', movers: 'Mover', new: 'New Release', search: 'Search', product: 'Product page', import: 'Imported' };
    return `<div class="pgrid">${shown.map((r, i) => {
      const rs = resaleOf(r); const rev = revenueOf(r); const n = sellersOf(r);
      const lt = [...listTypes(r)][0];
      const img = r.image ? `<img src="${esc(r.image)}" alt="" referrerpolicy="no-referrer" loading="lazy" decoding="async">` : '<span class="noimg">No picture collected</span>';
      const rank = r.d.bestseller ? `<span class="pc-rank">#${r.d.bestseller.rank}</span>` : '';
      const sales = r.sp.monthly != null ? `${r.sp.monthly.toLocaleString('en-US')}+ / mo` : r.d.estSales ? `≈${Number(r.d.estSales.value).toLocaleString('en-US')} / mo est.` : null;
      const salesNote = r.sp.monthly != null ? 'Amazon “bought in past month” (a minimum)' : r.d.estSales ? `Estimate from ${r.d.estSales.src}, not Amazon’s figure` : '';
      return `<article class="pcard" data-dopen="${i}" tabindex="0" role="button" aria-label="Open ${esc(r.title || r.asin)}">
        <div class="pc-media">${img}${rank}<span class="opill o-${esc(r.origin)}">${esc(ORIGIN_SHORT[r.origin] || 'Collected')}${lt && LIST_LABEL[lt] && lt !== r.origin ? ' · ' + esc(LIST_LABEL[lt]) : ''}</span></div>
        <div class="pc-body">
          <div class="pc-brand">${r.brand ? esc(r.brand) : '<span class="na">Brand not shown</span>'}</div>
          <h3 class="pc-title">${esc(r.title || 'Amazon listing ' + r.asin)}</h3>
          ${r.partial ? '<p class="pc-warn">Only the ASIN and rank were collected — collect the page again after scrolling to the bottom.</p>' : ''}
          <div class="pc-price">${r.price != null ? money(r.price) : '<span class="na">Price not shown</span>'}${r.rating != null ? `<span class="pc-rating">${r.rating}★ <span>${r.reviews != null ? r.reviews.toLocaleString('en-US') : ''}</span></span>` : ''}</div>
          <dl class="pc-stats">
            <div><dt title="Best Sellers Rank">BSR</dt><dd>${r.bsr ? '#' + r.bsr.rank.toLocaleString('en-US') : '<span class="na">—</span>'}</dd></div>
            <div><dt>Monthly sales</dt><dd title="${esc(salesNote)}">${sales ? esc(sales) : '<span class="na">—</span>'}</dd></div>
            <div><dt>Revenue</dt><dd${rev ? ` title="${esc(rev.note)}"` : ''}>${rev ? esc(rev.text) : '<span class="na">—</span>'}</dd></div>
            <div><dt>Sellers</dt><dd>${n != null ? n : '<span class="na">—</span>'}</dd></div>
          </dl>
          <span class="vpill ${rs.cls}">${esc(rs.label)}</span>
        </div>
        <footer class="pc-foot"><span title="${esc(r.source ? r.source.src : '')}">${esc(r.source ? r.source.src.replace(/ you collected$/, '') : 'Amazon')}</span><span title="${esc(new Date(r.updatedAt).toLocaleString())}">${esc(fmtDate(r.updatedAt))}</span>
          <button type="button" class="pc-del" data-ddel="${i}" title="Remove from Discover" aria-label="Remove from Discover">×</button></footer>
      </article>`;
    }).join('')}</div>`;
  }

  // ---------- automatic discovery from a connected data source ----------
  const AUTO = { providers: [], categories: [], next: null, nextFor: null, find: null, busy: false };
  const STATE_LABEL = { connected: 'connected', configured: 'set up, not tested', error: 'last request failed', 'not-configured': 'not connected', off: 'off' };
  const canUse = (p) => p && ['connected', 'configured', 'error'].includes(p.status.state);
  const cur = () => AUTO.providers.find((p) => p.id === $('#dSrc').value) || null;
  async function loadProviders() {
    try { const r = await A.api('/api/providers'); AUTO.providers = r.providers.filter((p) => p.discovery && !p.discovery.manual && (p.id !== 'keepa' || canUse(p))); /* Keepa is listed only once a key is saved */ AUTO.categories = r.categories; AUTO.err = null; }
    catch (e) { AUTO.err = e.message; }
    renderAuto();
  }
  function msg(html, cls) { $('#dAutoMsg').className = 'small ' + (cls || ''); $('#dAutoMsg').innerHTML = html; }
  // The outcome of the last fetch stays on screen above the cost note until the next fetch.
  function result(html, cls) { AUTO.last = { html, cls }; msg(html, cls); }
  const withLast = (note) => (AUTO.last ? `<div class="${esc(AUTO.last.cls || '')}">${AUTO.last.html}</div>` : '') + (note ? `<div class="muted">${note}</div>` : '');
  function renderAuto() {
    const sel = $('#dSrc'); const was = sel.value || localStorage.getItem('apd:discoverSrc') || '';
    sel.innerHTML = AUTO.providers.map((p) => `<option value="${esc(p.id)}">${esc(p.name)} — ${esc(STATE_LABEL[p.status.state] || p.status.state)}</option>`).join('');
    const pick = AUTO.providers.find((p) => p.id === was) || AUTO.providers.find(canUse) || AUTO.providers[0];
    if (pick) sel.value = pick.id;
    const cs = $('#dAutoCat'); const cv = cs.value || localStorage.getItem('apd:discoverCat') || '';
    cs.innerHTML = AUTO.categories.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('');
    if (cv && AUTO.categories.some((c) => c.id === cv)) cs.value = cv;
    const p = cur(); const ok = canUse(p);
    const lists = ok && p.discovery.bestsellers; const find = ok && p.discovery.search;
    $('#dGet').disabled = !lists || AUTO.busy; $('#dRefresh').disabled = !lists || AUTO.busy; $('#dAutoCat').disabled = !lists;
    $('#dFindBtn').disabled = !find || AUTO.busy; $('#dFind').disabled = !find;
    $('#dMore').hidden = !(lists && AUTO.next != null && AUTO.nextFor === p.id + ':' + cs.value);
    $('#dFindMore').hidden = !(find && AUTO.find && AUTO.find.next && AUTO.find.provider === p.id);
    if (AUTO.busy) return;
    if (AUTO.err) return msg(`Couldn’t read the data sources: ${esc(AUTO.err)}. Is DealShelf’s server up to date? Restart it with start-dashboard.cmd.`, 'neg');
    if (!AUTO.providers.some(canUse)) {
      return msg(`<b>Automatic discovery is not connected yet.</b> DealShelf can’t fetch Amazon best sellers without a data source that is allowed to provide them:
        <ul><li><b>Amazon Selling Partner API</b> (free with your Professional seller account, once Amazon approves your developer registration) — product search by name, brand, UPC or ASIN with each product’s real Best Sellers Rank, picture and Buy Box price. It has no Best Sellers list.</li></ul>
        Amazon’s pages can’t be read automatically (Amazon doesn’t allow it), its Best Sellers RSS feeds no longer exist, and its affiliate API needs referred sales.
        <b>Free options that work now:</b> collect Amazon Best Sellers and product pages from Edge while you browse, or import a CSV/Excel research file — both just below.
        <div class="row-acts"><button type="button" class="primary" data-goto-sources>Open Data sources</button></div>`, 'warn-box');
    }
    if (!ok) return msg(`${esc(p.name)} is ${esc(STATE_LABEL[p.status.state] || p.status.state)}. Pick a connected source, or set this one up in <button type="button" class="linklike" data-goto-sources>Data sources</button>.`);
    if (p.id === 'keepa') return msg(withLast(`Keepa: a Best Sellers list costs 50 tokens (reused for an hour), then about 2 tokens per product, 20 products per load. ${p.status.usage ? esc(p.status.usage) + '.' : ''}`));
    if (p.id === 'spapi') return msg(withLast('Amazon SP-API has no Best Sellers list call. Use <b>Search</b>: results show each product’s real Best Sellers Rank and are sorted by it.'));
    return msg(withLast(''));
  }
  function mergeApi(r) {
    const read = Core.cleanApiDiscover(r);
    const res = Core.discoverMerge(St().discover, read);
    St().discover = res.list;
    St().save('discover');
    recordObs(read);
    return { read, res };
  }
  async function getBestsellers(opts = {}) {
    const p = cur(); if (!canUse(p) || AUTO.busy) return;
    const category = $('#dAutoCat').value;
    localStorage.setItem('apd:discoverCat', category); localStorage.setItem('apd:discoverSrc', p.id);
    const offset = opts.more && AUTO.nextFor === p.id + ':' + category ? AUTO.next : 0;
    AUTO.busy = true; renderAuto(); msg(`Fetching Amazon best sellers from ${esc(p.name)}…`, 'muted');
    try {
      const r = await A.api('/api/discover/bestsellers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ provider: p.id, category, offset, count: 20, refresh: !!opts.refresh }) });
      const { read, res } = mergeApi(r);
      AUTO.next = r.nextOffset; AUTO.nextFor = p.id + ':' + category;
      $('#dsort').value = 'rank';
      const last = offset + read.items.length;
      result(`Retrieved <b>${read.items.length}</b> real product${read.items.length === 1 ? '' : 's'} from ${esc(r.source)} — ${esc(r.category)}, ranks ${offset + 1}–${last} of ${Number(r.total).toLocaleString('en-US')} (${res.added} new, ${res.updated} updated). List updated ${esc(ago(r.listAt))}${r.tokensUsed ? `; used ${r.tokensUsed} tokens` : ''}.${read.items.length < (Math.min(20, r.total - offset)) ? ' Some listed products had no data at Keepa and were left out.' : ''}`, 'pos');
      if (!r.total) result(`${esc(r.source)} has no Best Sellers list for ${esc(r.category)} right now. Nothing was added.`, 'warn-text');
    } catch (e) {
      result(esc(e.message) + (e.body && e.body.needs ? ' <button type="button" class="linklike" data-goto-sources>Open Data sources</button>' : ''), 'neg');
    } finally { AUTO.busy = false; await loadProviders(); render(); }
  }
  async function runSearch(more) {
    const p = cur(); if (!canUse(p) || AUTO.busy) return;
    const q = $('#dFind').value.trim(); const kind = $('#dFindKind').value;
    if (q.length < 2) return msg('Type at least 2 characters to search.', 'neg');
    const body = { provider: p.id, q, kind };
    if (more && AUTO.find && AUTO.find.q === q && AUTO.find.next) Object.assign(body, AUTO.find.next);
    AUTO.busy = true; renderAuto(); msg(`Searching Amazon through ${esc(p.name)}…`, 'muted');
    try {
      const r = await A.api('/api/discover/search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const { read, res } = mergeApi(r);
      AUTO.find = { q, next: r.next, provider: p.id };
      $('#dq').value = ''; $('#dsort').value = 'newest';
      result(read.items.length ? `Found <b>${read.items.length}</b> real Amazon product${read.items.length === 1 ? '' : 's'} for “${esc(q)}” from ${esc(r.source)} (${res.added} new, ${res.updated} updated)${r.tokensUsed ? `; used ${r.tokensUsed} tokens` : ''}.${r.priceError ? ' Prices unavailable: ' + esc(r.priceError) : ''}` : `No Amazon products found for “${esc(q)}” at ${esc(p.name)}. Nothing was added.`, read.items.length ? 'pos' : 'warn-text');
    } catch (e) {
      result(esc(e.message), 'neg');
    } finally { AUTO.busy = false; await loadProviders(); render(); }
  }
  $('#dSrc').addEventListener('change', () => { localStorage.setItem('apd:discoverSrc', $('#dSrc').value); renderAuto(); });
  $('#dAutoCat').addEventListener('change', renderAuto);
  $('#dGet').addEventListener('click', () => getBestsellers());
  $('#dRefresh').addEventListener('click', () => getBestsellers({ refresh: true }));
  $('#dMore').addEventListener('click', () => getBestsellers({ more: true }));
  $('#dSearchForm').addEventListener('submit', (e) => { e.preventDefault(); runSearch(false); });
  $('#dFindMore').addEventListener('click', () => runSearch(true));
  document.addEventListener('click', (e) => { if (e.target.closest('[data-goto-sources]')) A.switchTab('sources'); });
  document.addEventListener('apd:providers', loadProviders);

  // ---------- pages collected in Edge (extension 1.5.0 "Collect … (stay on this page)") ----------
  const CAP = { busy: false, lastAt: 0 };
  async function pullCaptures(manual) {
    if (CAP.busy || !St().loaded) return;
    CAP.busy = true; CAP.lastAt = Date.now();
    const pm = (html, cls) => { const el = $('#dPullMsg'); if (el) { el.className = 'small ' + (cls || ''); el.innerHTML = html; } };
    try {
      const box = await A.api('/api/captures');
      if (!box.items.length) { if (manual) pm('No new pages collected from Edge yet. Collect a page in Edge, then click again (DealShelf also checks when you come back to this tab).', 'muted'); return; }
      let added = 0; let updated = 0; let n = 0; let partial = 0;
      const ids = []; const where = [];
      for (const c of box.items) {
        let read = null;
        if (c.kind === 'list') {
          read = Core.cleanAmazonList(c.data);
          read.source = read.kind === 'bestsellers' ? (/movers/i.test(read.url || '') ? 'Amazon Movers & Shakers page you collected' : /new-releases/i.test(read.url || '') ? 'Amazon New Releases page you collected' : 'Amazon Best Sellers page you collected') : 'Amazon search results you collected';
          partial += read.items.filter((x) => x.partial && !x.sponsored).length;
        } else {
          const a = Core.cleanAmazonRead(c.data);
          // A product you already research gets the fresh page reading too; a new one stays in Discover only.
          if (a && St().items[a.asin] && A.saveAmazonRead) A.saveAmazonRead(a);
          read = Core.productCaptureRead(a);
        }
        if (read) {
          read.origin = 'capture';
          const m = Core.discoverMerge(St().discover, read);
          St().discover = m.list; added += m.added; updated += m.updated;
          n += read.items.filter((x) => !x.sponsored).length;
          recordObs(read);
          where.push(read.category || read.listTitle || (read.items[0] && read.items[0].title) || 'Amazon page');
        }
        ids.push(c.id);
      }
      St().save('discover');
      await A.api('/api/captures/ack', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids }) });
      render();
      const uniq = [...new Set(where)].slice(0, 4);
      const txt = `Added <b>${box.items.length}</b> page${box.items.length === 1 ? '' : 's'} you collected in Edge (${esc(uniq.join(', '))}${where.length > uniq.length ? ', …' : ''}): ${n} product reading${n === 1 ? '' : 's'}, ${added} new, ${updated} updated.${partial ? ` ${partial} had only an ASIN and rank because they hadn’t loaded on the page.` : ''}`;
      pm(txt, 'pos');
      showBanner(txt);
    } catch (e) { if (manual) pm('Couldn’t check for collected pages: ' + esc(e.message), 'neg'); }
    finally { CAP.busy = false; }
  }
  $('#dPull').addEventListener('click', () => pullCaptures(true));
  // Coming back to the DealShelf tab after browsing Amazon: pick up what you collected.
  const maybePull = () => { if (document.visibilityState === 'visible' && Date.now() - CAP.lastAt > 3000) pullCaptures(false); };
  document.addEventListener('visibilitychange', maybePull);
  window.addEventListener('focus', maybePull);
  setInterval(() => { if (document.visibilityState === 'visible' && $('#winDiscover') && !$('#winDiscover').hidden) pullCaptures(false); }, 20000);

  // ---------- import a CSV or Excel research file ----------
  const IMP = { name: null, headers: [], rows: [], map: {}, sheets: [], sheet: 0, firstRow: 2, b64: null, busy: false };
  const localDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  function fileB64(file) {
    return new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, '')); r.onerror = () => reject(r.error); r.readAsDataURL(file); });
  }
  function setRows(rows) {
    const h = rows.findIndex((r) => r.some((x) => String(x).trim()));
    IMP.headers = h >= 0 ? rows[h].map((x) => String(x).trim()) : [];
    IMP.rows = h >= 0 ? rows.slice(h + 1) : [];
    IMP.firstRow = h + 2;
    IMP.map = Core.importAutoMap(IMP.headers);
  }
  async function readImport(file, sheet) {
    const el = $('#dImpBody');
    if (/\.xls$/i.test(file.name)) { el.innerHTML = '<p class="neg small">This is an old Excel .xls file. Open it in Excel and choose File → Save As → Excel Workbook (.xlsx) or CSV, then import that.</p>'; return; }
    if (file.size > 20 * 1024 * 1024) { el.innerHTML = '<p class="neg small">The file is larger than 20 MB. Split it or export fewer rows.</p>'; return; }
    el.innerHTML = '<p class="small muted">Reading the file…</p>';
    try {
      if (/\.xlsx$/i.test(file.name)) {
        if (!IMP.b64 || IMP.name !== file.name) IMP.b64 = await fileB64(file);
        const r = await A.api('/api/import/xlsx', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data: IMP.b64, sheet: sheet || 0 }) });
        IMP.sheets = r.sheets; IMP.sheet = r.sheets.indexOf(r.sheet);
        setRows(r.rows);
        IMP.truncated = r.truncated;
      } else {
        IMP.sheets = []; IMP.b64 = null;
        setRows(A.parseCsv(await file.text()));
        IMP.truncated = false;
      }
      IMP.name = file.name;
      $('#dImpSheetL').hidden = IMP.sheets.length < 2;
      $('#dImpSheet').innerHTML = IMP.sheets.map((n, i) => `<option value="${i}" ${i === IMP.sheet ? 'selected' : ''}>${esc(n)}</option>`).join('');
      if (!$('#dImpSrc').value.trim()) $('#dImpSrc').value = file.name.replace(/\.[^.]+$/, '').slice(0, 80);
      if (!$('#dImpDate').value) $('#dImpDate').value = localDay(new Date(file.lastModified || Date.now()));
      renderImport();
    } catch (e) { el.innerHTML = `<p class="neg small">${esc(e.message)}</p>`; }
  }
  function importPreview() {
    return Core.importRows(IMP.rows, IMP.map, { fileName: IMP.name, sourceName: $('#dImpSrc').value, collectedAt: $('#dImpDate').value, firstRow: IMP.firstRow });
  }
  function renderImport() {
    const el = $('#dImpBody');
    if (!IMP.name) { el.innerHTML = ''; return; }
    if (!IMP.headers.length) { el.innerHTML = '<p class="neg small">The file has no rows.</p>'; return; }
    const opts = (k) => `<option value="">— not in this file —</option>` + IMP.headers.map((h, i) => `<option value="${i}" ${IMP.map[k] === i ? 'selected' : ''}>${esc(h || 'Column ' + (i + 1))}</option>`).join('');
    const pv = importPreview();
    const skip = pv.skipped.length ? `<details class="small"><summary>${pv.skipped.length} row${pv.skipped.length === 1 ? '' : 's'} will be skipped</summary><ul>${pv.skipped.slice(0, 30).map((x) => `<li>Row ${x.row}: ${esc(x.why)}</li>`).join('')}${pv.skipped.length > 30 ? '<li>…</li>' : ''}</ul></details>` : '';
    const cell = (v) => (v == null || v === '' ? '<span class="na">—</span>' : esc(v));
    el.innerHTML = `<p class="small"><b>${esc(IMP.name)}</b>: ${IMP.rows.length.toLocaleString('en-US')} data row${IMP.rows.length === 1 ? '' : 's'}${IMP.truncated ? ' (only the first 20,000 rows were read)' : ''}. Check which column holds what — DealShelf guessed from the headings.</p>
      <div class="imp-map">${Core.IMPORT_FIELDS.map((f) => `<label>${esc(f.label)}<select data-impmap="${esc(f.key)}">${opts(f.key)}</select></label>`).join('')}</div>
      <p class="small ${pv.items.length ? '' : 'neg'}"><b>${pv.items.length}</b> product${pv.items.length === 1 ? '' : 's'} with an ASIN will be imported as <b>${esc(pv.source)}</b>, collected ${esc($('#dImpDate').value || 'today')}.</p>${skip}
      ${pv.items.length ? `<div class="table-wrap"><table class="data small"><thead><tr><th>ASIN</th><th>Title</th><th>Brand</th><th class="num">Price</th><th class="num">BSR</th><th class="num">Rating</th><th class="num">Ratings</th><th class="num">Est. sales</th><th>Picture</th></tr></thead><tbody>
        ${pv.items.slice(0, 6).map((x) => `<tr><td>${esc(x.asin)}</td><td>${cell(x.title && x.title.slice(0, 70))}</td><td>${cell(x.brand)}</td><td class="num">${x.price != null ? money(x.price) : cell(null)}</td><td class="num">${x.bsr[0] ? '#' + x.bsr[0].rank.toLocaleString('en-US') : cell(null)}</td><td class="num">${cell(x.rating)}</td><td class="num">${cell(x.reviews != null ? x.reviews.toLocaleString('en-US') : null)}</td><td class="num">${cell(x.estSales != null ? x.estSales.toLocaleString('en-US') : null)}</td><td>${x.image ? 'yes' : cell(null)}</td></tr>`).join('')}</tbody></table></div>
        ${pv.items.length > 6 ? `<p class="small muted">…and ${pv.items.length - 6} more.</p>` : ''}` : ''}
      <div class="row-acts"><button type="button" class="primary" data-impgo ${pv.items.length ? '' : 'disabled'}>Import ${pv.items.length} product${pv.items.length === 1 ? '' : 's'} into Discover</button><button type="button" class="ghost" data-impcancel>Cancel</button></div>
      <p class="small muted">Pictures are kept only from Amazon’s and known retailers’ picture servers. Ratings above 5 and impossible numbers are dropped rather than guessed.</p>`;
  }
  function doImport() {
    const read = importPreview();
    if (!read.items.length) return;
    const res = Core.discoverMerge(St().discover, read);
    St().discover = res.list;
    St().save('discover');
    const obs = recordObs(read);
    const txt = `Imported <b>${read.items.length}</b> product${read.items.length === 1 ? '' : 's'} from ${esc(IMP.name)} (${res.added} new, ${res.updated} updated; ${obs} history reading${obs === 1 ? '' : 's'} saved)${read.skipped.length ? `; ${read.skipped.length} row${read.skipped.length === 1 ? '' : 's'} skipped` : ''}. They are marked “Imported” with the date you gave.`;
    IMP.name = null; IMP.b64 = null; $('#dImpFile').value = ''; $('#dImpSrc').value = ''; $('#dImpDate').value = '';
    $('#dImpBody').innerHTML = `<p class="pos small">${txt}</p>`;
    $('#dorigin').value = 'import'; $('#dsort').value = 'newest';
    render();
    showBanner(txt);
  }
  $('#dImpFile').addEventListener('change', () => { const f = $('#dImpFile').files[0]; IMP.b64 = null; if (f) readImport(f, 0); });
  $('#dImpSheet').addEventListener('change', () => { const f = $('#dImpFile').files[0]; if (f) readImport(f, +$('#dImpSheet').value); });
  ['#dImpSrc', '#dImpDate'].forEach((sel) => $(sel).addEventListener('input', () => { if (IMP.name) renderImport(); }));
  $('#dImpBody').addEventListener('change', (e) => {
    const m = e.target.closest('[data-impmap]');
    if (!m) return;
    const k = m.dataset.impmap;
    const v = m.value === '' ? null : +m.value;
    for (const key of Object.keys(IMP.map)) if (v != null && IMP.map[key] === v && key !== k) delete IMP.map[key]; // one field per column
    if (v == null) delete IMP.map[k]; else IMP.map[k] = v;
    renderImport();
  });
  $('#dImpBody').addEventListener('click', (e) => {
    if (e.target.closest('[data-impgo]')) doImport();
    if (e.target.closest('[data-impcancel]')) { IMP.name = null; $('#dImpFile').value = ''; renderImport(); }
  });

  // ---------- views inside Winning Products ----------
  function showView(v) {
    const views = { discover: '#winDiscover', research: '#winResearch', suppliers: '#winSuppliers' };
    if (!views[v]) v = 'research';
    for (const [k, sel] of Object.entries(views)) { const el = $(sel); if (el) el.hidden = k !== v; }
    document.querySelectorAll('[data-wview]').forEach((b) => { b.classList.toggle('active', b.dataset.wview === v); b.setAttribute('aria-selected', String(b.dataset.wview === v)); });
    localStorage.setItem('apd:winView', v);
    if (v === 'discover') { render(); loadProviders(); pullCaptures(false); }
    document.dispatchEvent(new CustomEvent('apd:winview', { detail: v }));
  }

  // ---------- events ----------
  $('#dCats').innerHTML = CATS.map(([n, u]) => `<a class="chip-link" href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(n)} ↗</a>`).join('');
  document.querySelectorAll('[data-wview]').forEach((b) => b.addEventListener('click', () => showView(b.dataset.wview)));
  $('#dBody').addEventListener('click', (e) => {
    if (e.target.closest('[data-dreset]')) return resetFilters();
    const o = e.target.closest('[data-dopen]'); const del = e.target.closest('[data-ddel]');
    const r = D.shown[+((o && o.dataset.dopen) || (del && del.dataset.ddel))];
    if (!r) return null;
    if (del) {
      if (!confirm(`Remove “${(r.title || r.asin).slice(0, 80)}” from Discover? Your research and saved products are not affected.`)) return null;
      St().discover = St().discover.filter((x) => x.asin !== r.asin);
      St().save('discover');
      return render();
    }
    return A.openProductDetail && A.openProductDetail({ asin: r.asin, title: r.title, image: r.image, brand: r.brand, upc: r.upc, category: r.category, from: 'discover' });
  });
  function resetFilters() { FIN.forEach((s) => { $(s).value = ''; }); FSEL.forEach((s) => { $(s).value = ''; }); render(); }
  $('#dReset').addEventListener('click', resetFilters);
  D.mode = localStorage.getItem('apd:discMode') === 'table' ? 'table' : 'grid';
  const syncMode = () => document.querySelectorAll('[data-dmode]').forEach((b) => b.classList.toggle('active', b.dataset.dmode === D.mode));
  syncMode();
  document.querySelectorAll('[data-dmode]').forEach((b) => b.addEventListener('click', () => { D.mode = b.dataset.dmode; localStorage.setItem('apd:discMode', D.mode); syncMode(); render(); }));
  $('#dBody').addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.pcard')) { e.preventDefault(); e.target.click(); } });
  FIN.forEach((s) => $(s).addEventListener('input', render));
  FSEL.concat(['#dsort']).forEach((s) => $(s).addEventListener('change', render));
  let tm = null;
  ['apd:store', 'apd:settings', 'apd:eligibility'].forEach((ev) => document.addEventListener(ev, () => { clearTimeout(tm); tm = setTimeout(render, 200); }));
  document.addEventListener('apd:tab', (e) => { if (e.detail === 'winners') showView(localStorage.getItem('apd:winView') || 'research'); });
  A.receiveDiscover = receiveDiscover;
  // Every Discover product as a display row, with which Amazon lists it was seen on (for the Winning gallery).
  A.discoverRows = () => (St().discover || []).map((d) => { const r = rowOf(d); r.lists = listTypes(r); r.sellersN = sellersOf(r); return r; });
  A.discoverRow = (asin) => { const d = (St().discover || []).find((x) => x.asin === asin); return d ? rowOf(d) : null; };
  A.showWinView = showView;
})();
