// Camera barcode scanner for Deal Check: reads a UPC/EAN with the browser's BarcodeDetector,
// puts it in the lookup box and runs the check. Nothing is sent anywhere except the normal lookup.
(() => {
  'use strict';
  const form = document.getElementById('lookupForm');
  const input = document.getElementById('lookupInput');
  const panel = document.getElementById('phoneScanner');
  const start = document.getElementById('startBarcodeScan');
  const stop = document.getElementById('stopBarcodeScan');
  const video = document.getElementById('barcodeVideo');
  const message = document.getElementById('barcodeMessage');
  if (!form || !input || !panel || !start || !stop || !video || !message) return;

  let stream = null;
  let timer = null;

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
    if (!keepMessage) panel.hidden = true;
  }

  stop.addEventListener('click', () => stopScanner(false));

  start.addEventListener('click', async () => {
    if (stream) return;
    if (!window.isSecureContext) {
      say('The camera needs a secure page. Open DealShelf at http://localhost:5178 on this computer, or type the UPC.');
      return;
    }
    if (!('BarcodeDetector' in window)) {
      say('This browser can’t read barcodes. Type the UPC into the box instead (Edge or Chrome on Android can scan).');
      return;
    }
    try {
      const detector = new window.BarcodeDetector({ formats: ['upc_a', 'upc_e', 'ean_8', 'ean_13'] });
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      video.srcObject = stream;
      video.hidden = false;
      stop.hidden = false;
      start.disabled = true;
      say('Point the camera at the barcode.');
      await video.play();
      timer = setInterval(async () => {
        if (!video.videoWidth) return;
        try {
          const results = await detector.detect(video);
          if (results.length) {
            const value = results[0].rawValue;
            input.value = value;
            stopScanner(true);
            say(`Scanned ${value}.`);
            form.requestSubmit();
          }
        } catch {
          // Keep scanning.
        }
      }, 300);
    } catch {
      stopScanner(true);
      say('Camera permission was denied or no camera is available. Type the UPC instead.');
    }
  });
})();
