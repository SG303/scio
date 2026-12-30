// Applies the theme before the first paint (no flash of the wrong theme). An
// own file, because the Content Security Policy allows no inline scripts. Keep
// in sync with src/lib/theme.tsx (storage key and colours).
(function () {
  var stored = null;
  try {
    stored = localStorage.getItem('scio-theme');
  } catch (e) {}
  var pinned = stored === 'light' || stored === 'dark';
  if (pinned) document.documentElement.setAttribute('data-theme', stored);
  var dark = pinned ? stored === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
  document.querySelector('meta[name="theme-color"]').setAttribute('content', dark ? '#191a18' : '#f0f0ed');
})();
