// Free public catalog lookup for a scanned barcode, on the computer and on the phone.
// Only the barcode number is sent, to the Open Facts catalogs (Open Products Facts, Open Food Facts,
// Open Beauty Facts), while online. They are free, community-made, need no key, and ask apps to stay
// under about 100 product reads a minute: DealShelf reads one barcode at a time and keeps the
// answer for days, so it stays far below that.
// A catalog may have no record. It never identifies an Amazon listing and never gives a price.
// No photo is uploaded.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ProductLookup = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const SOURCES = [
    ['Open Products Facts', 'https://world.openproductsfacts.org'],
    ['Open Food Facts', 'https://world.openfoodfacts.org'],
    ['Open Beauty Facts', 'https://world.openbeautyfacts.org'],
  ];
  const TIMEOUT_MS = 6000;
  const fields = 'code,product_name,product_name_en,generic_name,generic_name_en,brands,image_front_url,image_url,categories,quantity';
  const keyFor = (code) => 'dealshelf:catalog:' + String(code).replace(/\D/g, '').replace(/^0+/, '');
  const clip = (v, n) => { const s = String(v == null ? '' : v).replace(/\s+/g, ' ').trim(); return s ? s.slice(0, n) : null; };

  // Requests the page's security policy refused (otherwise they look like a plain network error).
  const blockedHosts = new Set();
  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('securitypolicyviolation', (e) => {
      try { blockedHosts.add(new URL(e.blockedURI).host); } catch { /* not a URL */ }
    });
  }

  // Only details for the exact barcode asked for; nothing is filled in when the catalog leaves it blank.
  function parse(raw, code, source) {
    const p = raw && raw.product;
    if (!raw || raw.status !== 1 || !p || String(p.code || '').replace(/^0+/, '') !== String(code).replace(/^0+/, '')) return null;
    const title = clip(p.product_name_en || p.product_name, 300);
    const brand = clip(String(p.brands || '').split(',')[0], 80);
    const image = clip(p.image_front_url || p.image_url, 500);
    const cats = String(p.categories || '').split(',').map((s) => s.trim()).filter((s) => s && !/^[a-z]{2}:/.test(s));
    const category = cats.length ? clip(cats[cats.length - 1], 120) : null;
    const size = clip(p.quantity, 60);
    const description = clip(p.generic_name_en || p.generic_name, 300);
    if (!title && !brand && !image) return null;
    return { title, brand, image, category, size, description, source };
  }

  // Why a catalog couldn't answer, in words a person can act on.
  function failure(name, base, e, res) {
    const host = new URL(base).host;
    if (res) {
      if (res.status === 429) return { name, status: 'limited', detail: `${name} asked DealShelf to slow down (too many lookups). Wait a minute and scan again.` };
      return { name, status: 'error', detail: `${name} answered with an error (HTTP ${res.status}).` };
    }
    if (blockedHosts.has(host)) return { name, status: 'blocked', detail: `This page’s security settings blocked the request to ${name}.` };
    if (e && e.name === 'AbortError') return { name, status: 'timeout', detail: `${name} didn’t answer within ${TIMEOUT_MS / 1000} seconds.` };
    return { name, status: 'error', detail: `${name} couldn’t be reached (no connection, or the site is down).` };
  }

  async function ask(get, name, base, digits) {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), TIMEOUT_MS) : null;
    let res = null;
    try {
      res = await get(base + '/api/v2/product/' + encodeURIComponent(digits) + '.json?fields=' + fields, { signal: ctrl ? ctrl.signal : undefined, headers: { Accept: 'application/json' } });
      // 404 is how these catalogs say "no product with this barcode".
      if (res.status === 404) return { name, status: 'none' };
      if (!res.ok) return failure(name, base, null, res);
      const data = await res.json();
      const item = parse(data, digits, name);
      if (item) item.url = base + '/product/' + encodeURIComponent(digits);
      return item ? { name, status: 'found', item } : { name, status: 'none' };
    } catch (e) {
      // The browser reports a security-policy block just after the request fails: give it a moment.
      if (typeof document !== 'undefined' && !(e && e.name === 'AbortError')) await new Promise((r) => setTimeout(r, 60));
      return failure(name, base, e, null);
    }
    finally { if (timer) clearTimeout(timer); }
  }

  const inFlight = new Map();
  // -> { status: 'found'|'none'|'error'|'offline'|'invalid', item?, checkedAt, cached?, sources: [{name, status, detail?}] }
  async function lookup(code, opts = {}) {
    const digits = String(code || '').replace(/\D/g, '');
    if (!/^\d{8,14}$/.test(digits)) return { status: 'invalid', sources: [] };
    const key = keyFor(digits);
    const store = opts.storage !== undefined ? opts.storage : (typeof localStorage !== 'undefined' ? localStorage : null);
    const now = opts.now || Date.now();
    let cached = null;
    try { cached = store ? JSON.parse(store.getItem(key) || 'null') : null; } catch { /* storage unavailable */ }
    if (!opts.fresh && cached && cached.result && cached.result.sources && now - cached.at < (cached.result.status === 'found' ? 7 : 1) * 864e5) {
      return Object.assign({}, cached.result, { cached: true });
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return { status: 'offline', sources: [], checkedAt: new Date(now).toISOString() };
    if (inFlight.has(digits)) return inFlight.get(digits);
    const get = opts.fetch || fetch;
    const run = (async () => {
      // Ask every catalog at once, so one slow or broken catalog doesn't hold up the others.
      const answers = await Promise.all(SOURCES.map(([name, base]) => ask(get, name, base, digits)));
      const hit = answers.find((a) => a.status === 'found');
      const failed = answers.filter((a) => a.status !== 'found' && a.status !== 'none');
      const sources = answers.map((a) => (a.detail ? { name: a.name, status: a.status, detail: a.detail } : { name: a.name, status: a.status }));
      const result = { status: hit ? 'found' : failed.length ? 'error' : 'none', checkedAt: new Date(now).toISOString(), sources };
      if (hit) result.item = hit.item;
      // Keep answers, not failures: a failed lookup is tried again next time.
      if (store && (hit || !failed.length)) try { store.setItem(key, JSON.stringify({ at: now, result })); } catch { /* storage full */ }
      return result;
    })();
    inFlight.set(digits, run);
    try { return await run; } finally { inFlight.delete(digits); }
  }
  return { lookup, parse, SOURCES, TIMEOUT_MS };
});
