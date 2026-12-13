// Product page: everything DealShelf knows about one product in one place.
// Overview · Sales performance · Resale opportunity (with a quick profit check) · Match check against your saved
// products · Where to buy (verified offers vs. search links) · Brand & wholesale contacts · Suppliers · Buy List.
// Every value shows where it came from and when. Nothing is filled in by guessing.
(() => {
  'use strict';
  const A = window.APD;
  const Core = window.Core;
  const { $, esc, money, pctFmt, ago, api, showBanner } = A;
  const St = () => A.Store;
  const P = { cur: null, brandRes: null, busy: false };

  const brandKey = (b) => String(b || '').trim().toLowerCase();
  // A brand you typed on a product page that had none: remembered for that ASIN (shown as typed by you).
  const typedBrand = (asin) => { if (!asin) return null; const b = Object.values(brandsStore()).find((x) => (x.asins || []).includes(asin)); return b ? b.name : null; };
  const brandsStore = () => { const s = St().suppliers; s.brands = s.brands && typeof s.brands === 'object' ? s.brands : {}; return s.brands; };
  const na = (t) => `<span class="na">${esc(t)}</span>`;
  const extLink = (u, t) => `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(t || u)} ↗</a>`;
  const pill = (status) => `<span class="dstat dstat-${esc(status)}">${esc(status === 'verified' ? 'Verified' : status === 'outdated' ? 'Outdated' : status === 'estimated' ? 'Estimated' : 'Unavailable')}</span>`;

  // ---------- gather ----------
  function gather(q) {
    const asin = q.asin || null;
    const it = asin ? St().items[asin] || null : null;
    const p = asin ? A.productFor(asin) : null;
    const disc = asin && A.discoverRow ? A.discoverRow(asin) : null;
    const all = A.winnersData ? A.winnersData() : [];
    let research = all.filter((r) => (asin && r.asin === asin) || (q.key && r.key === q.key));
    if (!research.length && asin) research = all.filter((r) => !r.asin && r.leads.some((l) => l.asin === asin));
    const r0 = research[0] || null;
    const upcs = Core.uniqCodes([].concat(q.upc || [], (it && it.upcs) || [], (p && p.upcList) || [], r0 && r0.upc ? [r0.upc] : []));
    return {
      asin, it, p, disc, research, r: r0,
      title: q.title || (it && it.title) || (p && p.title) || (r0 && r0.title) || (disc && disc.title) || null,
      image: q.image || (it && it.image) || (p && p.image) || (r0 && r0.image) || null,
      brand: (it && it.brand) || (p && p.brand) || q.brand || (r0 && r0.it && r0.it.brand) || typedBrand(asin || q.key || null) || null,
      category: q.category || (it && it.category) || (p && p.rootCategory) || (r0 && r0.category) || null,
      model: (it && it.model) || null, size: (it && it.size) || null, color: (it && it.color) || null,
      pack: (it && it.packCount) || (p && p.packCount) || (r0 && r0.pack) || null, upcs,
    };
  }

  // ---------- sections ----------
  // Key figures with their status. A value appears only when DealShelf has it; otherwise it says Unavailable.
  function figures(g) {
    const stale = (at) => at && Date.now() - Date.parse(at) > (A.settings().staleDays || 7) * 864e5;
    const tag = (v, at, kind) => (v == null ? pill('unavailable') : kind ? pill(kind) : pill(stale(at) ? 'outdated' : 'verified'));
    const ap = g.p && Core.amazonPrice ? Core.amazonPrice(g.p) : null;
    const price = ap && ap.value != null ? { v: money(ap.value), at: ap.checkedAt, src: 'Recorded Amazon price' } : g.disc && g.disc.price != null ? { v: money(g.disc.price), at: g.disc.priceAt || g.disc.updatedAt, src: 'Page you collected' } : null;
    const bsr = g.disc && g.disc.bsr ? { v: '#' + g.disc.bsr.rank.toLocaleString('en-US'), at: g.disc.updatedAt, src: g.disc.bsr.category || 'Amazon' } : null;
    const sales = g.disc && g.disc.sp && g.disc.sp.monthly != null ? { v: g.disc.sp.monthly.toLocaleString('en-US') + '+ / mo', at: g.disc.updatedAt, src: g.disc.d && g.disc.d.bought || (g.disc.it && g.disc.it.amazonPage && g.disc.it.amazonPage.bought) ? 'Amazon “bought in past month” (a minimum)' : 'Keepa monthly sold' } : null;
    const r = g.r; const fin = r && r.verified && r.fin ? r.fin : null;
    const cells = [
      ['Amazon price', price], ['Best Sellers Rank', bsr], ['Monthly sales', sales],
      ['Net profit / unit', fin ? { v: money(fin.profit), at: r.updatedAt, src: 'Your verified deal', cls: fin.profit >= 0 ? 'pos' : 'neg' } : null],
      ['ROI', fin && fin.roi != null ? { v: pctFmt(fin.roi), at: r.updatedAt, src: 'Your verified deal' } : null],
    ];
    return `<div class="pd-figs">${cells.map(([k, c]) => `<div class="pd-fig"><span class="pd-k">${k}</span>${c ? `<b class="${c.cls || ''}">${esc(c.v)}</b>` : '<b class="na">Unavailable</b>'}
      <span class="pd-s">${c ? esc(c.src) + (c.at ? ' · ' + esc(ago(c.at)) : '') : k === 'Net profit / unit' || k === 'ROI' ? 'Needs a verified deal' : 'Not collected yet'}</span>${c ? tag(c.v, c.at) : ''}</div>`).join('')}</div>`;
  }
  function overview(g) {
    const img = g.image ? `<img class="pd-img" src="${esc(g.image)}" alt="" referrerpolicy="no-referrer">` : '<div class="pd-img noimg">No picture</div>';
    const chips = [
      g.asin ? `<a class="pd-chip" href="https://www.amazon.com/dp/${esc(g.asin)}" target="_blank" rel="noopener noreferrer">ASIN ${esc(g.asin)} ↗</a>` : '<span class="pd-chip na">No Amazon listing linked</span>',
      g.upcs.length ? `<span class="pd-chip">UPC ${g.upcs.map(esc).join(', ')}</span>` : '<span class="pd-chip na">UPC unknown</span>',
      g.category ? `<span class="pd-chip">${esc(g.category)}</span>` : '',
      g.pack ? `<span class="pd-chip">Pack of ${esc(g.pack)}</span>` : '<span class="pd-chip na">Pack quantity unknown</span>',
    ].filter(Boolean).join('');
    const rowsKV = [
      ['Model', g.model ? esc(g.model) : na('Not shown')],
      ['Size · color', [g.size, g.color].filter(Boolean).map(esc).join(' · ') || na('Not shown')],
    ];
    return `<div class="pd-over"><div class="pd-media">${img}</div><div class="pd-head">
      <div class="pd-brand">${g.brand ? esc(g.brand) : na('Brand unknown — send the Amazon page from Edge')}</div>
      <h2 class="pd-title">${esc(g.title || (g.asin ? 'Amazon listing ' + g.asin : 'Product'))}</h2>
      <div class="pd-chips">${chips}</div>
      <dl class="pd-kv">${rowsKV.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl></div></div>${figures(g)}`;
  }
  function salesSection(g) {
    const sp = g.disc ? g.disc.sp : Core.salesPerformance({
      keepaMonthly: g.p && !g.p.manualOnly && g.p.monthlySold > 0 ? g.p.monthlySold : null, keepaAt: g.p && g.p.keepaLastUpdate,
      bsr: g.it && g.it.amazonPage && g.it.amazonPage.bsr ? g.it.amazonPage.bsr : g.p && g.p.salesRank && g.p.salesRank.value != null ? [{ rank: g.p.salesRank.value, category: g.p.rootCategory || 'its category' }] : null,
      bsrAt: g.it && g.it.amazonPage && g.it.amazonPage.bsr ? g.it.amazonPage.at : g.p && g.p.keepaLastUpdate,
      bought: g.it && g.it.amazonPage && g.it.amazonPage.bought ? { value: g.it.amazonPage.bought, at: g.it.amazonPage.at } : null,
      reviews: g.it && g.it.amazonPage ? g.it.amazonPage.reviews : null, reviewsAt: g.it && g.it.amazonPage && g.it.amazonPage.at, rating: g.it && g.it.amazonPage ? g.it.amazonPage.rating : null,
      offers: g.p && !g.p.manualOnly && typeof g.p.offerCountNew === 'number' && g.p.offerCountNew >= 0 ? g.p.offerCountNew : null, offersAt: g.p && g.p.keepaLastUpdate,
    }, { staleDays: A.settings().staleDays });
    return `<section class="pd-sec"><h3>Sales performance <span class="muted small">— how well it sells on Amazon</span></h3>
      <p><b>${esc(sp.label)}</b></p>
      <table class="data pd-table"><thead><tr><th>Reading</th><th>Value</th><th>Status</th><th>Source · when</th></tr></thead><tbody>
      ${sp.fields.map((f) => `<tr><td>${esc(f.name)}</td><td>${f.value != null ? esc(f.value) : na('—')}</td><td>${pill(f.status)}</td><td class="small">${esc(f.source)}${f.at ? ' · ' + esc(ago(f.at)) : ''}</td></tr>`).join('')}
      </tbody></table><p class="small muted">${sp.reasons.map(esc).join(' ')}</p></section>`;
  }
  function resaleSection(g) {
    const r = g.r;
    let body;
    if (r && r.verified && r.fin) {
      const f = r.fin;
      body = `<table class="data pd-table"><tbody>
        <tr><td>Purchase cost</td><td>${money(r.buy)}${r.store ? ' at ' + esc(r.store) : ''}</td><td>${pill(r.a.warnings && r.a.warnings.length ? 'outdated' : 'verified')}</td></tr>
        <tr><td>Amazon price</td><td>${money(r.sell)}</td><td>${pill(r.a.warnings && r.a.warnings.length ? 'outdated' : 'verified')}</td></tr>
        <tr><td>Fees &amp; expenses</td><td>${f.expenses != null ? money(f.expenses) : na('—')}</td><td>${pill(f.expenses != null ? 'verified' : 'unavailable')}</td></tr>
        <tr><td>Net profit · ROI · margin</td><td><b class="${f.profit >= 0 ? 'pos' : 'neg'}">${money(f.profit)}</b> · ${f.roi != null ? pctFmt(f.roi) : '—'} · ${f.margin != null ? pctFmt(f.margin) : '—'}</td><td></td></tr>
        <tr><td>Selling eligibility</td><td>${esc(r.elig === 'eligible' ? 'You can sell it' : r.elig === 'restricted' ? 'Restricted' : 'Not checked')}</td><td>${pill(r.elig && r.elig !== 'unchecked' ? 'verified' : 'unavailable')}</td></tr>
        <tr><td>Competition (sellers)</td><td>${r.w.parts && r.w.unknown.includes('competition') ? na('Unknown') : esc(String(r.x.p && r.x.p.offerCountNew != null ? r.x.p.offerCountNew : '—'))}</td><td></td></tr>
        </tbody></table><p><span class="vpill ${r.w.ready ? 'v-confirmed' : !r.w.profitable ? 'v-different' : 'v-uncertain'}">${esc(r.w.status)}</span> ${r.w.score != null ? `<span class="small muted">Score ${r.w.score}/100 from recorded data</span>` : ''}</p>`;
    } else if (r) {
      body = `<p>${esc('Not a verified deal yet. Still missing:')}</p><ul>${r.plan.missing.map((m) => `<li>${esc(m)}</li>`).join('') || '<li>A deal check</li>'}</ul>
        <p><button type="button" class="primary" data-pd="research-next">${esc(r.plan.next.label)}</button></p>`;
    } else {
      body = `<p class="muted">No resale check yet: DealShelf has no purchase cost for this product. Find where to buy it below, then record the cost.</p>`;
    }
    const sell = (r && r.sell) || (g.disc && g.disc.price) || null;
    return `<section class="pd-sec"><h3>Resale opportunity <span class="muted small">— can you make money reselling it</span></h3>${body}
      <details class="pd-calc"><summary>Quick profit check</summary>
        <div class="pd-calc-grid">
          <label>Amazon price $<input id="pdSell" type="number" step="0.01" min="0" value="${sell != null ? sell : ''}"></label>
          <label>Your cost per unit $<input id="pdCost" type="number" step="0.01" min="0" value="${r && r.buy != null ? r.buy : ''}"></label>
          <label>Amazon fees per unit $<input id="pdFees" type="number" step="0.01" min="0" placeholder="from Seller Central" value="${r && r.fin && r.fin.expenses != null ? r.fin.expenses : ''}"></label>
          <label>Units in Amazon pack ÷ units you buy<input id="pdRatio" type="number" step="1" min="1" value="1"></label>
        </div>
        <div id="pdCalcOut" class="small"></div>
        <p class="small muted">Enter the fees from Amazon’s Revenue Calculator or Seller Central; DealShelf doesn’t invent fees. For the full calculation with FBA fees, open Deal Check.</p>
        ${g.asin ? '<button type="button" class="ghost" data-pd="dealcheck">Open the full profit calculator (Deal Check)</button>' : ''}
      </details></section>`;
  }
  function calcOut() {
    const v = (id) => { const n = parseFloat(($('#' + id) || {}).value); return Number.isFinite(n) ? n : null; };
    const sell = v('pdSell'); const cost = v('pdCost'); const fees = v('pdFees'); const ratio = Math.max(1, v('pdRatio') || 1);
    const out = $('#pdCalcOut'); if (!out) return;
    if (sell == null || cost == null || fees == null) { out.innerHTML = '<span class="na">Enter the Amazon price, your cost and the fees to see profit.</span>'; return; }
    const unit = cost * ratio;
    const profit = Math.round((sell - fees - unit) * 100) / 100;
    out.innerHTML = `Cost for one Amazon unit ${money(unit)} · profit <b class="${profit >= 0 ? 'pos' : 'neg'}">${money(profit)}</b> · ROI ${unit > 0 ? pctFmt(profit / unit) : '—'} · margin ${sell > 0 ? pctFmt(profit / sell) : '—'} <span class="muted">(your numbers, not saved)</span>`;
  }
  // Your saved products that might be this same product (scans, retailer products, supplier list rows).
  function matchSection(g) {
    if (!g.asin) return '';
    const amazon = { upcs: g.upcs, brand: g.brand, model: g.model, size: g.size, color: g.color, packCount: g.pack, title: g.title };
    const cands = [];
    for (const it of St().retail || []) {
      if (it.match && it.match.asin === g.asin) continue;
      const c = Core.matchConfidence({ upc: it.upc, brand: it.brand, model: it.model, size: it.size, color: it.color, packCount: it.packCount, title: it.title }, amazon);
      if (c.level !== 'None' && c.level !== 'Low') cands.push({ kind: 'retail', id: it.id, title: it.title || 'Barcode ' + it.upc, image: it.image, store: it.store || (it.origin === 'scan' ? 'Scanned' : ''), price: it.price, c });
    }
    for (const l of St().lists || []) for (const row of (l.rows || []).slice(0, 5000)) {
      if (row.asin === g.asin) continue;
      if (!row.upc && !row.title) continue;
      const c = Core.matchConfidence({ upc: row.upc, brand: row.brand, size: row.size, packCount: row.packCount, title: row.title }, amazon);
      if (c.level === 'High' || c.level === 'Medium') cands.push({ kind: 'list', id: l.id + ':' + row.n, title: row.title || 'Row ' + row.n, store: l.name, price: row.cost, c });
      if (cands.length > 40) break;
    }
    const order = { High: 0, Medium: 1, Low: 2 };
    cands.sort((a, b) => order[a.c.level] - order[b.c.level]);
    P.cands = cands.slice(0, 8);
    const confirmed = (St().retail || []).filter((it) => it.match && it.match.asin === g.asin && Core.retailStatus(it) === 'confirmed');
    return `<section class="pd-sec"><h3>Match check</h3>
      ${confirmed.length ? `<p class="pos small">Confirmed by you: ${confirmed.map((it) => esc(it.title || it.upc)).join(', ')}</p>` : ''}
      ${cands.length ? `<p class="small muted">Saved products that may be the same item — strongest first. Nothing here is confirmed until you check it.</p>
      <table class="data pd-table"><thead><tr><th>Your product</th><th>Confidence</th><th>Agrees</th><th>Differs / unknown</th><th></th></tr></thead><tbody>
      ${cands.slice(0, 8).map((m, i) => `<tr><td>${m.image ? `<img class="win-img" src="${esc(m.image)}" alt="" referrerpolicy="no-referrer">` : ''}${esc(m.title)}<span class="sub">${esc(m.store || '')}${m.price != null ? ' · ' + money(m.price) : ''}</span></td>
        <td><b>${esc(m.c.level)}</b><span class="sub">${esc(m.c.basis)}</span></td><td class="small">${m.c.agree.map(esc).join(', ') || '—'}</td>
        <td class="small">${m.c.conflicts.map((x) => `<span class="neg">${esc(x)}</span>`).join(', ')}${m.c.unknown.length ? ` <span class="muted">${m.c.unknown.map(esc).join(', ')} unknown</span>` : ''}</td>
        <td>${m.kind === 'retail' ? `<button type="button" class="ghost" data-pd="cand" data-i="${i}">Review match</button>` : ''}</td></tr>`).join('')}</tbody></table>` : `<p class="small muted">None of your saved scans, retailer products or supplier list rows looks like this product. Scan its barcode or use <b>Where to buy</b> below.</p>`}
      </section>`;
  }
  function wtbSection(g) {
    const taxPct = A.settings().taxPct || 0;
    const offers = [];
    for (const o of St().offers || []) if (g.asin && o.asin === g.asin && o.price > 0) offers.push({ store: o.store || 'Store', url: o.url, price: o.price, shipping: o.shipping, packCount: o.packCount, at: o.checkedAt || o.updatedAt, stock: o.stock || o.availability, confirmed: Boolean(o.matchConfirmedAt) });
    for (const it of St().retail || []) if (g.asin && it.match && it.match.asin === g.asin && it.price > 0 && !offers.some((o) => o.url && o.url === it.url)) offers.push({ store: it.store, url: it.url, price: it.price, shipping: typeof it.shipping === 'number' ? it.shipping : null, packCount: it.packCount, at: it.readAt || it.updatedAt, stock: it.availability, confirmed: Core.retailStatus(it) === 'confirmed' });
    // Your own retailer or scanned product, while its Amazon match isn't confirmed yet.
    const own = g.r && g.r.it && g.r.it.price > 0 && !offers.some((o) => o.url && o.url === g.r.it.url) ? g.r.it : null;
    if (own) offers.push({ store: own.store || 'Store', url: own.url, price: own.price, shipping: typeof own.shipping === 'number' ? own.shipping : null, packCount: own.packCount, at: own.readAt || own.updatedAt, stock: own.availability, confirmed: Core.retailStatus(own) === 'confirmed' });
    offers.forEach((o) => { o.delivered = Core.offerDelivered({ price: o.price, shipping: o.shipping || 0, packCount: o.packCount || 1 }, taxPct); });
    offers.sort((a, b) => (a.delivered == null ? 1e9 : a.delivered) - (b.delivered == null ? 1e9 : b.delivered));
    const links = Core.whereToBuyLinks({ title: g.title, brand: g.brand, upc: g.upcs[0] });
    return `<section class="pd-sec"><h3>Where to buy</h3>
      <h4>Verified offers <span class="muted small">— prices read from a store’s product page</span></h4>
      ${offers.length ? `<table class="data pd-table"><thead><tr><th>Store</th><th class="num">Price</th><th class="num">Shipping</th><th class="num">Delivered per unit</th><th>Stock</th><th>Checked</th></tr></thead><tbody>
        ${offers.map((o) => `<tr><td>${o.url ? extLink(o.url, o.store) : esc(o.store)}${o.confirmed ? '' : '<span class="sub warn-text">Match not confirmed</span>'}</td><td class="num">${money(o.price)}${o.packCount > 1 ? `<span class="sub">${o.packCount}-pack</span>` : ''}</td>
          <td class="num">${o.shipping != null ? money(o.shipping) : na('?')}</td><td class="num">${o.delivered != null ? `<b>${money(o.delivered)}</b>` : '—'}${taxPct ? `<span class="sub">incl. ${taxPct}% tax</span>` : ''}${o.shipping == null ? '<span class="sub warn-text">+ shipping unknown</span>' : ''}</td><td class="small">${esc(o.stock || '—')}</td><td class="small">${esc(ago(o.at))}</td></tr>`).join('')}</tbody></table>`
        : '<p class="small muted">No store price recorded for this product yet. Open a search below; on a Walmart or Target product page right-click → <b>Send product to DealShelf</b> to record the real price.</p>'}
      <h4>Search on other stores <span class="muted small">— search links, not verified offers</span></h4>
      ${links.length ? `<div class="pd-links">${links.map((l) => `<div class="pd-link"><b>${esc(l.store)}</b>${l.byUpc ? extLink(l.byUpc, 'by UPC') : ''}${l.byName ? extLink(l.byName, 'by name') : ''}</div>`).join('')}</div>` : na('Add a product name or UPC first.')}
      </section>`;
  }
  function brandSection(g) {
    const b = brandsStore()[brandKey(g.brand)] || null;
    const sc = b && b.scan;
    const wd = b && b.wikidata;
    const site = (b && b.website) || '';
    const emailRow = (e) => `<li><b>${esc(e.email)}</b> <span class="muted small">${esc(e.kind)}</span> ${e.onSite ? '<span class="dstat dstat-verified">On the brand’s own domain</span>' : '<span class="dstat dstat-outdated">Different domain — check it</span>'}
      <span class="sub">Found on ${extLink(e.source, e.source.replace(/^https?:\/\//, '').slice(0, 60))} (${esc(e.how)})</span>
      <button type="button" class="ghost small" data-pd="copy" data-v="${esc(e.email)}">Copy email</button> <button type="button" class="ghost small" data-pd="inquiry" data-v="${esc(e.email)}">Send wholesale inquiry</button></li>`;
    const links = Core.brandResearchLinks(g.brand, g.upcs[0]);
    return `<section class="pd-sec"><h3>Brand &amp; wholesale</h3>
      <div class="pd-brand-row"><label>Brand<input id="pdBrand" value="${esc(g.brand || '')}" placeholder="Brand name"></label>
        <button type="button" class="ghost" data-pd="wd">Look up the brand (Wikidata)</button></div>
      <div id="pdWd">${wd ? brandCard(wd) : ''}</div>
      <div class="pd-brand-row"><label>Official website<input id="pdSite" value="${esc(site)}" placeholder="https://www.brand.com"></label>
        <button type="button" class="primary" data-pd="scan">Find contacts on this website</button></div>
      <p class="small muted">Reads the website you enter and up to 4 of its own contact / wholesale / distributor pages, only when you click. Shows only emails and phone numbers printed there, each with its page. Never guesses an address. Sites that block automated reading are listed so you can open them yourself.</p>
      <div id="pdScan">${sc ? scanHtml(sc, emailRow) : ''}</div>
      <h4>Manual research</h4><div class="pd-links">${links.map((l) => `<div class="pd-link">${extLink(l.url, l.label)}</div>`).join('') || na('Add the brand name first.')}</div>
      <div class="pd-acts">${site ? extLink(site, 'Visit website') : ''}
        ${sc && sc.contactPages && sc.contactPages[0] ? extLink(sc.contactPages[0], 'Contact brand') : ''}
        ${sc && sc.wholesalePages && sc.wholesalePages[0] ? extLink(sc.wholesalePages[0], 'Apply for wholesale') : ''}
        ${g.brand ? extLink('https://www.google.com/search?q=' + encodeURIComponent(g.brand + ' authorized distributor'), 'Find distributors') : ''}
        <button type="button" class="ghost" data-pd="inquiry">Send wholesale inquiry</button>
        <button type="button" class="ghost" data-pd="savesup">Save supplier</button></div>
      </section>`;
  }
  function brandCard(w) {
    return `<div class="pd-wd">${w.logo ? `<img src="${esc(w.logo)}" alt="" class="pd-logo" referrerpolicy="no-referrer">` : ''}<div>
      <b>${esc(w.name)}</b> ${w.description ? `<span class="muted small">— ${esc(w.description)}</span>` : ''}
      <div class="small">${w.websites.length ? 'Official website (per Wikidata): ' + w.websites.map((u) => extLink(u)).join(', ') : 'No official website listed on Wikidata.'}</div>
      ${w.parent.length ? `<div class="small">Owner / parent company: ${w.parent.map((x) => extLink(x.url, x.name)).join(', ')}</div>` : ''}
      ${w.manufacturer.length ? `<div class="small">Manufacturer: ${w.manufacturer.map((x) => extLink(x.url, x.name)).join(', ')}</div>` : ''}
      ${w.emails.length ? `<div class="small">Email listed on Wikidata: ${w.emails.map(esc).join(', ')}</div>` : ''}${w.phones.length ? `<div class="small">Phone listed on Wikidata: ${w.phones.map(esc).join(', ')}</div>` : ''}
      <div class="sub">Source: ${extLink(w.wikidataUrl, 'Wikidata ' + w.id)}${w.wikipedia ? ' · ' + extLink(w.wikipedia, 'Wikipedia') : ''}</div></div></div>`;
  }
  function scanHtml(sc, emailRow) {
    if (sc.error) return `<div class="pd-scan neg small">Could not read ${esc(sc.start)}: ${esc(String(sc.error).replace(/\.+$/, ''))}. Open the website yourself and look for Contact or Wholesale.</div>`;
    return `<div class="pd-scan"><div class="small muted">Read ${esc(ago(sc.at))} from ${sc.pages.length} page${sc.pages.length === 1 ? '' : 's'} on ${esc(sc.site)}${sc.robots === 'read' ? ' (robots.txt respected)' : ''}.</div>
      <h4>Emails</h4>${sc.emails.length ? `<ul class="pd-emails">${sc.emails.map(emailRow).join('')}</ul>` : '<p class="small">No email address is printed on these pages. Use the contact page or form instead.</p>'}
      ${sc.phones.length ? `<h4>Phone</h4><ul>${sc.phones.map((p) => `<li>${esc(p.phone)} <span class="sub">${p.source ? extLink(p.source, 'source') : ''}</span></li>`).join('')}</ul>` : ''}
      ${sc.wholesalePages.length ? `<h4>Wholesale / retailer / distributor pages</h4><ul>${sc.wholesalePages.map((u) => `<li>${extLink(u)}</li>`).join('')}</ul>` : '<p class="small">No wholesale page linked from the home page.</p>'}
      ${sc.contactPages.length ? `<h4>Contact pages</h4><ul>${sc.contactPages.map((u) => `<li>${extLink(u)}</li>`).join('')}</ul>` : ''}
      ${sc.policies.length ? `<h4>Policy sentences found (Amazon resale, MAP, minimum order)</h4><ul>${sc.policies.map((x) => `<li><b>${esc(x.kind)}:</b> “${esc(x.text)}” <span class="sub">${extLink(x.source, 'source')}</span></li>`).join('')}</ul>` : '<p class="small muted">No sentence about Amazon resale, MAP or minimum orders on these pages — ask the brand.</p>'}
      ${sc.skipped.length ? `<details class="small"><summary>${sc.skipped.length} page(s) not read</summary><ul>${sc.skipped.map((s) => `<li>${extLink(s.url)} — ${esc(s.why)}</li>`).join('')}</ul></details>` : ''}</div>`;
  }
  function supplierSection(g) {
    const list = (St().suppliers.list || []).filter((s) => s.products.some((p) => (g.asin && p.asin === g.asin) || (p.upc && g.upcs.includes(p.upc))));
    return `<section class="pd-sec"><h3>Suppliers for this product</h3>
      ${list.length ? `<ul>${list.map((s) => `<li><b>${esc(s.name)}</b> <span class="muted small">${esc(s.type)} · ${esc(s.response)} · wholesale: ${esc(s.application)} · Amazon resale: ${esc(s.amazon)}</span> <button type="button" class="ghost small" data-pd="opensup" data-v="${esc(s.id)}">Open</button></li>`).join('')}</ul>`
        : '<p class="small muted">No supplier linked yet. Use <b>Save supplier</b> above, or link this product from Winning Products → Suppliers.</p>'}</section>`;
  }
  function footer(g) {
    const r = g.r;
    const can = r && r.verified && r.kind !== 'buy' && r.kind !== 'testbuy';
    const onList = r && r.buyStatus;
    return `<div class="pd-foot">${onList ? '<button type="button" class="primary" data-pd="openbuy">Open in Buy List</button>'
      : can ? '<button type="button" class="primary" data-pd="tobuy">Save to Buy List</button>'
        : `<button type="button" class="primary" disabled title="Needs a verified deal first">Save to Buy List</button><span class="small muted">Needs a confirmed match, purchase cost, Amazon price and fees first.</span>`}
      ${g.asin ? '<button type="button" class="ghost" data-pd="dealcheck">Open in Deal Check</button>' : ''}</div>`;
  }

  // ---------- identify a saved retailer product (picture, UPC, brand) ----------
  // Explains why details are missing, then looks the product up on UPCitemdb (free) by UPC or by name.
  // Candidates are shown with their evidence; nothing is applied until you click "Use", and an
  // Amazon match is never confirmed here.
  function identifySection(g) {
    const it = g.r && g.r.it;
    if (!it) return '';
    const read = Object.keys(it.fieldSrc || {}).filter((f) => (it.fieldSrc || {})[f] === 'page');
    const code = it.upc || it.ean || it.gtin || null;
    const missing = [!g.image && 'picture', !code && 'UPC/EAN', !(it.brand || g.brand) && 'brand'].filter(Boolean);
    const lead = (it.candidates || []).find((c) => !c.rejectedAt && c.asin);
    const why = [];
    if (missing.length) why.push(`The ${esc(it.store || 'store')} page reading on ${esc(new Date(it.readAt || it.createdAt).toLocaleDateString())} recorded only ${read.length ? esc(read.join(' and ')) : 'what you typed'}${missing.length ? ` — no ${esc(missing.join(', '))}` : ''}. Sending that store page again from Edge (extension 1.4.0 also reads the picture and UPC when the page has them) can fill them in.`);
    if (!(g.p && Core.amazonPrice(g.p))) why.push(lead ? `No Amazon price is recorded because the Amazon listing ${esc(lead.asin)} is only a possible match (not confirmed), and its price has not been read: open it on Amazon and send the page from Edge, or connect Keepa.` : 'No Amazon price is recorded because no Amazon listing is linked yet. Search Amazon by its UPC or name, then confirm the exact listing and pack size in Deal Check.');
    const res = P.ident && P.ident.id === it.id ? P.ident : null;
    let list = '';
    if (res && res.busy) list = '<p class="small muted">Looking it up on UPCitemdb…</p>';
    else if (res && res.error) list = `<p class="small neg">${esc(res.error)}</p>`;
    else if (res && !res.items.length) list = `<p class="small muted">UPCitemdb has no product for this ${res.by === 'upc' ? 'UPC' : 'name'}. Nothing was changed.</p>`;
    else if (res) {
      list = `<div class="upc-cands">${res.items.map((c, i) => {
        const ev = [];
        if (res.by === 'upc') ev.push('<b>Same UPC</b>');
        if (c.model && it.itemId && String(c.model) === String(it.itemId)) ev.push(`<b>Same ${esc(it.store)} item number (${esc(it.itemId)})</b>`);
        const sim = Math.round(Core.similarity(c.title || '', it.title || '') * 100);
        ev.push(`title ${sim}% similar`);
        if (c.asin) ev.push(`UPCitemdb lists Amazon ASIN ${esc(c.asin)} (not confirmed)`);
        return `<div class="upc-cand">${c.images[0] ? `<img class="thumb" src="${esc(c.images[0])}" alt="" referrerpolicy="no-referrer">` : '<span class="thumb noimg">No picture</span>'}
          <span>${esc(c.title || '—')}<span class="sub">${esc([c.brand, c.size, c.color].filter(Boolean).join(' · '))}${c.upc ? ' · UPC ' + esc(c.upc) : ''}</span><span class="sub">${ev.join(' · ')}</span></span>
          <button type="button" class="ghost small" data-pd="ident-use" data-i="${i}">Use ${esc([c.images[0] && 'picture', !code && c.upc && 'UPC', !it.brand && c.brand && 'brand'].filter(Boolean).join(', ') || 'details')}</button></div>`;
      }).join('')}</div><p class="small muted">From UPCitemdb, ${esc(ago(res.at))}. Pictures come from retailer listings. Check that it is the same product, size and pack before using it.</p>`;
    }
    if (!missing.length && !why.length) return '';
    return `<section class="pd-sec"><h3>Identify this product <span class="muted small">— ${missing.length ? 'missing ' + esc(missing.join(', ')) : 'details complete'}</span></h3>
      ${why.map((w) => `<p class="small">${w}</p>`).join('')}
      <div class="row-acts">${code ? `<button type="button" class="primary" data-pd="ident-upc">Look up UPC ${esc(code)}</button>` : ''}
        <button type="button" class="${code ? 'ghost' : 'primary'}" data-pd="ident-name">Search UPCitemdb by name</button>
        ${it.url ? extLink(it.url, 'Open the ' + (it.store || 'store') + ' page') : ''}</div>${list}</section>`;
  }
  async function identify(g, by) {
    const it = g.r && g.r.it; if (!it) return;
    const code = it.upc || it.ean || it.gtin;
    P.ident = { id: it.id, by, busy: true, items: [] }; render();
    try {
      const q = by === 'upc' ? '/api/upc/lookup?upc=' + encodeURIComponent(code) : '/api/upc/search?s=' + encodeURIComponent(String(it.title || '').replace(/[,:|].*$/, '').slice(0, 80));
      const r = await api(q);
      // Put the picture from the product's own store first (Target's picture for a Target product).
      const own = { walmart: 'i5.walmartimages.com', target: 'target.scene7.com' }[String(it.store || '').toLowerCase()];
      const items = (r.items || []).map((x) => Core.upcItem(x)).filter(Boolean).slice(0, 6);
      if (own) for (const c of items) c.images.sort((x, y) => (new URL(y).hostname === own) - (new URL(x).hostname === own));
      P.ident = { id: it.id, by, at: r.at, items };
    } catch (e) { P.ident = { id: it.id, by, error: e.status === 403 ? e.message : 'UPCitemdb lookup failed: ' + e.message, items: [] }; }
    render();
  }
  function useIdent(g, i) {
    const it = g.r && g.r.it; const c = P.ident && P.ident.items[i];
    if (!it || !c) return;
    const done = [];
    it.fieldSrc = Object.assign({}, it.fieldSrc);
    if (c.images[0]) { it.image = c.images[0]; it.fieldSrc.image = 'upcitemdb'; done.push('picture'); }
    if (!(it.upc || it.ean || it.gtin) && c.upc) { it.upc = c.upc; it.fieldSrc.upc = 'upcitemdb'; done.push('UPC ' + c.upc); }
    if (!it.brand && c.brand) { it.brand = c.brand; it.fieldSrc.brand = 'upcitemdb'; done.push('brand'); }
    it.updatedAt = new Date().toISOString();
    St().save('retail-items');
    P.cur = Object.assign({}, P.cur, { image: it.image, upc: it.upc || P.cur.upc, brand: it.brand || P.cur.brand });
    render();
    showBanner(done.length ? `Saved the ${esc(done.join(', '))} from UPCitemdb on your ${esc(it.store || '')} product. The Amazon match is still not confirmed.` : 'Nothing new to add.');
  }

  // ---------- history: dated readings from pages you collected, files you imported and data sources ----------
  function historySection(g) {
    if (!g.asin) return '';
    const h = Core.historyOf(St().observations, g.asin);
    if (!h.obs.length) return `<section class="pd-sec"><h3>History</h3><p class="small muted">No readings saved yet. Each time you collect this product’s Amazon page or a list it’s on, import a file with it, or fetch it from a data source, DealShelf keeps a dated reading here.</p></section>`;
    const d = (iso) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    const ch = [];
    if (h.price) ch.push(`Price ${money(h.price.first)} (${esc(d(h.price.firstAt))}) → ${money(h.price.last)} (${esc(d(h.price.lastAt))})`);
    if (h.bsr) ch.push(`Best Sellers Rank #${h.bsr.first.toLocaleString('en-US')} → #${h.bsr.last.toLocaleString('en-US')}${h.bsr.last < h.bsr.first ? ' (selling better)' : h.bsr.last > h.bsr.first ? ' (selling less)' : ''}`);
    if (h.listRank) ch.push(`Best Sellers list position #${h.listRank.first} → #${h.listRank.last}`);
    if (h.reviews) ch.push(`Ratings ${h.reviews.first.toLocaleString('en-US')} → ${h.reviews.last.toLocaleString('en-US')} (+${(h.reviews.last - h.reviews.first).toLocaleString('en-US')})`);
    const c = (v, f) => (v == null ? '<span class="na">—</span>' : f ? f(v) : esc(v));
    return `<section class="pd-sec" id="pd-history"><h3>History <span class="muted small">— ${h.obs.length} dated reading${h.obs.length === 1 ? '' : 's'}</span></h3>
      <div class="pd-chart" id="pdChart"></div>
      <details class="pd-readings"><summary>All readings</summary>
      ${ch.length ? `<p class="small">${ch.join(' · ')}</p>` : '<p class="small muted">Collect or import this product again later to see how its price and rank change.</p>'}
      <div class="table-wrap"><table class="data pd-table small"><thead><tr><th>When</th><th>Source</th><th class="num">Price</th><th class="num">List #</th><th class="num">BSR</th><th class="num">Rating</th><th class="num">Ratings</th><th class="num">Bought / est.</th></tr></thead><tbody>
      ${h.obs.slice(0, 25).map((o) => `<tr><td>${esc(new Date(o.at).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }))}</td><td>${esc(o.src)}<span class="sub">${esc(Core.ORIGIN_LABEL[o.origin] || '')}</span></td>
        <td class="num">${c(o.price, money)}</td><td class="num">${c(o.listRank, (v) => '#' + v)}</td><td class="num">${c(o.bsr, (v) => '#' + v.toLocaleString('en-US'))}${o.bsrCategory ? `<span class="sub">${esc(o.bsrCategory)}</span>` : ''}</td>
        <td class="num">${c(o.rating)}</td><td class="num">${c(o.reviews, (v) => v.toLocaleString('en-US'))}</td><td class="num">${o.bought != null ? esc(o.bought.toLocaleString('en-US')) + '+ bought' : o.estSales != null ? esc(o.estSales.toLocaleString('en-US')) + ' est. (file)' : c(null)}</td></tr>`).join('')}
      </tbody></table></div>${h.obs.length > 25 ? `<p class="small muted">Showing the newest 25 of ${h.obs.length}.</p>` : ''}</details></section>`;
  }

  // ---------- possible Amazon listings for your retailer or scanned product ----------
  // Compares it with Amazon listings DealShelf already has: products you collected or imported into Discover,
  // Amazon pages you sent, and the ASIN UPCitemdb lists for its UPC. Adding one makes it a possible match
  // (Needs review); confirming the exact listing and pack stays in Deal Check.
  function amazonPool(extra) {
    const pool = [];
    for (const d of St().discover || []) pool.push({ asin: d.asin, title: d.title, brand: d.brand, image: d.image, upcs: d.upcs || [], packCount: d.packCount, src: (d.seen && d.seen[0] && d.seen[0].src) || 'Discover' });
    for (const it of Object.values(St().items || {})) pool.push({ asin: it.asin, title: it.title, brand: it.brand, model: it.model, size: it.size, color: it.color, image: it.image, upcs: it.upcs || [], packCount: it.packCount, src: it.amazonPage ? 'Amazon page you sent' : 'Saved Amazon product' });
    return (extra || []).concat(pool);
  }
  function listingsSection(g) {
    const it = g.r && g.r.it;
    if (!it || Core.retailStatus(it) === 'confirmed') return '';
    const extra = P.ident && P.ident.id === it.id ? (P.ident.items || []).filter((c) => c.asin).map((c) => ({ asin: c.asin, title: c.title, brand: c.brand, upcs: c.upc ? [c.upc] : [], image: c.images[0] || null, src: 'UPCitemdb lists this ASIN' })) : [];
    const r = { upc: it.upc || it.ean || it.gtin, brand: it.brand, model: it.model, size: it.size, color: it.color, variant: it.variant, packCount: it.packCount, title: it.title };
    const cands = Core.amazonCandidates(r, amazonPool(extra), { max: 6 });
    const have = new Set((it.candidates || []).filter((c) => !c.rejectedAt).map((c) => c.asin));
    P.listings = { id: it.id, cands };
    return `<section class="pd-sec"><h3>Possible Amazon listings <span class="muted small">— from listings you collected, imported or sent</span></h3>
      ${cands.length ? `<p class="small muted">Ranked by UPC, brand and model number, exact title, then size, color and pack. A suggestion is not a match: compare the listing and its pack size before confirming in Deal Check.</p>
      <table class="data pd-table"><thead><tr><th>Amazon listing</th><th>Confidence</th><th>Agrees</th><th>Differs / unknown</th><th></th></tr></thead><tbody>
      ${cands.map((m, i) => `<tr><td>${m.image ? `<img class="win-img" src="${esc(m.image)}" alt="" referrerpolicy="no-referrer">` : ''}${esc(m.title || 'Amazon listing ' + m.asin)}<span class="sub">${extLink('https://www.amazon.com/dp/' + m.asin, m.asin)} · ${esc(m.src || '')}</span></td>
        <td><b>${esc(m.c.level)}</b><span class="sub">${esc(m.c.basis)}</span></td><td class="small">${m.c.agree.map(esc).join(', ') || '—'}</td>
        <td class="small">${m.c.conflicts.map((x) => `<span class="neg">${esc(x)}</span>`).join(', ')}${m.c.unknown.length ? ` <span class="muted">${m.c.unknown.map(esc).join(', ')} unknown</span>` : ''}</td>
        <td>${have.has(m.asin) ? '<span class="small muted">Already a possible match</span>' : `<button type="button" class="ghost small" data-pd="addcand" data-i="${i}">Add as possible match</button>`}</td></tr>`).join('')}</tbody></table>`
      : `<p class="small muted">None of the Amazon listings DealShelf has (${(St().discover || []).length} in Discover, ${Object.keys(St().items || {}).length} saved) look like this product. Search Amazon by its UPC or exact title, then collect the listing’s page in Edge.</p>`}
      <div class="row-acts">${Core.amazonSearches(r).filter((x) => x.url).slice(0, 3).map((x) => extLink(x.url, x.label)).join(' ')}</div></section>`;
  }

  function render() {
    const g = gather(P.cur);
    P.g = g;
    $('#pdBody').innerHTML = overview(g) + identifySection(g) +
      `<div class="pd-explain small">A <b>best seller</b> sells a lot on Amazon. A <b>resale opportunity</b> also needs a supplier price low enough after Amazon’s fees, permission to sell the brand, and room among the other sellers. DealShelf shows them separately.</div>` +
      listingsSection(g) + salesSection(g) + historySection(g) + resaleSection(g) + matchSection(g) + wtbSection(g) + brandSection(g) + supplierSection(g) + footer(g);
    calcOut();
    // Section navigation, built from the sections this product has.
    const body = $('#pdBody');
    const secs = [...body.querySelectorAll('.pd-sec > h3')];
    secs.forEach((h, i) => { h.parentElement.id = h.parentElement.id || 'pdsec' + i; });
    const nav = document.createElement('nav'); nav.className = 'pd-nav'; nav.setAttribute('aria-label', 'Sections');
    nav.innerHTML = secs.map((h) => `<button type="button" data-pdnav="${h.parentElement.id}">${esc((h.firstChild && h.firstChild.textContent || h.textContent).trim())}</button>`).join('');
    const figs = body.querySelector('.pd-figs'); if (figs && secs.length) figs.after(nav);
    nav.addEventListener('click', (e) => { const b = e.target.closest('[data-pdnav]'); const t = b && document.getElementById(b.dataset.pdnav); if (t) t.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
    const pc = $('#pdChart');
    if (pc && window.TrendChart && g.asin) {
      const rec = ((g.p && g.p.priceHistory) || []).map((h) => ({ at: h.at, value: h.value, srcLabel: 'Price you recorded' }));
      window.TrendChart.render(pc, window.TrendChart.metricsFrom(Core.historyOf(St().observations, g.asin).obs, rec));
    }
  }
  function open(q) {
    P.cur = q || {};
    const dlg = $('#prodDialog');
    render();
    if (!dlg.open) dlg.showModal();
    dlg.scrollTop = 0;
  }

  // ---------- brand actions ----------
  function saveBrand(name, patch) {
    const k = brandKey(name);
    if (!k) return null;
    const all = brandsStore();
    const asin = P.g && (P.g.asin || P.cur.key || null);
    if (asin) for (const b of Object.values(all)) if (b.asins && brandKey(b.name) !== k) b.asins = b.asins.filter((a) => a !== asin);
    const prev = all[k] || {};
    all[k] = Object.assign({ name }, prev, patch, { asins: [...new Set([...(prev.asins || []), ...(asin ? [asin] : [])])], updatedAt: new Date().toISOString() });
    St().save('suppliers');
    return all[k];
  }
  async function lookupBrand() {
    const name = $('#pdBrand').value.trim();
    if (name.length < 2) return showBanner('Type the brand name first.', 'error');
    $('#pdWd').innerHTML = '<p class="small muted">Looking up on Wikidata…</p>';
    try {
      const res = await api('/api/brand/wikidata?q=' + encodeURIComponent(name));
      P.brandRes = res.results;
      if (!res.results.length) { $('#pdWd').innerHTML = `<p class="small">Wikidata has no record named “${esc(name)}”. Many smaller brands aren’t listed — use the manual research links below.</p>`; return; }
      const card = (w) => `<div class="pd-wd-pick">${brandCard(w)}<button type="button" class="ghost small" data-pd="pickwd" data-i="${res.results.indexOf(w)}">This is the brand</button></div>`;
      const biz = res.results.filter((w) => w.isBusiness).slice(0, 5);
      const other = res.results.filter((w) => !w.isBusiness).slice(0, 5);
      $('#pdWd').innerHTML = (biz.length
        ? `<p class="small muted">Wikidata brand / company records for “${esc(name)}”${res.cached ? ' (saved lookup)' : ''}. Pick the one that is this brand — nothing is used until you pick.</p>${biz.map(card).join('')}`
        : `<p class="small"><b>Wikidata has no brand or company record named “${esc(name)}”.</b> Many smaller brands aren’t listed. Enter the official website from the product packaging or the Amazon listing’s brand store below, or use the manual research links.</p>`) +
        (other.length ? `<details class="small"><summary>${other.length} other Wikidata record${other.length === 1 ? '' : 's'} with this name (not companies)</summary>${other.map(card).join('')}</details>` : '');
    } catch (e) { $('#pdWd').innerHTML = `<p class="small neg">Wikidata lookup failed: ${esc(e.message)}</p>`; }
  }
  async function scanBrandSite() {
    const url = $('#pdSite').value.trim();
    const name = $('#pdBrand').value.trim();
    if (!url) return showBanner('Enter the brand’s official website first (from the Wikidata record or the brand’s packaging).', 'error');
    if (P.busy) return null;
    P.busy = true;
    $('#pdScan').innerHTML = '<p class="small muted">Reading the website… (up to about 30 seconds)</p>';
    try {
      const sc = await api('/api/brand/site', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }) });
      if (name) saveBrand(name, { website: url, scan: sc });
      render();
    } catch (e) { $('#pdScan').innerHTML = `<p class="small neg">Could not read the website: ${esc(e.message)}</p>`; }
    finally { P.busy = false; }
    return null;
  }

  // ---------- events ----------
  $('#prodDialog').addEventListener('input', (e) => { if (e.target.closest('.pd-calc')) calcOut(); });
  $('#prodDialog').addEventListener('click', async (e) => {
    if (e.target.closest('[data-pdclose]')) return $('#prodDialog').close();
    const b = e.target.closest('[data-pd]');
    if (!b) return null;
    const g = P.g; const k = b.dataset.pd;
    if (k === 'ident-upc' || k === 'ident-name') return identify(g, k === 'ident-upc' ? 'upc' : 'name');
    if (k === 'ident-use') return useIdent(g, +b.dataset.i);
    if (k === 'addcand') {
      const m = P.listings && P.listings.cands[+b.dataset.i];
      if (!m || !A.addAmazonCandidate) return null;
      A.addAmazonCandidate(P.listings.id, m.asin, 'you');
      render();
      return showBanner(`Added Amazon ${esc(m.asin)} as a <b>possible match</b> (Needs review). Open it in Deal Check to compare the listing and pack size, then confirm it there if it’s the same product.`);
    }
    if (k === 'wd') return lookupBrand();
    if (k === 'scan') return scanBrandSite();
    if (k === 'pickwd') {
      const w = P.brandRes && P.brandRes[+b.dataset.i];
      const name = $('#pdBrand').value.trim() || w.name;
      saveBrand(name, { wikidata: w, website: (brandsStore()[brandKey(name)] || {}).website || w.websites[0] || '' });
      if (!g.brand && g.asin) { const it = A.ensureItem(g.asin); it.brand = name; it.fieldSrc = Object.assign({}, it.fieldSrc, { brand: 'manual' }); St().save('amazon-items'); }
      return render();
    }
    if (k === 'copy') { try { await navigator.clipboard.writeText(b.dataset.v); showBanner('Copied ' + esc(b.dataset.v)); } catch { prompt('Copy this email address:', b.dataset.v); } return null; }
    if (k === 'inquiry' || k === 'savesup') {
      const name = $('#pdBrand').value.trim() || g.brand || '';
      const br = brandsStore()[brandKey(name)] || {};
      const sc = br.scan && !br.scan.error ? br.scan : null;
      const sup = A.supplierFromBrand({ name, website: $('#pdSite').value.trim() || br.website || null, scan: sc, product: { asin: g.asin, upc: g.upcs[0] || null, title: g.title } });
      if (k === 'savesup') { $('#prodDialog').close(); return A.editSupplier(sup.id); }
      return A.composeInquiry(sup.id, { to: b.dataset.v || null, products: [{ title: g.title, upc: g.upcs[0] || null }] });
    }
    if (k === 'opensup') { $('#prodDialog').close(); return A.editSupplier(b.dataset.v); }
    if (k === 'dealcheck') { $('#prodDialog').close(); return A.openDealCheck(g.asin, g.r && g.r.x ? g.r.x.ov : undefined); }
    if (k === 'tobuy') { A.finderToBuyList(g.r.x); return render(); }
    if (k === 'openbuy') { $('#prodDialog').close(); A.switchTab('buy'); const q = $('#buyQ'); if (q) { q.value = g.asin || ''; q.dispatchEvent(new Event('input', { bubbles: true })); } return null; }
    if (k === 'research-next') { $('#prodDialog').close(); A.switchTab('winners'); if (A.showWinView) A.showWinView('research'); const q = $('#wq'); if (q) { q.value = g.asin || g.upcs[0] || ''; q.dispatchEvent(new Event('input', { bubbles: true })); } return null; }
    if (k === 'cand') {
      const m = (P.cands || [])[+b.dataset.i];
      const it = m && (St().retail || []).find((x) => x.id === m.id);
      $('#prodDialog').close();
      if (it) { A.setActiveRetail(it.id); A.switchTab('single'); const s = $('#verifySection'); if (s) s.scrollIntoView({ block: 'start' }); }
      return null;
    }
    return null;
  });
  A.openProductDetail = open;
})();
