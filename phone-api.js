// DealShelf phone app: answers the page's /api/* requests on the phone itself, so DealShelf runs with
// no computer and no server. Loaded only in the phone build (tools/build-phone.js), before app.js.
// Your data is saved in this browser's storage (IndexedDB) on this phone and is never uploaded.
// Keepa, the UPCitemdb lookup and short-link opening need DealShelf's server on a computer, so here
// they answer with a clear "not available on the phone" message instead of guessing.
(() => {
  'use strict';
  window.DEALSHELF_PHONE = true;
  document.documentElement.classList.add('phone-app');

  const STORES = ['amazon-items', 'supplier-lists', 'offers', 'buy-list', 'match-decisions', 'retail-items', 'test-buys'];
  const NEEDS_COMPUTER = 'needs DealShelf running on a computer. On the phone, record the Amazon price and fees you see by hand.';

  // ---- tiny IndexedDB key/value store ----
  let dbp = null;
  function db() {
    if (!dbp) {
      dbp = new Promise((resolve, reject) => {
        const req = indexedDB.open('dealshelf', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('stores');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error || new Error('This browser blocked storage. Turn off private browsing and try again.'));
      });
    }
    return dbp;
  }
  async function idb(mode, fn) {
    const d = await db();
    return new Promise((resolve, reject) => {
      const tx = d.transaction('stores', mode);
      const r = fn(tx.objectStore('stores'));
      tx.oncomplete = () => resolve(r && 'result' in r ? r.result : undefined);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Saving was cancelled. The phone may be out of storage.'));
    });
  }
  const getStore = (name) => idb('readonly', (s) => s.get(name));
  const putStore = (name, value) => idb('readwrite', (s) => s.put(value, name));

  // Ask the browser not to clear DealShelf's storage when the phone runs low on space.
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

  async function handle(path, opts) {
    const url = new URL(path, location.href);
    const p = url.pathname.replace(/^.*?(\/api\/)/, '/api/');
    const method = ((opts && opts.method) || 'GET').toUpperCase();
    const body = () => { try { return JSON.parse((opts && opts.body) || '{}'); } catch { return null; } };

    const m = p.match(/^\/api\/store\/([a-z-]+)$/);
    if (m) {
      if (!STORES.includes(m[1])) return json(404, { error: 'Unknown store' });
      if (method === 'GET') return json(200, (await getStore(m[1])) || { data: null });
      if (method === 'PUT') {
        const b = body();
        if (!b || typeof b !== 'object' || !('data' in b)) return json(400, { error: 'Expected { data }' });
        await putStore(m[1], { data: b.data, savedAt: new Date().toISOString() });
        return json(200, { ok: true });
      }
      return json(405, { error: 'Method not allowed' });
    }
    if (p === '/api/status') return json(200, { hasKey: false, keyHint: null, tokens: null, keyError: null, phone: true, serverTime: new Date().toISOString() });
    if (p === '/api/ping') return json(200, { app: 'amazon-profit-dashboard', name: 'DealShelf', phone: true });
    if (p === '/api/connections') return json(200, { upcitemdb: { enabled: false, phone: true }, keepa: {} });
    if (p === '/api/settings/keepa-key' || p === '/api/products') return json(400, { error: 'Keepa ' + NEEDS_COMPUTER });
    if (p === '/api/connections/upcitemdb' || p.startsWith('/api/upc/')) return json(403, { error: 'The free UPCitemdb lookup ' + NEEDS_COMPUTER });
    if (p === '/api/resolve') return json(400, { error: 'Short links (amzn.to, a.co) can’t be opened in the phone app. Open the link, then copy the full amazon.com address from the page.' });
    return json(404, { error: 'Unknown API route' });
  }

  // Send DealShelf's own /api/* requests to the phone storage above; everything else is unchanged.
  const realFetch = window.fetch.bind(window);
  window.fetch = (input, opts) => {
    const path = typeof input === 'string' ? input : input && input.url;
    if (typeof path === 'string' && /^\/api\//.test(path)) {
      return handle(path, opts).catch((e) => json(500, { error: 'Could not use this phone’s storage: ' + e.message }));
    }
    return realFetch(input, opts);
  };

  // Works offline after the first visit, and can be installed with "Add to Home Screen".
  if ('serviceWorker' in navigator && window.isSecureContext) {
    window.addEventListener('load', () => { navigator.serviceWorker.register('./sw.js').catch(() => {}); });
  }
})();
