// The dashboard shell: a hash router over the page scripts. Each page registers
// itself on window.DaybookPages as { title, mount(view), unmount() } and owns
// its own storage listener. This file only swaps them.

(() => {
  const ORDER = ['today', 'progress', 'sites', 'settings'];
  const TITLES = { today: 'Today', progress: 'Progress', sites: 'Sites', settings: 'Settings' };
  const view = document.getElementById('view');
  let current = null;

  function keyFromHash() {
    const k = location.hash.replace(/^#/, '').split('/')[0];
    return ORDER.includes(k) ? k : 'today';
  }

  function route() {
    const key = keyFromHash();
    if (current && current.key === key) return;
    if (current?.page?.unmount) {
      try { current.page.unmount(); } catch (e) { console.error('Daybook: unmount failed', e); }
    }
    view.replaceChildren();
    window.scrollTo(0, 0);

    const page = (window.DaybookPages || {})[key];
    current = { key, page };
    document.title = `Daybook: ${page?.title || TITLES[key]}`;
    for (const a of document.querySelectorAll('.nav-link')) {
      if (a.dataset.page === key) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    }

    if (!page || typeof page.mount !== 'function') {
      view.append(el('div', { class: 'page' },
        el('header', { class: 'page-head' }, el('h1', { class: 'serif page-title', text: TITLES[key] })),
        el('p', { class: 'page-note muted', text: 'Not built yet.' })));
      return;
    }
    try {
      Promise.resolve(page.mount(view)).catch((e) => failed(key, e));
    } catch (e) { failed(key, e); }
  }

  function failed(key, e) {
    console.error(`Daybook: the ${key} page failed to load`, e);
    if (current?.key !== key) return;
    view.append(el('p', { class: 'page-note muted', text: 'This page could not load. Reloading the tab may help.' }));
  }

  watchTheme();
  if (!location.hash) history.replaceState(null, '', '#today');
  window.addEventListener('hashchange', route);
  route();
})();
