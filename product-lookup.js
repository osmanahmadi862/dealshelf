// Optional public catalog lookup for the phone app. A barcode is sent to Open Products Facts
// and Open Food Facts only while online. These catalogs may have no record; they do not
// identify an Amazon listing or provide a current price. No photo is uploaded.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ProductLookup = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const SOURCES = [
    ['Open Products Facts', 'https://world.openproductsfacts.org'],
    ['Open Food Facts', 'https://world.openfoodfacts.org'],
  ];
  const fields = 'code,product_name,product_name_en,brands,image_front_url,image_url';
  const keyFor = (code) => 'dealshelf:catalog:' + String(code).replace(/\D/g, '').replace(/^0+/, '');
  function parse(raw, code, source) {
    const p = raw && raw.product;
    if (!raw || raw.status !== 1 || !p || String(p.code || '').replace(/^0+/, '') !== String(code).replace(/^0+/, '')) return null;
    const title = String(p.product_name_en || p.product_name || '').trim().slice(0, 300);
    const brand = String(p.brands || '').split(',')[0].trim().slice(0, 80);
    const image = String(p.image_front_url || p.image_url || '');
    if (!title && !brand && !image) return null;
    return { title: title || null, brand: brand || null, image: image || null, source };
  }
  async function lookup(code, opts = {}) {
    const digits = String(code || '').replace(/\D/g, '');
    if (!/^\d{8,14}$/.test(digits)) return { status: 'invalid' };
    const key = keyFor(digits);
    let cached = null;
    try { cached = JSON.parse(localStorage.getItem(key) || 'null'); } catch { /* storage unavailable */ }
    if (cached && Date.now() - cached.at < (cached.result.status === 'found' ? 7 : 1) * 864e5) return cached.result;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return { status: 'offline' };
    const get = opts.fetch || fetch;
    let failed = false;
    for (const [name, base] of SOURCES) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5000);
      try {
        const res = await get(base + '/api/v2/product/' + encodeURIComponent(digits) + '.json?fields=' + fields, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
        if (!res.ok) { failed = true; continue; }
        const data = await res.json();
        const item = parse(data, digits, name);
        if (item) {
          const result = { status: 'found', item };
          try { localStorage.setItem(key, JSON.stringify({ at: Date.now(), result })); } catch { /* storage full */ }
          return result;
        }
      } catch { failed = true; }
      finally { clearTimeout(timer); }
    }
    const result = { status: failed ? 'error' : 'none' };
    if (!failed) try { localStorage.setItem(key, JSON.stringify({ at: Date.now(), result })); } catch { /* storage full */ }
    return result;
  }
  return { lookup, parse };
});
