// Runs synchronously in <head>, before any stylesheet, so the page paints in the
// right paper and mode with no flash. lib/ui.js keeps the mirror up to date
// from chrome.storage, which is the source of truth but answers too late.
(function () {
  let t = null;
  try { t = JSON.parse(localStorage.getItem('daybook-theme')); } catch (_) {}
  const paper = t && ['linen', 'fog', 'clay'].includes(t.paper) ? t.paper : 'linen';
  let mode = t && t.mode;
  if (mode === 'auto') mode = matchMedia('(prefers-color-scheme: dark)').matches ? 'night' : 'light';
  document.documentElement.dataset.paper = paper;
  document.documentElement.dataset.mode = mode === 'night' ? 'night' : 'light';
})();
