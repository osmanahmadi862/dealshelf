// Supplier directory: brands, manufacturers, distributors and stores you research or contact, linked to products.
// Tracks contact date, reply, wholesale application, MOQ, quoted prices, Amazon resale permission and notes.
// The wholesale email is written for you to edit; DealShelf never sends it. "Open in my email app" hands the text
// to your own email program, where you review and press Send yourself.
(() => {
  'use strict';
  const A = window.APD;
  const Core = window.Core;
  const { $, esc, money, ago, showBanner } = A;
  const St = () => A.Store;
  const SP = { edit: null, mail: null };
  const sup = () => St().suppliers;
  const byId = (id) => sup().list.find((s) => s.id === id) || null;
  const extLink = (u, t) => `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(t || u)} ↗</a>`;
  const nowIso = () => new Date().toISOString();
  // The calendar day in your time zone (a date box shows local days; toISOString would give the UTC day).
  const localDay = (iso) => { const d = new Date(iso); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

  // From a brand you researched in a product page: one supplier per website/name; the product gets linked.
  function supplierFromBrand({ name, website, scan, product }) {
    const list = sup().list;
    const site = website ? (() => { try { return new URL(/^https?:/.test(website) ? website : 'https://' + website).hostname.replace(/^www\./, ''); } catch { return null; } })() : null;
    let s = list.find((x) => (site && x.website && x.website.includes(site)) || (name && x.name.toLowerCase() === String(name).toLowerCase()));
    const emails = scan && scan.emails ? scan.emails.filter((e) => e.onSite) : [];
    const found = (kind) => emails.find((e) => e.kind === kind) || null;
    const pick = (kind) => (found(kind) || {}).email || null;
    // Where each contact detail was printed on the brand's own site, and when it was read.
    const proof = (e) => (e && e.source ? { value: e.email || e.phone, page: e.source, at: scan.at } : null);
    const verified = {};
    if (scan) {
      const gen = found('Sales') || found('General'); const ws = found('Wholesale'); const ph = scan.phones && scan.phones[0];
      if (gen) verified.email = proof(gen);
      if (ws) verified.wholesaleEmail = proof(ws);
      if (ph) verified.phone = proof(ph);
    }
    if (s && scan) {
      // A supplier you already have: fill only blank contact details from the website, never over yours.
      const patch = { verified: Object.assign({}, s.verified) };
      if (!s.email && verified.email) { patch.email = verified.email.value; patch.verified.email = verified.email; }
      if (!s.wholesaleEmail && verified.wholesaleEmail) { patch.wholesaleEmail = verified.wholesaleEmail.value; patch.verified.wholesaleEmail = verified.wholesaleEmail; }
      if (!s.phone && verified.phone) { patch.phone = verified.phone.value; patch.verified.phone = verified.phone; }
      if (!s.contactUrl && scan.contactPages && scan.contactPages[0]) patch.contactUrl = scan.contactPages[0];
      if (!s.wholesaleUrl && scan.wholesalePages && scan.wholesalePages[0]) patch.wholesaleUrl = scan.wholesalePages[0];
      const i = list.indexOf(s);
      s = Core.cleanSupplier(Object.assign({}, s, patch), nowIso());
      list[i] = s;
    }
    if (!s) {
      s = Core.cleanSupplier({
        name: name || site || 'New supplier', type: 'Brand', website: website || null,
        email: pick('Sales') || pick('General') || null, wholesaleEmail: pick('Wholesale'),
        phone: scan && scan.phones && scan.phones[0] ? scan.phones[0].phone : null,
        contactUrl: scan && scan.contactPages ? scan.contactPages[0] : null, wholesaleUrl: scan && scan.wholesalePages ? scan.wholesalePages[0] : null,
        source: scan ? 'Brand website read ' + new Date(scan.at).toLocaleDateString() : 'Added by you', verified,
      }, nowIso());
      list.push(s);
    }
    if (product && (product.asin || product.upc) && !s.products.some((p) => (product.asin && p.asin === product.asin) || (product.upc && p.upc === product.upc))) {
      s.products.push({ asin: product.asin || null, upc: product.upc || null, title: product.title || null });
      s.updatedAt = nowIso();
    }
    St().save('suppliers');
    return s;
  }

  // ---------- directory ----------
  // "✓ on their website" with the page it was printed on, or "typed by you".
  function proofOf(s, f) {
    const v = s.verified && s.verified[f];
    return v ? ` <span class="sub pos" title="Printed on ${esc(v.page)}">✓ found on their website${v.at ? ' ' + esc(new Date(v.at).toLocaleDateString()) : ''} · ${extLink(v.page, 'page')}</span>` : /^Brand website read/.test(s.source || '') ? ' <span class="sub muted">from the brand website read (page not recorded)</span>' : ' <span class="sub muted">entered by you</span>';
  }
  // A wholesale inquiry sent at least 5 days ago that hasn't been answered.
  const needsFollowUp = (s) => s.contactedAt && ['Waiting for reply', 'No reply'].includes(s.response) && Date.now() - Date.parse(s.contactedAt) >= 5 * 864e5;
  const RESP_CLS = { Replied: 'v-confirmed', 'Waiting for reply': 'v-uncertain', Declined: 'v-different', 'No reply': 'v-different' };
  function render() {
    if (!$('#winSuppliers') || $('#winSuppliers').hidden) return;
    const b = sup().business || {};
    $('#bizName').value = b.name || 'AAvender';
    for (const f of ['contact', 'email', 'phone', 'website', 'address', 'since', 'taxNote']) { const el = $('#biz_' + f); if (el && document.activeElement !== el) el.value = b[f] || ''; }
    const q = $('#supQ').value.trim().toLowerCase();
    const list = sup().list.filter((s) => !q || [s.name, s.website, s.email, s.notes, ...s.products.map((p) => p.title || p.asin)].filter(Boolean).join(' ').toLowerCase().includes(q))
      .sort((a, b2) => Date.parse(b2.updatedAt || 0) - Date.parse(a.updatedAt || 0));
    $('#supCount').textContent = sup().list.length ? `${sup().list.length} supplier${sup().list.length === 1 ? '' : 's'}` : '';
    if (!sup().list.length) {
      $('#supBody').innerHTML = '<p class="muted">No suppliers yet. Open a product (Details), look up its brand, then click <b>Save supplier</b> — or add one by hand.</p>';
      return;
    }
    $('#supBody').innerHTML = `<div class="table-wrap"><table class="data win-table"><thead><tr><th>Supplier</th><th>Contact</th><th>Products</th><th>Contacted · reply</th><th>Wholesale</th><th>MOQ · quotes</th><th>Amazon resale</th><th></th></tr></thead><tbody>
      ${list.map((s) => `<tr>
        <td><b>${esc(s.name)}</b><span class="sub">${esc(s.type)}${s.website ? ' · ' + extLink(s.website, s.website.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')) : ''}</span></td>
        <td class="small">${[s.wholesaleEmail && 'Wholesale: ' + esc(s.wholesaleEmail) + proofOf(s, 'wholesaleEmail'), s.email && esc(s.email) + proofOf(s, 'email'), s.phone && esc(s.phone) + proofOf(s, 'phone')].filter(Boolean).join('<br>') || (s.contactUrl ? extLink(s.contactUrl, 'Contact page') : '<span class="na">No public email — use the contact page</span>')}</td>
        <td class="small">${s.products.length ? s.products.slice(0, 3).map((p) => esc((p.title || p.asin || p.upc || '').slice(0, 50))).join('<br>') + (s.products.length > 3 ? `<br>+${s.products.length - 3} more` : '') : '<span class="na">None linked</span>'}</td>
        <td>${s.contactedAt ? esc(new Date(s.contactedAt).toLocaleDateString()) : '<span class="na">Not contacted</span>'}<span class="sub"><span class="vpill ${RESP_CLS[s.response] || ''}">${esc(s.response)}</span></span></td>
        <td class="small">${esc(s.application)}${s.wholesaleUrl ? '<br>' + extLink(s.wholesaleUrl, 'Application page') : ''}</td>
        <td class="small">${s.moq ? esc(s.moq) : '<span class="na">MOQ unknown</span>'}${s.quotes.length ? '<br>' + s.quotes.slice(0, 2).map((x) => `${esc(x.product || 'Item')}: ${money(x.price)}`).join('<br>') : ''}</td>
        <td class="small">${esc(s.amazon)}</td>
        <td class="acts"><button type="button" class="primary" data-sedit="${esc(s.id)}">Open</button><button type="button" class="ghost small" data-smail="${esc(s.id)}">Write inquiry</button>${needsFollowUp(s) ? `<button type="button" class="ghost small" data-sfollow="${esc(s.id)}" title="Contacted ${esc(new Date(s.contactedAt).toLocaleDateString())}, no reply yet">Write follow-up</button>` : ''}</td>
      </tr>`).join('')}</tbody></table></div>`;
  }

  // ---------- edit dialog ----------
  const FIELDS = ['name', 'type', 'website', 'email', 'wholesaleEmail', 'phone', 'contactUrl', 'wholesaleUrl', 'contactedAt', 'response', 'application', 'moq', 'amazon', 'notes'];
  function editSupplier(id) {
    let s = id ? byId(id) : null;
    if (!s) { s = Core.cleanSupplier({ name: '', source: 'Added by you' }, nowIso()); s.name = ''; SP.isNew = true; } else SP.isNew = false;
    SP.edit = JSON.parse(JSON.stringify(s));
    const opt = (list, v) => list.map((x) => `<option ${x === v ? 'selected' : ''}>${esc(x)}</option>`).join('');
    $('#supEditBody').innerHTML = `<div class="sup-grid">
      <label>Name<input data-f="name" value="${esc(s.name)}" required></label>
      <label>Type<select data-f="type">${opt(Core.SUPPLIER_TYPES, s.type)}</select></label>
      <label>Website<input data-f="website" value="${esc(s.website || '')}" placeholder="https://"></label>
      <label>General / sales email<input data-f="email" value="${esc(s.email || '')}"></label>
      <label>Wholesale email<input data-f="wholesaleEmail" value="${esc(s.wholesaleEmail || '')}"></label>
      <label>Phone<input data-f="phone" value="${esc(s.phone || '')}"></label>
      <label>Contact page<input data-f="contactUrl" value="${esc(s.contactUrl || '')}" placeholder="https://"></label>
      <label>Wholesale application page<input data-f="wholesaleUrl" value="${esc(s.wholesaleUrl || '')}" placeholder="https://"></label>
      <label>Date contacted<input data-f="contactedAt" type="date" value="${s.contactedAt ? localDay(s.contactedAt) : ''}"></label>
      <label>Reply<select data-f="response">${opt(Core.SUPPLIER_RESPONSE, s.response)}</select></label>
      <label>Wholesale application<select data-f="application">${opt(Core.SUPPLIER_APPLICATION, s.application)}</select></label>
      <label>Minimum order (MOQ)<input data-f="moq" value="${esc(s.moq || '')}" placeholder="e.g. $500 opening order"></label>
      <label>Amazon resale allowed?<select data-f="amazon">${opt(Core.SUPPLIER_AMAZON, s.amazon)}</select></label>
    </div>
    <label class="block">Notes<textarea data-f="notes" rows="3">${esc(s.notes || '')}</textarea></label>
    <h4>Quoted prices</h4><div id="supQuotes">${s.quotes.map((x, i) => `<div class="sup-q"><span>${esc(x.product || 'Item')}: <b>${money(x.price)}</b> <span class="muted small">${x.at ? esc(new Date(x.at).toLocaleDateString()) : ''}</span></span><button type="button" class="ghost small" data-qdel="${i}">Remove</button></div>`).join('') || '<p class="small muted">None yet.</p>'}</div>
    <div class="sup-q-add"><input id="supQProd" placeholder="Product"><input id="supQPrice" type="number" step="0.01" min="0" placeholder="Price $"><button type="button" class="ghost" id="supQAdd">Add quote</button></div>
    <h4>Linked products</h4><div>${s.products.map((p, i) => `<div class="sup-q"><span>${esc(p.title || p.asin || p.upc)} <span class="muted small">${[p.asin && 'ASIN ' + p.asin, p.upc && 'UPC ' + p.upc].filter(Boolean).map(esc).join(' · ')}</span></span><button type="button" class="ghost small" data-pdel="${i}">Unlink</button></div>`).join('') || '<p class="small muted">None. Link products from a product page (Save supplier).</p>'}</div>
    <p class="small muted">${s.source ? 'Added from: ' + esc(s.source) + ' · ' : ''}Only information you enter or that was printed on the supplier’s own website is saved here.</p>`;
    $('#supDelete').hidden = SP.isNew;
    $('#supEditDialog').showModal();
  }
  function readEdit() {
    const s = SP.edit;
    document.querySelectorAll('#supEditBody [data-f]').forEach((el) => {
      const f = el.dataset.f;
      s[f] = f === 'contactedAt' ? (el.value ? new Date(el.value + 'T12:00:00').toISOString() : null) : el.value;
    });
    return s;
  }
  function saveEdit() {
    const raw = readEdit();
    if (!String(raw.name || '').trim()) { showBanner('Give the supplier a name.', 'error'); return false; }
    const bad = ['email', 'wholesaleEmail'].filter((f) => raw[f] && !/^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i.test(raw[f].trim()));
    if (bad.length) { showBanner('That email address doesn’t look complete: ' + esc(raw[bad[0]]), 'error'); return false; }
    const clean = Core.cleanSupplier(raw, nowIso());
    const list = sup().list;
    const i = list.findIndex((x) => x.id === clean.id);
    if (i >= 0) list[i] = clean; else list.push(clean);
    St().save('suppliers');
    render();
    return true;
  }

  // ---------- wholesale inquiry ----------
  function composeInquiry(id, opts = {}) {
    const s = byId(id);
    if (!s) return;
    const biz = Object.assign({ name: 'AAvender' }, sup().business || {});
    const products = opts.products || s.products.map((p) => ({ title: p.title, upc: p.upc }));
    const m = opts.followUp ? Core.wholesaleFollowUp(biz, s.name, s.contactedAt, products) : Core.wholesaleEmail(biz, s.name, products);
    const to = opts.to || s.wholesaleEmail || s.email || '';
    SP.mail = id;
    $('#mailTo').value = to;
    $('#mailSubject').value = m.subject;
    $('#mailBody').value = m.body;
    $('#mailNote').innerHTML = `${to ? '' : `<b>No public email for ${esc(s.name)}.</b> Copy the text and paste it into their ${s.contactUrl ? extLink(s.contactUrl, 'contact form') : 'contact form'}${s.wholesaleUrl ? ' or ' + extLink(s.wholesaleUrl, 'wholesale application') : ''}. `}Check every line, fill in anything in [brackets], and add your business details in Winning Products → Suppliers. Nothing is sent by DealShelf.`;
    $('#mailDialog').showModal();
  }
  function mailtoHref() {
    const to = $('#mailTo').value.trim();
    return 'mailto:' + encodeURIComponent(to).replace(/%40/g, '@') + '?subject=' + encodeURIComponent($('#mailSubject').value) + '&body=' + encodeURIComponent($('#mailBody').value);
  }

  // ---------- events ----------
  $('#supBody').addEventListener('click', (e) => {
    const ed = e.target.closest('[data-sedit]'); const ml = e.target.closest('[data-smail]');
    if (ed) editSupplier(ed.dataset.sedit);
    if (ml) composeInquiry(ml.dataset.smail);
    const fu = e.target.closest('[data-sfollow]');
    if (fu) composeInquiry(fu.dataset.sfollow, { followUp: true });
  });
  $('#supAdd').addEventListener('click', () => editSupplier(null));
  $('#supQ').addEventListener('input', render);
  $('#bizForm').addEventListener('submit', (e) => e.preventDefault());
  $('#bizForm').addEventListener('change', () => {
    const b = sup().business;
    b.name = $('#bizName').value.trim() || 'AAvender';
    for (const f of ['contact', 'email', 'phone', 'website', 'address', 'since', 'taxNote']) b[f] = ($('#biz_' + f).value || '').trim();
    St().save('suppliers');
    $('#bizSaved').textContent = 'Saved';
    setTimeout(() => { $('#bizSaved').textContent = ''; }, 1500);
  });
  $('#supEditDialog').addEventListener('click', (e) => {
    if (e.target.closest('[data-supclose]')) return $('#supEditDialog').close();
    if (e.target.closest('#supSave')) { if (saveEdit()) $('#supEditDialog').close(); return null; }
    if (e.target.closest('#supDelete')) {
      const s = SP.edit;
      if (!confirm(`Delete supplier “${s.name}” from the directory? Your products are not affected.`)) return null;
      sup().list = sup().list.filter((x) => x.id !== s.id);
      St().save('suppliers'); render(); return $('#supEditDialog').close();
    }
    if (e.target.closest('#supQAdd')) {
      const price = parseFloat($('#supQPrice').value);
      if (!(price > 0)) return showBanner('Enter the quoted price.', 'error');
      readEdit();
      SP.edit.quotes.push({ product: $('#supQProd').value.trim() || null, price, at: nowIso() });
      const id = SP.edit.id;
      if (saveEdit()) editSupplier(id);
      return null;
    }
    const qd = e.target.closest('[data-qdel]'); const pd = e.target.closest('[data-pdel]');
    if (qd || pd) {
      readEdit();
      if (qd) SP.edit.quotes.splice(+qd.dataset.qdel, 1); else SP.edit.products.splice(+pd.dataset.pdel, 1);
      if (saveEdit()) editSupplier(SP.edit.id);
    }
    return null;
  });
  $('#mailDialog').addEventListener('click', async (e) => {
    if (e.target.closest('[data-mailclose]')) return $('#mailDialog').close();
    if (e.target.closest('#mailCopy')) {
      const text = `Subject: ${$('#mailSubject').value}\n\n${$('#mailBody').value}`;
      try { await navigator.clipboard.writeText(text); showBanner('Email text copied. Paste it into your email or the brand’s contact form.'); } catch { $('#mailBody').select(); showBanner('Press Ctrl+C to copy the selected text.'); }
      return null;
    }
    if (e.target.closest('#mailOpen')) {
      if (!$('#mailTo').value.trim()) return showBanner('Add the email address to send to, or copy the text into the brand’s contact form.', 'error');
      window.location.href = mailtoHref(); // opens your own email program with this draft; you press Send there
      return null;
    }
    if (e.target.closest('#mailMark')) {
      const s = byId(SP.mail);
      if (!s) return null;
      s.contactedAt = nowIso(); if (s.response === 'Not contacted') s.response = 'Waiting for reply'; s.updatedAt = nowIso();
      St().save('suppliers'); render();
      showBanner(`Marked ${esc(s.name)} as contacted today.`);
      return $('#mailDialog').close();
    }
    return null;
  });
  document.addEventListener('apd:winview', (e) => { if (e.detail === 'suppliers') render(); });
  document.addEventListener('apd:store', () => { if (!$('#winSuppliers').hidden && !$('#supEditDialog').open) render(); });
  A.supplierFromBrand = supplierFromBrand;
  A.editSupplier = (id) => { A.switchTab('winners'); if (A.showWinView) A.showWinView('suppliers'); editSupplier(id); };
  A.composeInquiry = composeInquiry;
})();
