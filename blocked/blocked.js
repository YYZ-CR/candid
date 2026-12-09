// The blocked page. Says which of the user's own settings closed the site, and
// always offers five minutes: blocking here is something the user chose in
// advance, not a punishment, so there is no strict mode.

watchTheme();

const q = new URLSearchParams(location.search);
const domain = cleanDomain(q.get('d')) || 'This site';
const reason = q.get('r');
const ruleId = q.get('id');
// Only ever send the user back to a web page, whatever the query string says.
const original = (() => {
  try { const u = new URL(q.get('u') || ''); return /^https?:$/.test(u.protocol) ? u.href : null; } catch (_) { return null; }
})();

document.getElementById('bl-domain').textContent = domain;
document.title = `${domain} is closed for now`;

(async () => {
  const why = document.getElementById('bl-why');
  const foot = document.getElementById('bl-foot');
  const st = await storageGet(['rules', 'activeFocus', 'categories', `tracking_${dateKey(new Date())}`]);
  if (reason === 'focus' && st.activeFocus) {
    const f = st.activeFocus;
    const left = f.deadline ? Math.max(0, Math.round((f.deadline - Date.now()) / 60000)) : null;
    why.textContent = `You are in a focus session, “${f.name}”, and this site is not on its list.` +
      (left != null ? ` ${left} min to go.` : '');
    foot.textContent = 'The session’s allowed sites are set when you start it.';
  } else if (reason === 'rule') {
    const rule = (st.rules || []).find((r) => r.id === ruleId);
    if (rule) {
      why.textContent = `Your rule: ${ruleText(rule)}.`;
      if (rule.kind === 'limit') {
        let used = 0;
        for (const [d, s] of Object.entries(st[`tracking_${dateKey(new Date())}`] || {})) {
          if (ruleMatchesDomain(rule, d, st.categories)) used += s;
        }
        why.textContent += ` You have used ${fmtDur(used)} today.`;
      }
    } else {
      why.textContent = 'One of your rules closes it at this time.';
    }
    foot.append('Rules are yours to change on the ', el('a', { href: '../app/app.html#progress', text: 'Progress page' }), '.');
  } else {
    why.textContent = 'One of your settings closes it at this time.';
  }
})();

document.getElementById('bl-back').addEventListener('click', () => {
  // Not history.back(): the entry behind this page is the blocked site itself,
  // so going back would land here again.
  chrome.tabs.getCurrent((tab) => {
    if (tab) chrome.tabs.update(tab.id, { url: 'chrome://newtab/' });
  });
});

const allow = document.getElementById('bl-allow');
if (!original) allow.hidden = true;
allow.addEventListener('click', async () => {
  allow.disabled = true;
  const res = await chrome.runtime.sendMessage({ type: 'GRANT_OVERRIDE' }).catch(() => null);
  if (res?.ok && original) location.replace(original);
  else allow.disabled = false;
});
