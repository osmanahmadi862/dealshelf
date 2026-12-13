// Pick light or dark before the page draws, so it never flashes the wrong colours. (motion.js adds the switch.)
(function () {
  var t = null;
  try { t = localStorage.getItem('apd:theme'); } catch (e) { /* private mode */ }
  if (t !== 'dark' && t !== 'light') t = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  document.documentElement.dataset.theme = t;
})();
