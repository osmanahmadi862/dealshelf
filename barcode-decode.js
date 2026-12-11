// Reads EAN-13, UPC-A and EAN-8 barcodes from camera pictures, for browsers without the built-in
// BarcodeDetector (Safari on iPhone and iPad). Plain JavaScript, no libraries; also used by the tests.
// How it works: take a few horizontal lines across the middle of the picture, turn each into dark/light
// bars, find the start/middle/end guard bars, read each digit from the bar widths, and keep the result
// only if the barcode's check digit is right.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BarcodeDecode = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Bar widths in modules. Left side starts with a space, right side with a bar.
  const L = ['3211', '2221', '2122', '1411', '1132', '1231', '1114', '1312', '1213', '3112'].map((s) => s.split('').map(Number));
  const G = L.map((w) => w.slice().reverse());
  const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

  function checkOk(d) {
    let sum = 0;
    for (let i = d.length - 2, w = 3; i >= 0; i--, w = w === 3 ? 1 : 3) sum += +d[i] * w;
    return (10 - (sum % 10)) % 10 === +d[d.length - 1];
  }

  // Best digit for 4 runs: returns { digit, set ('L'|'G'), err }.
  function digitOf(runs, sets) {
    const total = runs[0] + runs[1] + runs[2] + runs[3];
    if (!total) return null;
    const w = runs.map((r) => (r * 7) / total);
    let best = null;
    for (const [name, table] of sets) {
      for (let d = 0; d < 10; d++) {
        const p = table[d];
        const err = Math.abs(w[0] - p[0]) + Math.abs(w[1] - p[1]) + Math.abs(w[2] - p[2]) + Math.abs(w[3] - p[3]);
        if (!best || err < best.err) best = { digit: d, set: name, err };
      }
    }
    return best && best.err < 1.6 ? best : null;
  }

  const close = (a, b, tol) => Math.abs(a - b) <= tol;
  // Is runs[i..i+n) a guard of n equal one-module bars (module m)?
  function guard(runs, i, n, m) {
    for (let k = 0; k < n; k++) if (!(i + k < runs.length) || !close(runs[i + k], m, Math.max(1.5, m * 0.6))) return false;
    return true;
  }

  // runs: alternating widths starting with a LIGHT run. Tries every possible start guard.
  function decodeRuns(runs) {
    for (let i = 1; i + 3 < runs.length; i += 2) { // i = a dark run
      const m = (runs[i] + runs[i + 1] + runs[i + 2]) / 3;
      if (m < 0.8) continue;
      if (!guard(runs, i, 3, m)) continue;
      if (runs[i - 1] < m * 3) continue; // quiet zone before the start guard
      const r13 = readEan(runs, i + 3, 6, m);
      if (r13) return r13;
      const r8 = readEan(runs, i + 3, 4, m);
      if (r8) return r8;
    }
    return null;
  }

  // n = digits per half (6 for EAN-13/UPC-A, 4 for EAN-8).
  function readEan(runs, j, n, m) {
    const need = n * 4 * 2 + 5 + 3;
    if (j + need > runs.length) return null;
    const left = [];
    let parity = '';
    for (let k = 0; k < n; k++) {
      const d = digitOf(runs.slice(j + k * 4, j + k * 4 + 4), n === 6 ? [['L', L], ['G', G]] : [['L', L]]);
      if (!d) return null;
      left.push(d.digit); parity += d.set;
    }
    const mid = j + n * 4;
    if (!guard(runs, mid, 5, m)) return null;
    const right = [];
    const rs = mid + 5;
    for (let k = 0; k < n; k++) {
      const d = digitOf(runs.slice(rs + k * 4, rs + k * 4 + 4), [['R', L]]);
      if (!d) return null;
      right.push(d.digit);
    }
    const end = rs + n * 4;
    if (!guard(runs, end, 3, m)) return null;
    if (end + 3 < runs.length && runs[end + 3] < m * 3) return null; // quiet zone after the end guard
    let code;
    if (n === 6) {
      const first = PARITY.indexOf(parity);
      if (first < 0) return null;
      code = String(first) + left.join('') + right.join('');
    } else code = left.join('') + right.join('');
    if (!checkOk(code)) return null;
    if (code.length === 13 && code[0] === '0') return { code: code.slice(1), format: 'upc_a' };
    return { code, format: code.length === 13 ? 'ean_13' : 'ean_8' };
  }

  // One line of brightness values (0-255) -> runs starting with a light run.
  // adaptive=false: one threshold halfway between dark and light. adaptive=true: compare each point with
  // the average brightness around it (handles shadows and uneven light).
  function toRuns(line, adaptive) {
    const n = line.length;
    if (n < 60) return null;
    const v = new Float32Array(n);
    for (let i = 0; i < n; i++) v[i] = (line[Math.max(0, i - 1)] + 2 * line[i] + line[Math.min(n - 1, i + 1)]) / 4;
    let lo = 255; let hi = 0;
    for (let i = Math.floor(n * 0.05); i < n * 0.95; i++) { if (v[i] < lo) lo = v[i]; if (v[i] > hi) hi = v[i]; }
    if (hi - lo < 40) return null; // no contrast: not a barcode
    let thr;
    if (adaptive) {
      const half = Math.max(8, Math.round(n / 16));
      const pre = new Float64Array(n + 1);
      for (let i = 0; i < n; i++) pre[i + 1] = pre[i] + v[i];
      thr = (i) => { const a = Math.max(0, i - half); const b = Math.min(n, i + half + 1); return pre[b] - pre[a] > 0 ? (pre[b] - pre[a]) / (b - a) : 128; };
    } else { const t = (lo + hi) / 2; thr = () => t; }
    const runs = [];
    let dark = false; let len = 0;
    for (let i = 0; i < n; i++) {
      const d = v[i] < thr(i) - (adaptive ? 4 : 0);
      if (d === dark) len++;
      else { runs.push(len); dark = d; len = 1; }
    }
    runs.push(len);
    return runs;
  }

  function decodeBoth(runs) {
    if (!runs) return null;
    const a = decodeRuns(runs);
    if (a) return a;
    const rev = runs.slice().reverse();
    if (rev.length % 2 === 0) rev.unshift(0); // keep "starts with a light run"
    return decodeRuns(rev);
  }
  // Decode one line, read in both directions (the barcode may be upside down).
  function decodeLine(line) {
    return decodeBoth(toRuns(line, false)) || decodeBoth(toRuns(line, true));
  }

  // ImageData-like { width, height, data (RGBA) } -> { code, format } or null.
  function decodeImage(img, rows = [0.5, 0.42, 0.58, 0.35, 0.65]) {
    const { width, height, data } = img;
    const line = new Float32Array(width);
    // Real phone photos are often tilted. Try horizontal lines first, then diagonals
    // through the middle third. Each line is still checked against the GTIN check digit.
    for (const tilt of [0, -0.18, 0.18, -0.32, 0.32]) {
      for (const f of (tilt ? [0.5, 0.4, 0.6] : rows)) {
        for (let x = 0; x < width; x++) {
          const y = Math.min(height - 1, Math.max(0, Math.round(height * (f + tilt * (x / width - 0.5)))));
          const o = (y * width + x) * 4;
          line[x] = 0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2];
        }
        const r = decodeLine(line);
        if (r) return r;
      }
    }
    return null;
  }

  // For the tests: the bar pattern (1 = dark) of an EAN-13 / UPC-A / EAN-8 code, with quiet zones.
  function encode(code) {
    let d = String(code);
    if (d.length === 12) d = '0' + d;
    const bits = [];
    const put = (widths, startDark) => { let dark = startDark; for (const w of widths) { for (let k = 0; k < w; k++) bits.push(dark ? 1 : 0); dark = !dark; } };
    const quiet = () => { for (let k = 0; k < 11; k++) bits.push(0); };
    quiet(); put([1, 1, 1], true);
    if (d.length === 13) {
      const par = PARITY[+d[0]];
      for (let k = 0; k < 6; k++) put((par[k] === 'L' ? L : G)[+d[k + 1]], false);
      put([1, 1, 1, 1, 1], false);
      for (let k = 0; k < 6; k++) put(L[+d[k + 7]], true);
    } else {
      for (let k = 0; k < 4; k++) put(L[+d[k]], false);
      put([1, 1, 1, 1, 1], false);
      for (let k = 0; k < 4; k++) put(L[+d[k + 4]], true);
    }
    put([1, 1, 1], true); quiet();
    return bits;
  }

  return { decodeLine, decodeImage, decodeRuns, toRuns, encode, checkOk };
});
