'use strict';
// Look and feel: dark mode toggle, scroll-in animations, scroll progress bar, back-to-top button.
// Purely visual. Nothing here reads or changes saved data. Respects "reduce motion" in Windows settings.
(function () {
  const root = document.documentElement;
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');
  const darkMq = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)');

  // ---------- dark mode ----------
  // Saved choice wins; otherwise follow Windows' light/dark setting. (The <head> sets it first so the page never flashes.)
  const saved = () => { try { return localStorage.getItem('apd:theme'); } catch { return null; } };
  const current = () => root.dataset.theme === 'dark' ? 'dark' : 'light';
  function applyTheme(t) {
    root.dataset.theme = t;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', t === 'dark' ? '#0b1220' : '#0f766e');
    const b = document.getElementById('themeToggle');
    if (b) {
      const dark = t === 'dark';
      b.setAttribute('aria-pressed', String(dark));
      b.title = dark ? 'Switch to light mode' : 'Switch to dark mode';
      b.setAttribute('aria-label', b.title);
    }
  }
  function addToggle() {
    const slot = document.querySelector('.top-right');
    if (!slot || document.getElementById('themeToggle')) return;
    const b = document.createElement('button');
    b.type = 'button'; b.id = 'themeToggle'; b.className = 'theme-toggle';
    b.innerHTML = '<svg class="i-moon" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>'
      + '<svg class="i-sun" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.5"/><path d="M12 1.5v2.5M12 20v2.5M4.6 4.6l1.8 1.8M17.6 17.6l1.8 1.8M1.5 12H4M20 12h2.5M4.6 19.4l1.8-1.8M17.6 6.4l1.8-1.8"/></svg>';
    b.addEventListener('click', () => {
      const next = current() === 'dark' ? 'light' : 'dark';
      root.classList.add('theme-fade');
      applyTheme(next);
      try { localStorage.setItem('apd:theme', next); } catch { /* private mode */ }
      setTimeout(() => root.classList.remove('theme-fade'), 400);
    });
    slot.appendChild(b);
    applyTheme(current());
  }
  if (darkMq && darkMq.addEventListener) darkMq.addEventListener('change', (e) => { if (!saved()) applyTheme(e.matches ? 'dark' : 'light'); });

  // ---------- scroll progress, header shadow, back to top ----------
  const bar = document.createElement('div'); bar.className = 'scroll-progress'; bar.setAttribute('aria-hidden', 'true');
  const top = document.createElement('button');
  top.type = 'button'; top.className = 'to-top'; top.title = 'Back to top'; top.setAttribute('aria-label', 'Back to top');
  top.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 14l6-6 6 6"/></svg>';
  top.addEventListener('click', () => window.scrollTo({ top: 0, behavior: reduce && reduce.matches ? 'auto' : 'smooth' }));
  let ticking = false;
  function onScroll() {
    if (ticking) return; ticking = true;
    requestAnimationFrame(() => {
      ticking = false;
      const y = window.scrollY || root.scrollTop;
      const max = Math.max(1, root.scrollHeight - window.innerHeight);
      bar.style.transform = `scaleX(${Math.min(1, y / max)})`;
      document.body.classList.toggle('scrolled', y > 4);
      top.classList.toggle('show', y > 600);
    });
  }

  // ---------- scroll-in animations ----------
  // Cards and panels fade and rise into place the first time they scroll into view (also when a tab opens).
  const SEL = '.card, .tb, .deal, .pd-sec, .product-card, .target-card, .scan-summary .stat';
  const seen = new WeakSet();
  let io = null;
  function watch(el, redraw) {
    if (seen.has(el) || !io) return;
    seen.add(el);
    if (redraw) {
      // A card redrawn where you're already looking stays put; only ones further down (or in a closed tab) animate.
      const r = el.getBoundingClientRect();
      if (r.width && r.bottom > 0 && r.top < window.innerHeight) return;
    }
    el.classList.add('reveal');
    io.observe(el);
  }
  function scan(node, redraw) {
    if (!node || node.nodeType !== 1) return;
    if (node.matches(SEL)) watch(node, redraw);
    node.querySelectorAll(SEL).forEach((el) => watch(el, redraw));
  }
  function startReveal() {
    if (!('IntersectionObserver' in window) || (reduce && reduce.matches)) return;
    root.classList.add('motion');
    let batch = 0; let batchTimer = null;
    io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        const el = e.target;
        // Stagger things that appear together (first screen, a newly opened tab), capped so nothing waits long.
        el.style.transitionDelay = Math.min(batch, 8) * 45 + 'ms';
        batch++;
        el.classList.add('in');
        io.unobserve(el);
        el.addEventListener('transitionend', () => { el.style.transitionDelay = ''; }, { once: true });
      }
      clearTimeout(batchTimer); batchTimer = setTimeout(() => { batch = 0; }, 120);
    }, { rootMargin: '0px 0px -6% 0px', threshold: 0.04 });
    scan(document.body, false);
    // Screens redraw their cards often; animate only cards that are new, never the ones already shown.
    new MutationObserver((muts) => { for (const m of muts) m.addedNodes.forEach((n) => scan(n, true)); })
      .observe(document.body, { childList: true, subtree: true });
    // Safety net: anything on screen that is still hidden (e.g. inside a scrolling dialog, or a browser that
    // paused animations) is shown anyway, so content is never left invisible.
    const showStuck = () => document.querySelectorAll('.reveal:not(.in)').forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.width && r.bottom > 0 && r.top < window.innerHeight) el.classList.add('in');
    });
    setTimeout(showStuck, 900);
    setInterval(showStuck, 1500);
  }

  function init() {
    addToggle();
    document.body.appendChild(bar);
    document.body.appendChild(top);
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    document.addEventListener('apd:tab', () => setTimeout(onScroll, 50));
    onScroll();
    startReveal();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
