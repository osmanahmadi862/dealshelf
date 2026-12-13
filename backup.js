// Settings → Your data: save everything to one backup file, or restore one.
// Used to move data between DealShelf on a computer and the DealShelf phone app, and as a manual backup.
// The file stays wherever you save it; DealShelf never uploads it.
(() => {
  'use strict';
  const A = window.APD;
  const { $, esc, Store, showBanner } = A;
  const phone = Boolean(window.DEALSHELF_PHONE);

  // Same mapping as Store.save in app.js: the in-memory data is always the newest.
  function currentStores() {
    return { 'amazon-items': Store.items, 'supplier-lists': Store.lists, offers: Store.offers, 'buy-list': Store.buyList, 'match-decisions': Store.decisions, 'retail-items': Store.retail, 'test-buys': Store.testBuys, discover: Store.discover, suppliers: Store.suppliers };
  }
  function browserKeys() {
    const out = {};
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (Core.isBackupBrowserKey(k)) out[k] = localStorage.getItem(k); }
    return out;
  }
  function download(obj, prefix) {
    const stamp = new Date().toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(obj, null, 1)], { type: 'application/json' }));
    a.download = `${prefix}-${stamp}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    return a.download;
  }
  const backupNow = () => Core.makeBackup(currentStores(), browserKeys(), { from: phone ? 'phone' : 'computer' });

  function renderInfo() {
    const s = Core.backupSummary(backupNow());
    $('#dataInfo').innerHTML = `${phone ? 'Saved <b>on this phone only</b>, in this browser.' : 'Saved in the <code>data</code> folder on this computer.'}
      ${s.products} Amazon product${s.products === 1 ? '' : 's'} · ${s.lists} supplier list${s.lists === 1 ? '' : 's'} · ${s.retail} retailer product${s.retail === 1 ? '' : 's'} · ${s.buyList} Buy List deal${s.buyList === 1 ? '' : 's'} · ${s.testBuys} test buy${s.testBuys === 1 ? '' : 's'}.`;
  }

  $('#backupExport').addEventListener('click', () => {
    const name = download(backupNow(), 'dealshelf-backup');
    showBanner(`Saved <b>${esc(name)}</b>. ${phone ? 'Find it in your Downloads or Files app.' : 'Find it in your Downloads folder.'} To use it on another device, open DealShelf there → Settings → Your data → <b>Restore from a backup file</b>.`);
  });
  $('#backupImport').addEventListener('click', () => $('#backupFile').click());
  $('#backupFile').addEventListener('change', async (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!f) return;
    let b;
    try { b = JSON.parse(await f.text()); } catch { return showBanner('That file is not a DealShelf backup (it could not be read).', 'error'); }
    const problem = Core.backupProblem(b);
    if (problem) return showBanner(esc(problem) + ' Nothing was changed.', 'error');
    const s = Core.backupSummary(b);
    const when = s.exportedAt ? new Date(s.exportedAt).toLocaleString() : 'an unknown date';
    if (!confirm(`Replace the DealShelf data on this ${phone ? 'phone' : 'computer'} with this backup?\n\nBackup from the ${s.from === 'phone' ? 'phone app' : 'computer'}, saved ${when}:\n${s.products} Amazon products, ${s.lists} supplier lists, ${s.retail} retailer products, ${s.buyList} Buy List deals, ${s.testBuys} test buys.\n\nA copy of your current data is downloaded first, so you can undo this.`)) return;
    // Keep the current data before replacing it.
    const before = download(backupNow(), 'dealshelf-before-restore');
    try {
      for (const n of Core.STORE_NAMES) {
        if (!(n in b.stores)) continue;
        await A.api('/api/store/' + n, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data: b.stores[n] }) });
      }
      for (const k of Object.keys(b.browser || {})) if (Core.isBackupBrowserKey(k)) localStorage.setItem(k, b.browser[k]);
    } catch (err) {
      return showBanner(`Restoring stopped: ${esc(err.message)}. Your previous data was saved as <b>${esc(before)}</b>; restore that file to go back.`, 'error');
    }
    sessionStorage.setItem('dealshelf:restored', before);
    location.reload();
  });

  const restored = sessionStorage.getItem('dealshelf:restored');
  if (restored) {
    sessionStorage.removeItem('dealshelf:restored');
    A.storeReady.then(() => showBanner(`Backup restored. Your previous data was saved as <b>${esc(restored)}</b>.`));
  }
  A.storeReady.then(renderInfo);

  // An old copy of the phone app (built with --moved-to): DealShelf now lives at another address.
  // Data on a phone belongs to one web address, so it has to be carried over with a backup file.
  const movedMeta = document.querySelector('meta[name="dealshelf-moved-to"]');
  const movedTo = movedMeta && /^https:\/\//.test(movedMeta.content) ? movedMeta.content : null;
  if (movedTo) {
    const bar = document.createElement('div');
    bar.className = 'moved-bar';
    bar.innerHTML = `<b>DealShelf has moved to <a href="${esc(movedTo)}" rel="noopener">${esc(movedTo.replace(/^https:\/\//, '').replace(/\/$/, ''))}</a>.</b>
      Your data is saved at this old address and doesn’t move by itself:
      <b>1.</b> <button type="button" class="primary" id="movedBackup">Save a backup</button>
      <b>2.</b> open the new address and add it to your home screen
      <b>3.</b> there, Settings → Your data → <b>Restore from a backup file</b>.`;
    document.body.insertBefore(bar, document.body.firstChild);
    bar.querySelector('#movedBackup').addEventListener('click', () => $('#backupExport').click());
  }
  document.addEventListener('apd:store', () => { clearTimeout(renderInfo.t); renderInfo.t = setTimeout(renderInfo, 500); });
})();
