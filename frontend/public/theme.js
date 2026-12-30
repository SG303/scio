// Applies theme and language before the first paint (no flash of the wrong
// theme). An own file, because the Content Security Policy allows no inline
// scripts. Keep in sync with src/lib/theme.tsx (storage key and colours) and
// src/lib/i18n/index.ts (storage key).
(function () {
  var stored = null;
  var language = null;
  try {
    stored = localStorage.getItem('scio-theme');
    language = localStorage.getItem('scio-language');
  } catch (e) {}
  document.documentElement.lang = language || (/^en/i.test(navigator.language) ? 'en' : 'de');
  var pinned = stored === 'light' || stored === 'dark';
  if (pinned) document.documentElement.setAttribute('data-theme', stored);
  var dark = pinned ? stored === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
  document.querySelector('meta[name="theme-color"]').setAttribute('content', dark ? '#191a18' : '#f0f0ed');
})();
