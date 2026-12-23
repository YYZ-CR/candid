// Spotify: the Settings card connects, the new tab shows what is playing and
// controls it. Spotify's Web API with PKCE, so no secret is kept anywhere: the
// user brings the client ID of an app of their own. Controlling playback needs
// Premium. Tokens live in storage under `spotify` and are left out of exports.
// Wrapped so its names stay out of the shared global scope; read them through
// window.DaybookSpotify.
(() => {
  const ACCOUNTS = 'https://accounts.spotify.com';
  const API = 'https://api.spotify.com/v1';
  const SCOPES = 'user-read-playback-state user-modify-playback-state';

  const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const random = (n) => b64url(crypto.getRandomValues(new Uint8Array(n)));
  async function read() { return (await chrome.storage.local.get('spotify')).spotify || {}; }

  async function tokenRequest(params) {
    const r = await fetch(`${ACCOUNTS}/api/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params),
    });
    if (!r.ok) { const e = new Error(`Spotify token ${r.status}`); e.status = r.status; throw e; }
    const j = await r.json();
    // A minute early, so a token is never used in its last seconds.
    return { access: j.access_token, refresh: j.refresh_token, expires: Date.now() + (j.expires_in - 60) * 1000 };
  }

  async function connect(clientId) {
    const redirect = chrome.identity.getRedirectURL();
    const verifier = random(48);
    const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
    const state = random(16);
    const url = `${ACCOUNTS}/authorize?${new URLSearchParams({
      client_id: clientId, response_type: 'code', redirect_uri: redirect,
      code_challenge_method: 'S256', code_challenge: challenge, scope: SCOPES, state,
    })}`;
    const back = new URL(await chrome.identity.launchWebAuthFlow({ url, interactive: true }));
    if (back.searchParams.get('state') !== state) throw new Error('Spotify answered a different request.');
    const code = back.searchParams.get('code');
    if (!code) throw new Error(back.searchParams.get('error') || 'Spotify did not connect.');
    const t = await tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: redirect, client_id: clientId, code_verifier: verifier });
    await chrome.storage.local.set({ spotify: { clientId, ...t } });
  }

  async function disconnect() {
    const { clientId } = await read();
    await chrome.storage.local.set({ spotify: clientId ? { clientId } : {} });
  }

  // A live access token, refreshed when due; null when not connected.
  async function token(force = false) {
    const s = await read();
    if (!s.refresh) return null;
    if (!force && s.access && Date.now() < s.expires) return s.access;
    try {
      const t = await tokenRequest({ grant_type: 'refresh_token', refresh_token: s.refresh, client_id: s.clientId });
      await chrome.storage.local.set({ spotify: { ...s, ...t, refresh: t.refresh || s.refresh } });
      return t.access;
    } catch (e) {
      if (e.status !== 400) return null;   // offline or Spotify down: try again later
      // Refused. Another tab may have just swapped the refresh token for a new
      // one; only a refusal of the token still stored means access was revoked.
      const now = await read();
      if (now.refresh !== s.refresh) return token();
      await disconnect();
      return null;
    }
  }

  // { status, body } from the Web API, or null when not connected.
  async function api(method, path) {
    let tok = await token();
    if (!tok) return null;
    const call = () => fetch(API + path, { method, headers: { Authorization: `Bearer ${tok}` } });
    try {
      let r = await call();
      if (r.status === 401) {
        tok = await token(true);
        if (!tok) return null;
        r = await call();
      }
      const body = r.status === 200 ? await r.json().catch(() => null) : null;
      return { status: r.status, body };
    } catch (_) {
      return { status: 0, body: null };
    }
  }

  // What is playing: null when not connected, { error } when Spotify did not
  // answer, { idle: true } when nothing is playing on any device.
  async function nowPlaying() {
    const r = await api('GET', '/me/player?additional_types=episode');
    if (!r) return null;
    if (r.status === 204 || (r.status === 200 && !r.body?.item)) return { idle: true };
    if (r.status !== 200) return { error: r.status };
    const { item, is_playing: playing, progress_ms: progress } = r.body;
    const images = item.album?.images || item.images || item.show?.images || [];
    // Images come largest first; take the smallest that still fills 64 pixels.
    const art = [...images].reverse().find((i) => (i.width || 64) >= 64)?.url || images[0]?.url || '';
    const artist = (item.artists || []).map((a) => a.name).join(', ') || item.show?.name || '';
    // Progress is as of `at`; the page runs it forward while playing.
    return { playing: !!playing, title: item.name || '', artist, art,
      progress: Number(progress) || 0, duration: Number(item.duration_ms) || 0, at: Date.now() };
  }

  // 'play' | 'pause' | 'next' | 'previous'. Returns the HTTP status (0 offline,
  // null not connected); 404 means no active device.
  async function control(what) {
    const r = await api(what === 'play' || what === 'pause' ? 'PUT' : 'POST', `/me/player/${what}`);
    return r && r.status;
  }

  async function connected() { return !!(await read()).refresh; }

  window.DaybookSpotify = { connect, disconnect, connected, nowPlaying, control, read };
})();
