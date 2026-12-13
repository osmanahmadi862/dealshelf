// Data sources and integrations: every provider DealShelf can use, with its cost, permissions, limits,
// connection status, last successful request, last error and a Test connection button.
// Credentials are sent once to the local server, which tests them and keeps them in .env.
(() => {
  'use strict';
  const A = window.APD;
  const { $, esc, ago, showBanner } = A;
  const S = { list: [], busy: null };
  const STATE = {
    connected: ['Connected', 'v-confirmed'], configured: ['Set up — not tested yet', 'v-uncertain'], error: ['Last request failed', 'v-different'],
    'not-configured': ['Not connected', 'v-uncertain'], off: ['Turned off', 'v-uncertain'], available: ['Available', 'v-confirmed'],
    'not-used': ['Not used yet', 'v-uncertain'], 'needs-access': ['Requires external access', 'v-different'], discontinued: ['Discontinued by Amazon', 'v-different'],
  };
  const link = (u, t) => (u && /^https:\/\//.test(u) ? `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(t || new URL(u).hostname)} ↗</a>` : u ? esc(u) : '—');

  async function load() {
    if (window.DEALSHELF_PHONE) { // No server on the phone: these connections belong to DealShelf on the computer.
      const body = $('#srcBody');
      if (body) body.innerHTML = '<section class="card"><p>Connections (Seller API, Edge extension, file import, UPCitemdb) are set up in DealShelf on your computer. The phone app keeps its data on this phone and looks up barcodes in the free Open Food / Products Facts databases.</p></section>';
      return;
    }
    try { const r = await A.api('/api/providers'); S.list = r.providers; S.err = null; }
    catch (e) { S.err = e.message; }
    render();
  }
  function render() {
    const body = $('#srcBody'); if (!body) return;
    if (S.err) { body.innerHTML = `<section class="card"><p class="neg">Couldn’t read the data sources: ${esc(S.err)}. If DealShelf was updated, restart it (close the DealShelf window, then double-click start-dashboard.cmd).</p></section>`; return; }
    const MONO = { keepa: ['K', '#f0a030'], spapi: ['SP', '#232f3e'], extension: ['E', '#0c7a55'], fileimport: ['CSV', '#2f7d4f'], upcitemdb: ['UPC', '#2f5aa8'], wikidata: ['W', '#990000'], brandsite: ['B', '#6b5b95'], creators: ['C', '#8a6d3b'], amazonrss: ['RSS', '#c45500'] };
    const PAID = (p) => /paid|subscription|€|\$/i.test(p.access) && !/free/i.test(p.access) ? 'Paid' : /free/i.test(p.access) ? 'Free' : '';
    // Keepa goes last while it isn't used, so the free sources lead.
    const list = S.list.slice().sort((x, y) => (x.id === 'keepa' && x.status.state !== 'connected') - (y.id === 'keepa' && y.status.state !== 'connected'));
    body.innerHTML = `<div class="conn-grid">${list.map((p) => {
        const st = STATE[p.status.state] || [p.status.state, 'v-uncertain'];
        const err = p.status.lastError && (!p.status.lastOk || p.status.lastErrorAt > p.status.lastOk) ? `<span class="neg">${esc(p.status.lastError)}</span> <span class="sub">${esc(ago(p.status.lastErrorAt))}</span>` : p.status.lastError ? `<span class="muted">${esc(p.status.lastError)}</span> <span class="sub">${esc(ago(p.status.lastErrorAt))} (resolved since)</span>` : '<span class="na">None</span>';
        const acts = [];
        if (!['creators'].includes(p.id)) acts.push(`<button type="button" class="ghost small" data-srctest="${esc(p.id)}" ${S.busy ? 'disabled' : ''}>${S.busy === p.id ? 'Testing…' : 'Test connection'}</button>`);
        if (p.id === 'keepa') acts.push('<button type="button" class="ghost small" data-srckeepa>Set Keepa key</button>');
        if (p.id === 'spapi') acts.push('<button type="button" class="primary small" data-srcspapi>Set up SP-API</button>');
        if (p.id === 'upcitemdb') acts.push('<button type="button" class="ghost small" data-srcupc>Turn on/off</button>');
        const m = MONO[p.id] || [p.name.slice(0, 1), '#5e584c'];
        const cost = PAID(p);
        return `<article class="conn-card conn-${esc(p.status.state)}" data-src="${esc(p.id)}">
          <header><span class="conn-logo" style="--c:${m[1]}" aria-hidden="true">${esc(m[0])}</span>
            <div class="conn-name"><b>${esc(p.name)}</b><span>${cost ? `<i class="conn-cost ${cost.toLowerCase()}">${cost}</i>` : ''}${esc(p.access)}</span></div></header>
          <div class="conn-status"><span class="vpill ${st[1]}">${esc(st[0])}</span><span class="sub">${esc(p.status.detail || '')}</span>${p.status.usage ? `<span class="sub">${esc(p.status.usage)}</span>` : ''}</div>
          <ul class="src-list">${p.features.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>
          <dl class="conn-meta"><div><dt>Last success</dt><dd>${p.status.lastOk ? `<span title="${esc(new Date(p.status.lastOk).toLocaleString())}">${esc(ago(p.status.lastOk))}</span>` : '<span class="na">Never</span>'}</dd></div>
            <div><dt>Last error</dt><dd class="small">${err}</dd></div></dl>
          <details class="conn-more"><summary>Permissions, limits and links</summary>
            <p class="small"><b>Required permissions:</b> ${esc(p.permissions)}</p><p class="small"><b>API limits:</b> ${esc(p.limits)}</p>
            <p class="small">${link(p.website, 'Official website')}${p.docs ? ' · ' + link(p.docs, 'API documentation') : ''}</p></details>
          <footer class="acts">${acts.join('')}</footer></article>`;
      }).join('')}</div>
      <p class="small muted">A source shows “Connected” only after a real request to it has succeeded. Keys are kept in the .env file on this computer and never sent to this page. Each provider is a separate module on the server (lib/providers.js).</p>`;
  }
  async function test(id) {
    S.busy = id; render();
    try {
      const r = await A.api('/api/providers/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) });
      S.list = r.providers;
      showBanner(esc(r.message), r.ok ? undefined : 'error');
    } catch (e) { showBanner(esc(e.message), 'error'); }
    finally { S.busy = null; render(); document.dispatchEvent(new Event('apd:providers')); }
  }
  $('#srcBody').addEventListener('click', (e) => {
    const t = e.target.closest('[data-srctest]'); if (t) return test(t.dataset.srctest);
    if (e.target.closest('[data-srckeepa]')) { A.switchTab('settings'); const k = $('#keyInput'); if (k) { k.scrollIntoView({ block: 'center' }); k.focus(); } return null; }
    if (e.target.closest('[data-srcspapi]')) { $('#spapiCard').scrollIntoView({ block: 'start' }); $('#spId').focus(); return null; }
    if (e.target.closest('[data-srcupc]')) { A.switchTab('settings'); const u = $('#setUpcDb'); if (u) u.scrollIntoView({ block: 'center' }); }
    return null;
  });
  $('#srcReload').addEventListener('click', load);
  $('#spapiForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const m = $('#spMsg'); m.className = 'small muted'; m.textContent = 'Testing with Amazon…';
    try {
      const r = await A.api('/api/settings/spapi', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clientId: $('#spId').value, clientSecret: $('#spSecret').value, refreshToken: $('#spToken').value }) });
      $('#spSecret').value = ''; $('#spToken').value = '';
      S.list = r.providers; render();
      m.className = 'small ' + (r.test && r.test.ok ? 'pos' : 'neg');
      m.textContent = r.test && r.test.ok ? 'Saved. ' + r.test.message : 'Saved, but the catalog test failed: ' + (r.test ? r.test.message : '');
      document.dispatchEvent(new Event('apd:providers'));
    } catch (err) { m.className = 'small neg'; m.textContent = err.message + ' Nothing was saved.'; }
  });
  $('#spClear').addEventListener('click', async () => {
    if (!confirm('Remove the SP-API credentials from this computer? You can add them again later.')) return;
    try { const r = await A.api('/api/settings/spapi', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clear: true }) }); S.list = r.providers; render(); $('#spMsg').textContent = 'Removed.'; document.dispatchEvent(new Event('apd:providers')); }
    catch (err) { $('#spMsg').textContent = err.message; }
  });
  document.addEventListener('apd:tab', (e) => { if (e.detail === 'sources') load(); });
  A.loadDataSources = load;
})();
