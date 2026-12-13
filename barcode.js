// Camera barcode scanner for Deal Check. Reads a UPC/EAN with the browser's built-in BarcodeDetector
// (Chrome/Edge on Android, some desktops) or, where that doesn't exist (Safari on iPhone/iPad, Firefox),
// with DealShelf's own reader (barcode-decode.js). The picture never leaves the device; only the number
// goes to the normal lookup, which opens the scan result.
(() => {
  'use strict';
  const input = document.getElementById('lookupInput');
  const panel = document.getElementById('phoneScanner');
  const start = document.getElementById('startBarcodeScan');
  const stop = document.getElementById('stopBarcodeScan');
  const video = document.getElementById('barcodeVideo');
  const message = document.getElementById('barcodeMessage');
  const photoButton = document.getElementById('barcodePhotoButton');
  const photoInput = document.getElementById('barcodePhoto');
  if (!input || !panel || !start || !stop || !video || !message) return;

  let stream = null;
  let timer = null;
  let busy = false;
  let last = null; // require two readings of the same valid number
  let startedAt = 0;
  let stopped = false;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  function say(text) {
    panel.hidden = false;
    message.textContent = text;
  }

  function stopScanner(keepMessage) {
    stopped = true;
    if (timer) clearInterval(timer);
    timer = null;
    if (stream) {
      stream.getTracks().forEach((track) => track.stop());
      stream = null;
    }
    video.pause();
    video.srcObject = null;
    video.hidden = true;
    stop.hidden = true;
    start.disabled = false;
    last = null;
    if (!keepMessage) panel.hidden = true;
  }

  function decodeCanvas() {
    if (!ctx || !window.BarcodeDecode) return null;
    return window.BarcodeDecode.decodeImage(ctx.getImageData(0, 0, canvas.width, canvas.height));
  }

  // DealShelf's own reader: retain enough pixels for the narrow UPC bars on phone cameras.
  function readFrame() {
    const vw = video.videoWidth; const vh = video.videoHeight;
    if (!vw || !vh || !ctx || !window.BarcodeDecode) return null;
    const w = Math.min(1600, vw); const scale = w / vw;
    const bandH = Math.round(vh * 0.68 * scale);
    canvas.width = w; canvas.height = bandH;
    ctx.drawImage(video, 0, vh * 0.16, vw, vh * 0.68, 0, 0, w, bandH);
    return decodeCanvas();
  }

  function accept(r) {
    if (!r || !r.code) { last = null; return false; }
    if (last && last.code === r.code && Date.now() - last.at < 1800) { last = null; return true; }
    last = { code: r.code, at: Date.now() };
    return false;
  }

  async function scanPhoto(file) {
    if (!file || !window.BarcodeDecode) return;
    stopScanner(true);
    say('Reading the barcode photo on this device…');
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = reject; img.src = url; });
      const w = Math.min(2000, img.naturalWidth);
      const h = Math.max(1, Math.round(img.naturalHeight * w / img.naturalWidth));
      canvas.width = w; canvas.height = h;
      ctx.drawImage(img, 0, 0, w, h);
      let r = decodeCanvas();
      if (!r) {
        // Also handle a photo taken with the barcode vertical in the picture.
        canvas.width = h; canvas.height = w;
        ctx.translate(h, 0); ctx.rotate(Math.PI / 2);
        ctx.drawImage(img, 0, 0, w, h);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        r = decodeCanvas();
      }
      if (r) await found(r.code, r.format, 'photo');
      else say('Could not read a barcode in that photo. Fill the picture with the barcode, keep it sharp and in bright light, then try again — or type the digits under the bars into the box above and press Enter.');
    } catch (e) { say('Could not open that photo: ' + e.message); }
    finally { URL.revokeObjectURL(url); photoInput.value = ''; }
  }

  if (photoButton && photoInput) {
    photoButton.addEventListener('click', () => photoInput.click());
    photoInput.addEventListener('change', () => scanPhoto(photoInput.files && photoInput.files[0]));
  }

  async function found(code, format, source = 'camera') {
    stopScanner(true);
    input.value = code;
    say(`Scanned ${code}. Looking it up…`);
    // A short buzz on phones only (computers log an error for it).
    if (navigator.vibrate && window.matchMedia && matchMedia('(pointer: coarse)').matches) try { navigator.vibrate(60); } catch { /* not supported */ }
    if (window.APD && window.APD.scanCode) {
      try { await window.APD.scanCode(code, { format, source }); say(`Barcode read: ${code}. Scan another, or type a number above.`); }
      catch (e) { say(`Scanned ${code}, but the lookup failed: ${e.message}`); }
    } else document.getElementById('lookupForm').requestSubmit();
  }

  stop.addEventListener('click', () => stopScanner(false));

  start.addEventListener('click', async () => {
    if (stream) return;
    if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      say('The camera needs a secure page (https, or http://localhost on this computer). Type the UPC instead.');
      return;
    }
    let detector = null;
    if ('BarcodeDetector' in window) {
      try {
        const formats = await window.BarcodeDetector.getSupportedFormats();
        const want = ['upc_a', 'upc_e', 'ean_8', 'ean_13'].filter((f) => formats.includes(f));
        if (want.length) detector = new window.BarcodeDetector({ formats: want });
      } catch { detector = null; }
    }
    if (!detector && !window.BarcodeDecode) {
      say('This browser can’t read barcodes. Type the UPC into the box instead.');
      return;
    }
    stopped = false;
    start.disabled = true; // no second camera while this one opens
    try {
      say('Opening the camera…');
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
      } catch (e) {
        // Some computer cameras refuse the size asked for: try again with any size.
        if (e && (e.name === 'OverconstrainedError' || e.name === 'NotReadableError')) stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        else throw e;
      }
      if (!panel.isConnected || stopped) { stopScanner(true); return; }
      video.srcObject = stream;
      video.hidden = false;
      stop.hidden = false;
      start.disabled = true;
      say(detector ? 'Point the camera at the barcode.' : 'Hold the barcode flat and level across the middle of the picture, about a hand’s width away.');
      await video.play();
      startedAt = Date.now();
      timer = setInterval(async () => {
        if (busy || !video.videoWidth) return;
        busy = true;
        try {
          if (detector) {
            let results = [];
            try { results = await detector.detect(video); } catch { /* Safari may expose the API without accepting video frames */ }
            const r = results.find((x) => ['upc_a', 'upc_e', 'ean_8', 'ean_13'].includes(x.format));
            const decoded = r ? { code: r.rawValue, format: r.format } : readFrame();
            if (accept(decoded)) await found(decoded.code, decoded.format);
          } else {
            const r = readFrame();
            if (accept(r)) await found(r.code, r.format);
          }
          if (Date.now() - startedAt > 12000 && !message.textContent.includes('photo')) say('Still scanning. Move closer until the bars look sharp, hold them level in bright light, or tap Take barcode photo.');
        } catch {
          // Keep scanning.
        } finally { busy = false; }
      }, detector ? 300 : 180);
    } catch (e) {
      stopScanner(true);
      say(cameraError(e));
    }
  });

  // What went wrong with the camera, and what to do about it.
  function cameraError(e) {
    const n = e && e.name;
    const typeIt = ' You can type the barcode number into the box above and press Enter, or use Take barcode photo.';
    if (n === 'NotAllowedError' || n === 'SecurityError') return 'The camera is blocked for DealShelf. In Edge, click the camera or lock icon at the left of the address bar, set Camera to Allow, then click Scan barcode again. (Windows: Settings → Privacy & security → Camera must allow desktop apps and Microsoft Edge.)' + typeIt;
    if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'No camera was found. Plug in a webcam, or use a USB barcode scanner: click the box above and scan.' + typeIt;
    if (n === 'NotReadableError' || n === 'AbortError') return 'The camera is being used by another app (for example Teams, Zoom or the Camera app). Close it, then click Scan barcode again.' + typeIt;
    return 'The camera could not be started' + (e && e.message ? ` (${e.message})` : '') + '.' + typeIt;
  }

  // Never leave the camera running in the background: stop it when you switch tabs in DealShelf,
  // hide the window, or leave the page.
  document.addEventListener('visibilitychange', () => { if (document.hidden && stream) stopScanner(true); });
  window.addEventListener('pagehide', () => { if (stream) stopScanner(true); });
  document.addEventListener('apd:tab', (e) => { if (stream && e.detail !== 'single') stopScanner(false); });

  // USB barcode scanners type the digits very fast and press Enter. When no text box has the focus,
  // catch that burst and look the barcode up, so you can scan without clicking anywhere first.
  let burst = '';
  let burstAt = 0;
  document.addEventListener('keydown', (e) => {
    const t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const now = Date.now();
    if (now - burstAt > 80) burst = '';
    burstAt = now;
    if (/^\d$/.test(e.key)) { burst += e.key; return; }
    if (e.key === 'Enter' && burst.length >= 8 && burst.length <= 14) {
      const code = burst;
      burst = '';
      e.preventDefault();
      found(code, null, 'usb');
    }
  });
})();
