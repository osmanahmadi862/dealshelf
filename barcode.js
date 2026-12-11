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
  if (!input || !panel || !start || !stop || !video || !message) return;

  let stream = null;
  let timer = null;
  let busy = false;
  let last = null; // the reader needs the same number twice in a row before it counts
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  function say(text) {
    panel.hidden = false;
    message.textContent = text;
  }

  function stopScanner(keepMessage) {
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

  // DealShelf's own reader: the middle band of the picture, scanned along several lines.
  function readFrame() {
    const vw = video.videoWidth; const vh = video.videoHeight;
    if (!vw || !vh || !ctx || !window.BarcodeDecode) return null;
    const w = Math.min(960, vw); const scale = w / vw;
    const bandH = Math.round(vh * 0.4 * scale);
    canvas.width = w; canvas.height = bandH;
    ctx.drawImage(video, 0, vh * 0.3, vw, vh * 0.4, 0, 0, w, bandH);
    return window.BarcodeDecode.decodeImage(ctx.getImageData(0, 0, w, bandH), [0.5, 0.35, 0.65, 0.2, 0.8, 0.42, 0.58]);
  }

  async function found(code, format) {
    stopScanner(true);
    input.value = code;
    say(`Scanned ${code}. Looking it up…`);
    if (navigator.vibrate) try { navigator.vibrate(60); } catch { /* not supported */ }
    if (window.APD && window.APD.scanCode) {
      try { await window.APD.scanCode(code, { format, source: 'camera' }); say(`Scanned ${code}.`); }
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
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      video.srcObject = stream;
      video.hidden = false;
      stop.hidden = false;
      start.disabled = true;
      say(detector ? 'Point the camera at the barcode.' : 'Hold the barcode flat and level across the middle of the picture, about a hand’s width away.');
      await video.play();
      timer = setInterval(async () => {
        if (busy || !video.videoWidth) return;
        busy = true;
        try {
          if (detector) {
            const results = await detector.detect(video);
            if (results.length) await found(results[0].rawValue, results[0].format);
          } else {
            const r = readFrame();
            if (r && last && last.code === r.code) await found(r.code, r.format);
            else last = r;
          }
        } catch {
          // Keep scanning.
        } finally { busy = false; }
      }, detector ? 300 : 180);
    } catch {
      stopScanner(true);
      say('Camera permission was denied or no camera is available. Type the UPC instead.');
    }
  });
})();
