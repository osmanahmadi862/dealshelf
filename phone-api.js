// DealShelf phone app: answers the page's /api/* requests on the phone itself, so DealShelf runs with
// no computer and no server. Loaded only in the phone build (tools/build-phone.js), before app.js.
// Your saved data is kept in this browser's storage (IndexedDB) on this phone. When online,
// a scanned barcode number can be sent to the public Open Facts catalogs for item details.
// Keepa, the UPCitemdb lookup and short-link opening need DealShelf's server on a computer, so here
// they answer with a clear "not available on the phone" message instead of guessing.
(() => {
  'use strict';
  window.DEALSHELF_PHONE = true;
  document.documentElement.classList.add('phone-app');

  const STORES = ['amazon-items', 'supplier-lists', 'offers', 'buy-list', 'match-decisions', 'retail-items', 'test-buys', 'discover', 'suppliers'];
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
  // Offline copy and updates. A new version downloads in the background whenever the app is opened or
  // brought back to the screen. When it is ready: reload right away if you haven't started using the page
  // yet, otherwise show a bar to load it when you're ready. Your saved data is not affected either way.
  const versionMeta = document.querySelector('meta[name="dealshelf-version"]');
  const pageVersion = versionMeta ? versionMeta.content : null;
  const openedAt = Date.now();
  let touched = false;
  ['pointerdown', 'keydown'].forEach((ev) => window.addEventListener(ev, () => { touched = true; }, { capture: true, once: true }));
  const reloadSoon = () => setTimeout(() => location.reload(), 700); // lets the last save finish
  function updateBar() {
    if (document.querySelector('.update-bar')) return;
    const bar = document.createElement('div');
    bar.className = 'update-bar';
    bar.setAttribute('role', 'status');
    bar.innerHTML = 'A new version of DealShelf is ready. Your data stays as it is. <button type="button" class="primary">Load it now</button>';
    bar.querySelector('button').addEventListener('click', () => { bar.querySelector('button').disabled = true; reloadSoon(); });
    document.body.insertBefore(bar, document.body.firstChild);
  }
  const sw = { reg: null, state: 'Not checked yet', at: null };
  function showVersion() {
    const el = document.getElementById('appVersion');
    if (!el) return;
    el.innerHTML = '';
    el.append(`App version ${pageVersion || 'unknown'} · updates: ${sw.state}${sw.at ? ' (' + new Date(sw.at).toLocaleString() + ')' : ''} `);
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'link'; b.textContent = 'Check for updates';
    b.addEventListener('click', () => check(true));
    el.append(b);
  }
  async function check(byYou) {
    if (!sw.reg) return;
    sw.state = 'checking…'; showVersion();
    try {
      await sw.reg.update();
      const busy = sw.reg.installing || sw.reg.waiting;
      sw.state = busy ? 'new version downloading — it loads by itself' : 'this is the newest version';
    } catch { sw.state = navigator.onLine ? 'check failed, will try again' : 'offline, will check when online'; }
    sw.at = Date.now(); showVersion();
    void byYou;
  }
  if ('serviceWorker' in navigator && window.isSecureContext) {
    const hadController = Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController) return; // first install: the page is already the newest
      if (!touched && Date.now() - openedAt < 20000) reloadSoon(); else updateBar();
    });
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').then((reg) => {
        sw.reg = reg;
        check(false);
        document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(false); });
        setInterval(() => check(false), 30 * 60 * 1000);
      }).catch(() => { sw.state = 'not available in this browser'; showVersion(); });
      showVersion();
    });
  }
})();
