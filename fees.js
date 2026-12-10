// Amazon US fee + profit math. Shared by the browser and the Node tests.
// All money in US dollars. Edit RATE_CARD below when Amazon changes its fees.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Fees = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // FBA fulfillment fees per unit, effective Jan 15 2026 (non-peak, non-apparel, non-dangerous-goods).
  // Price columns: [under $10, $10 to $50, over $50].
  // Source: third-party summary of Amazon's 2026 US rate card. Check Seller Central > Fee schedule.
  const RATE_CARD = {
    name: 'Amazon US FBA rate card, effective Jan 15 2026 (non-apparel)',
    validFrom: '2026-01-15',
    validUntil: '2027-01-14',
    dimDivisor: 139,
    smallStandard: [ // [max oz, fees]
      [2, [2.43, 3.32, 3.58]], [4, [2.49, 3.42, 3.68]], [6, [2.56, 3.45, 3.71]], [8, [2.66, 3.54, 3.80]],
      [10, [2.77, 3.68, 3.94]], [12, [2.82, 3.78, 4.04]], [14, [2.92, 3.91, 4.17]], [16, [2.95, 3.96, 4.22]],
    ],
    largeStandard: [ // [max oz, fees]
      [4, [2.91, 3.73, 3.99]], [8, [3.13, 3.95, 4.21]], [12, [3.38, 4.20, 4.46]], [16, [3.78, 4.60, 4.86]],
      [20, [4.22, 5.04, 5.30]], [24, [4.60, 5.42, 5.68]], [28, [4.75, 5.57, 5.83]], [32, [5.00, 5.82, 6.08]],
      [36, [5.10, 5.92, 6.18]], [40, [5.28, 6.10, 6.36]], [44, [5.44, 6.26, 6.52]], [48, [5.85, 6.67, 6.93]],
    ],
    largeStandardOver3lb: { base: [6.15, 6.97, 7.23], per4oz: 0.08 }, // 3+ to 20 lb
    smallBulky: { base: [6.78, 7.55, 7.55], perLbOver1: 0.38 },
    largeBulky: { base: [8.58, 9.35, 9.35], perLbOver1: 0.38 },
    extraLarge: [
      { maxLb: 50, base: [25.56, 26.33, 26.33], perLb: 0.38, over: 1 },
      { maxLb: 70, base: [36.55, 37.32, 37.32], perLb: 0.75, over: 51 },
      { maxLb: 150, base: [50.55, 51.32, 51.32], perLb: 0.75, over: 71 },
      { maxLb: Infinity, base: [194.18, 194.95, 194.95], perLb: 0.19, over: 151 },
    ],
    // 3.5% fuel & logistics surcharge on the fulfillment fee, from Apr 17 2026.
    fuelSurchargePct: 3.5,
    fuelSurchargeStart: '2026-04-17',
    // Holiday peak period. Amazon publishes per-tier peak rates; the average US increase is ~$0.32/unit.
    peak: { start: '2026-10-15', end: '2027-01-14', addPerUnit: 0.32 },
  };

  const DEFAULT_REFERRAL_PCT = 15;
  const DEFAULT_REFERRAL_MIN = 0.30;

  // Price band boundaries used by the 2026 rate card.
  const BANDS = [
    { lo: 0, hi: 10, idx: 0, label: 'under $10' },
    { lo: 10, hi: 50.000001, idx: 1, label: '$10–$50' },
    { lo: 50.000001, hi: Infinity, idx: 2, label: 'over $50' },
  ];

  function bandIndex(price) {
    if (price < 10) return 0;
    if (price <= 50) return 1;
    return 2;
  }

  function round2(n) {
    return Math.round((n + Number.EPSILON) * 100) / 100;
  }

  // dims: { lengthIn, widthIn, heightIn, weightLb }
  function sizeTier(dims) {
    if (!dims || !(dims.lengthIn > 0 && dims.widthIn > 0 && dims.heightIn > 0 && dims.weightLb > 0)) return null;
    const [L, W, H] = [dims.lengthIn, dims.widthIn, dims.heightIn].sort((a, b) => b - a);
    const unitLb = dims.weightLb;
    const girth = L + 2 * (W + H);
    const dimLb = (L * W * H) / RATE_CARD.dimDivisor;
    if (L <= 15 && W <= 12 && H <= 0.75 && unitLb <= 1) {
      return { tier: 'Small standard', key: 'smallStandard', billableLb: unitLb, dimLb };
    }
    if (L <= 18 && W <= 14 && H <= 8 && unitLb <= 20) {
      return { tier: 'Large standard', key: 'largeStandard', billableLb: Math.max(unitLb, dimLb), dimLb };
    }
    // Bulky / XL: width and height count as at least 2 in for dimensional weight.
    const dimLbBulky = (L * Math.max(W, 2) * Math.max(H, 2)) / RATE_CARD.dimDivisor;
    if (L <= 37 && W <= 28 && H <= 20 && girth <= 130 && unitLb <= 50) {
      return { tier: 'Small bulky', key: 'smallBulky', billableLb: Math.max(unitLb, dimLbBulky), dimLb: dimLbBulky };
    }
    if (L <= 59 && W <= 33 && H <= 33 && girth <= 130 && unitLb <= 50) {
      return { tier: 'Large bulky', key: 'largeBulky', billableLb: Math.max(unitLb, dimLbBulky), dimLb: dimLbBulky };
    }
    return {
      tier: 'Extra-large',
      key: 'extraLarge',
      billableLb: unitLb > 150 ? unitLb : Math.max(unitLb, dimLbBulky),
      dimLb: dimLbBulky,
    };
  }

  function inWindow(dateIso, start, end) {
    const d = dateIso.slice(0, 10);
    return d >= start && (!end || d <= end);
  }

  // Estimated FBA fulfillment fee from the rate card. Returns null when dims are unknown.
  function rateCardFee(price, dims, opts) {
    opts = opts || {};
    const t = sizeTier(dims);
    if (!t) return null;
    const b = bandIndex(price);
    const lb = t.billableLb;
    const oz = lb * 16;
    let base;
    if (t.key === 'smallStandard') {
      const row = RATE_CARD.smallStandard.find((r) => oz <= r[0] + 1e-9) || RATE_CARD.smallStandard[RATE_CARD.smallStandard.length - 1];
      base = row[1][b];
    } else if (t.key === 'largeStandard') {
      if (lb <= 3 + 1e-9) {
        base = RATE_CARD.largeStandard.find((r) => oz <= r[0] + 1e-9)[1][b];
      } else {
        const steps = Math.ceil((lb - 3) / 0.25 - 1e-9);
        base = RATE_CARD.largeStandardOver3lb.base[b] + steps * RATE_CARD.largeStandardOver3lb.per4oz;
      }
    } else if (t.key === 'smallBulky' || t.key === 'largeBulky') {
      const c = RATE_CARD[t.key];
      base = c.base[b] + Math.max(0, Math.ceil(lb - 1 - 1e-9)) * c.perLbOver1;
    } else {
      const row = RATE_CARD.extraLarge.find((r) => lb <= r.maxLb);
      base = row.base[b] + Math.max(0, Math.ceil(lb - row.over - 1e-9)) * row.perLb;
    }
    const today = opts.date || new Date().toISOString();
    const fuel = opts.fuelSurcharge !== false && inWindow(today, RATE_CARD.fuelSurchargeStart) ? base * (RATE_CARD.fuelSurchargePct / 100) : 0;
    const peak = opts.peak === true || (opts.peak !== false && inWindow(today, RATE_CARD.peak.start, RATE_CARD.peak.end))
      ? RATE_CARD.peak.addPerUnit
      : 0;
    return {
      fee: round2(base + fuel + peak),
      base: round2(base),
      fuel: round2(fuel),
      peak: round2(peak),
      tier: t.tier,
      billableLb: t.billableLb,
      band: BANDS[b].label,
    };
  }

  function referralFee(price, pct, min) {
    if (!(price > 0)) return 0;
    return round2(Math.max(price * (pct / 100), min));
  }

  // Build a profit model.
  // cfg = {
  //   unitCost, inboundPerUnit, prepPerUnit, otherPerUnit,
  //   referralPct, referralMin,
  //   mode: 'FBA' | 'FBM',
  //   fbmShipPerUnit,                 // FBM only
  //   fbaFeeSource: 'keepa' | 'ratecard' | 'manual',
  //   fbaFeeFixed,                    // used for keepa/manual
  //   dims, feeOpts                   // used for ratecard
  // }
  function model(cfg) {
    const pct = cfg.referralPct != null ? cfg.referralPct : DEFAULT_REFERRAL_PCT;
    const min = cfg.referralMin != null ? cfg.referralMin : DEFAULT_REFERRAL_MIN;
    const costs = (+cfg.unitCost || 0) + (+cfg.inboundPerUnit || 0) + (+cfg.prepPerUnit || 0) + (+cfg.otherPerUnit || 0);
    const priceDependentFee = cfg.mode !== 'FBM' && cfg.fbaFeeSource === 'ratecard' && sizeTier(cfg.dims);

    function fulfillmentAt(price) {
      if (cfg.mode === 'FBM') return { fee: +cfg.fbmShipPerUnit || 0 };
      if (priceDependentFee) return rateCardFee(price, cfg.dims, cfg.feeOpts);
      return { fee: +cfg.fbaFeeFixed || 0 };
    }

    function at(price) {
      price = +price || 0;
      const referral = referralFee(price, pct, min);
      const ful = fulfillmentAt(price);
      const fees = round2(referral + ful.fee);
      const profit = round2(price - fees - costs);
      return {
        price: round2(price),
        referral,
        fulfillment: ful.fee,
        fulfillmentDetail: ful,
        fees,
        costs: round2(costs),
        profit,
        margin: price > 0 ? profit / price : null,
        roi: costs > 0 ? profit / costs : null,
      };
    }

    // Lowest price P* such that you make >= $0 at every price >= P*.
    function breakEven() {
      const bands = priceDependentFee ? BANDS : [{ lo: 0, hi: Infinity, idx: 0 }];
      let answer = null;
      for (let i = bands.length - 1; i >= 0; i--) {
        const band = bands[i];
        const sample = Math.min(Math.max(band.lo + 0.01, 0.01), band.hi === Infinity ? band.lo + 1 : band.hi - 0.01);
        const F = fulfillmentAt(sample).fee;
        const K = F + costs;
        // Solve P - max(pct*P, min) - K = 0 (left side is increasing in P).
        let r = K + min;
        if (r * (pct / 100) > min) r = K / (1 - pct / 100);
        if (r >= band.hi) break;                 // loses money in this whole band
        if (r > band.lo) { answer = r; break; }  // crosses zero inside this band
        answer = band.lo;                        // profitable across the whole band
      }
      if (answer == null) return null;
      // Round up to the cent so profit at that price is >= 0.
      let p = Math.ceil(answer * 100 - 1e-6) / 100;
      while (at(p).profit < 0 && p < 1e6) p = round2(p + 0.01);
      // Cent rounding of the referral fee can make one cent lower also break even.
      for (let i = 0; i < 5 && p > 0.01 && at(round2(p - 0.01)).profit >= 0; i++) p = round2(p - 0.01);
      return p;
    }

    return { at, breakEven, costs: round2(costs), priceDependentFee: Boolean(priceDependentFee), referralPct: pct, referralMin: min };
  }

  function isRateCardStale(now) {
    return (now || new Date().toISOString()).slice(0, 10) > RATE_CARD.validUntil;
  }

  return { RATE_CARD, DEFAULT_REFERRAL_PCT, DEFAULT_REFERRAL_MIN, sizeTier, rateCardFee, referralFee, model, bandIndex, round2, isRateCardStale };
});
