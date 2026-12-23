// Google Calendar: the Settings card connects, the new tab lists today's events.
// Read-only. Google's token flow for browser apps, so no secret is kept: the
// user brings the client ID of a Google Cloud web client of their own. A token
// lasts an hour and is renewed without a window while the browser is still
// signed in to Google; when that fails the new tab offers to reconnect.
// Stored under `gcal` and left out of exports. Wrapped so its names stay out of
// the shared global scope; read them through window.DaybookCalendar.
(() => {
  const AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
  const API = 'https://www.googleapis.com/calendar/v3';
  const SCOPE = 'https://www.googleapis.com/auth/calendar.readonly';

  async function read() { return (await chrome.storage.local.get('gcal')).gcal || {}; }

  // One run of Google's sign-in. Interactive opens a window; otherwise it runs
  // hidden and fails if Google wants anything from the user.
  async function authorize(s, interactive) {
    const state = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(12))));
    const params = { client_id: s.clientId, redirect_uri: chrome.identity.getRedirectURL(), response_type: 'token', scope: SCOPE, state };
    if (s.hint) params.login_hint = s.hint;
    if (!interactive) params.prompt = 'none';
    const back = await chrome.identity.launchWebAuthFlow({
      url: `${AUTH}?${new URLSearchParams(params)}`, interactive,
      abortOnLoadForNonInteractive: false, timeoutMsForNonInteractive: 8000,
    });
    const f = new URLSearchParams(new URL(back).hash.slice(1));
    if (f.get('state') !== state) throw new Error('Google answered a different request.');
    if (!f.get('access_token')) throw new Error(f.get('error') || 'Google did not connect.');
    return { access: f.get('access_token'), expires: Date.now() + (Number(f.get('expires_in')) - 60) * 1000 };
  }

  async function connect(clientId) {
    const s = { ...(await read()), clientId };
    const t = await authorize(s, true);
    await chrome.storage.local.set({ gcal: { ...s, ...t, on: true } });
  }
  async function disconnect() {
    const { clientId } = await read();
    await chrome.storage.local.set({ gcal: clientId ? { clientId } : {} });
  }
  async function connected() { return !!(await read()).on; }

  // A live token, 'reconnect' when Google wants the user, null when not connected.
  async function token(force = false) {
    const s = await read();
    if (!s.on) return null;
    if (!force && s.access && Date.now() < s.expires) return s.access;
    try {
      const t = await authorize(s, false);
      await chrome.storage.local.set({ gcal: { ...(await read()), ...t } });
      return t.access;
    } catch (_) {
      return 'reconnect';
    }
  }

  async function get(tok, path) {
    const r = await fetch(API + path, { headers: { Authorization: `Bearer ${tok}` } });
    if (!r.ok) { const e = new Error(`Calendar ${r.status}`); e.status = r.status; throw e; }
    return r.json();
  }

  // Today's events across the calendars shown in Google Calendar, all-day ones
  // first. null when not connected, { reconnect: true } when Google wants the
  // user, { error: true } when it did not answer.
  async function today(now = new Date()) {
    let tok = await token();
    if (!tok) return null;
    if (tok === 'reconnect') return { reconnect: true };
    const from = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const to = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const run = async (tok) => {
      const list = await get(tok, '/users/me/calendarList?minAccessRole=reader');
      const cals = (list.items || []).filter((c) => c.selected || c.primary);
      const primary = cals.find((c) => c.primary);
      // The primary calendar's id is the account's address: the hint that keeps
      // the hidden renewal on this account when several are signed in.
      if (primary && primary.id !== (await read()).hint) await chrome.storage.local.set({ gcal: { ...(await read()), hint: primary.id } });
      const q = new URLSearchParams({ timeMin: from.toISOString(), timeMax: to.toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: '50' });
      const all = await Promise.all(cals.map((c) => get(tok, `/calendars/${encodeURIComponent(c.id)}/events?${q}`).then((r) => r.items || [], () => [])));
      return all.flat();
    };
    let items;
    try { items = await run(tok); } catch (e) {
      if (e.status !== 401) return { error: true };
      tok = await token(true);
      if (tok === 'reconnect' || !tok) return { reconnect: true };
      try { items = await run(tok); } catch (_) { return { error: true }; }
    }
    const seen = new Set();
    const events = [];
    for (const e of items) {
      if (e.status === 'cancelled') continue;
      if ((e.attendees || []).some((a) => a.self && a.responseStatus === 'declined')) continue;
      // The same meeting on two shown calendars is listed once.
      const key = e.iCalUID || e.id;
      if (seen.has(key)) continue;
      seen.add(key);
      const allDay = !e.start?.dateTime;
      const start = allDay ? from.getTime() : Date.parse(e.start.dateTime);
      const end = allDay ? to.getTime() : Date.parse(e.end?.dateTime || e.start.dateTime);
      events.push({ title: e.summary || 'Busy', start, end, allDay, link: e.htmlLink || '' });
    }
    events.sort((a, b) => (b.allDay - a.allDay) || (a.start - b.start));
    return { events };
  }

  window.DaybookCalendar = { connect, disconnect, connected, today, read };
})();
