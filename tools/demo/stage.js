// The demo video's stage: every frame is render(t), a pure function of time in
// seconds, so the renderer can step through it frame by frame. Plates are real
// screenshots of the extension (capture.mjs); window.RECTS holds the boxes of
// the elements the camera and cursor point at, in each plate's CSS pixels.

const P = 'out/plates/';
const R = window.RECTS.rects;
const DURATION = 39;
const C = {
  linen: '#F3F1EB', fog: '#F1F3F4', clay: '#F6EFEA', night: '#1A1916',
  ink: '#2A2925', cream: '#ECE8DF', green: '#46704F', greenNight: '#7FAE8B', terra: '#B8573A',
};
R.newtab.side = { x: R.newtab.now.x + R.newtab.now.w + 20, y: R.newtab.now.y, w: R.newtab.now.w, h: R.newtab.now.h };

// ── maths ────────────────────────────────────────────────────────────────────
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const lerp = (a, b, k) => a + (b - a) * k;
const seg = (t, a, b) => clamp((t - a) / (b - a));
const E = {
  lin: (k) => k,
  out: (k) => 1 - Math.pow(1 - k, 3),
  outExpo: (k) => (k >= 1 ? 1 : 1 - Math.pow(2, -10 * k)),
  inOut: (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2),
  inOutQuint: (k) => (k < 0.5 ? 16 * k ** 5 : 1 - Math.pow(-2 * k + 2, 5) / 2),
  back: (k) => { const c1 = 1.5, c3 = c1 + 1; return 1 + c3 * Math.pow(k - 1, 3) + c1 * Math.pow(k - 1, 2); },
};
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const mix = (a, b, k) => { const x = hex(a), y = hex(b); return `rgb(${x.map((v, i) => Math.round(lerp(v, y[i], k))).join(',')})`; };
const mixArr = (a, b, k) => { const x = hex(a), y = hex(b); return x.map((v, i) => Math.round(lerp(v, y[i], k))); };

// Keyframes: [[time, {props}], ...]; each span eased with the later key's `e` (default inOut).
function track(t, keys) {
  if (t <= keys[0][0]) return { ...keys[0][1] };
  for (let i = 1; i < keys.length; i++) {
    const [t1, v1] = keys[i];
    if (t <= t1) {
      const [t0, v0] = keys[i - 1];
      const k = (E[v1.e] || E.inOut)((t - t0) / (t1 - t0));
      const o = {};
      for (const p in v0) if (typeof v0[p] === 'number') o[p] = lerp(v0[p], v1[p] ?? v0[p], k);
      return o;
    }
  }
  return { ...keys[keys.length - 1][1] };
}

// ── building blocks ──────────────────────────────────────────────────────────
const world = document.getElementById('world');
const imgs = [];
function img(src, cls = '') { const i = new Image(); i.src = P + src; if (cls) i.className = cls; imgs.push(i); return i; }

// A plate: a screenshot in a rounded window, laid out in its page's CSS pixels.
function plate(src, w = 1440, h = 900) {
  const layer = document.createElement('div'); layer.className = 'layer';
  layer.style.width = w + 'px'; layer.style.height = h + 'px'; // the mask's box
  const box = document.createElement('div'); box.className = 'plate'; box.style.width = w + 'px'; box.style.height = h + 'px';
  box.append(img(src, 'base'));
  layer.append(box); world.append(layer);
  return { layer, box, w, h };
}
// A crop laid over a plate at box r; `src` is the crop or a whole-page image offset to r.
function overlay(pl, src, r, { whole = false, w = 1440, h = 900 } = {}) {
  const d = document.createElement('div'); d.className = 'ov';
  Object.assign(d.style, { left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px', display: 'none' });
  const i = img(src);
  if (whole) Object.assign(i.style, { width: w + 'px', height: h + 'px', left: -r.x + 'px', top: -r.y + 'px' });
  else Object.assign(i.style, { width: r.w + 'px', height: r.h + 'px' });
  d.append(i); pl.box.append(d);
  return d;
}

// Place a plate so its point (cx, cy) lands on the screen at (sx, sy).
function cam(pl, c, extra = {}) {
  const { cx, cy, s, sx = 960, sy = 540, rx = 0, ry = 0, rz = 0, o = 1, blur = 0, spot = null } = { ...c, ...extra };
  // spot: [x, y, r] in the plate's pixels; the rest of the plate fades into the paper.
  pl.layer.style.webkitMaskImage = spot ? `radial-gradient(${spot[2]}px ${spot[2] * 0.72}px at ${spot[0]}px ${spot[1]}px, #000 50%, rgba(0,0,0,0) 100%)` : 'none';
  pl.layer.style.transform = `translate3d(${sx}px, ${sy}px, 0) rotateX(${rx}deg) rotateY(${ry}deg) rotateZ(${rz}deg) scale(${s}) translate(${-cx}px, ${-cy}px)`;
  pl.layer.style.opacity = o;
  pl.layer.style.filter = blur > 0.05 ? `blur(${blur}px)` : 'none';
  pl.layer.style.visibility = o > 0.001 ? 'visible' : 'hidden';
  pl.s = s;
}
const hide = (pl) => { pl.layer.style.visibility = 'hidden'; };

// ── plates ───────────────────────────────────────────────────────────────────
const NT = plate('newtab.png');
const ribbonEmpty = overlay(NT, 'newtab-ribbon-empty.png', R.newtab.today);
const typing = [];
for (let i = 0; i <= 23; i++) typing.push(overlay(NT, `type-${String(i).padStart(2, '0')}.png`, R.newtab.now));
const typed45 = overlay(NT, 'type-45.png', R.newtab.now);
const musicPaused = overlay(NT, 'music-paused.png', R.newtab.music);
const playhead = document.createElement('div');
Object.assign(playhead.style, { position: 'absolute', width: '2px', borderRadius: '2px', background: C.ink, display: 'none' });
NT.box.append(playhead);

const FO = plate('focus.png');
const ticks = [];
for (let i = 0; i <= 8; i++) ticks.push(overlay(FO, `focus-tick-${i}.png`, R.focus.focus));
const BL = plate('blocked.png');
const RU = plate('newtab-rules.png');
const PR = plate('progress.png', 1440, R.progress.page.h);
const gridEmpty = overlay(PR, 'progress-empty.png', R.progress.grid, { whole: true, w: 1440, h: R.progress.page.h });
const PL = plate('newtab.png'), PF = plate('newtab-fog.png'), PC = plate('newtab-clay.png');
const ST = plate('settings.png'), SN = plate('settings-night.png'), NN = plate('newtab-night.png');
// The end card's collage.
const X1 = plate('newtab.png'), X2 = plate('focus.png'), X3 = plate('progress.png', 1440, R.progress.page.h), X4 = plate('popup.png', 292, 600);
const X5 = plate('newtab-clay.png');

// ── the cursor ───────────────────────────────────────────────────────────────
const cursor = document.createElement('div'); cursor.className = 'cursor';
cursor.innerHTML = '<svg width="28" height="28" viewBox="0 0 28 28"><defs><filter id="cs" x="-50%" y="-50%" width="200%" height="200%"><feDropShadow dx="0" dy="1.5" stdDeviation="1.6" flood-color="#000" flood-opacity="0.32"/></filter></defs>' +
  '<path filter="url(#cs)" d="M5 3.2v18.6l4.9-4.6 3.1 7.1 3.2-1.4-3.1-7h6.8z" fill="#1B1A17" stroke="#FFFFFF" stroke-width="1.6" stroke-linejoin="round"/></svg>';
const ring = document.createElement('div'); ring.className = 'ring';

// Moves: [time, x, y] in the plate's coordinates; clicks: times.
function drive(t, pl, moves, clicks) {
  if (cursor.parentNode !== pl.box) { pl.box.append(ring); pl.box.append(cursor); }
  let x = moves[0][1], y = moves[0][2];
  for (let i = 1; i < moves.length; i++) {
    const [t0, x0, y0] = moves[i - 1], [t1, x1, y1] = moves[i];
    if (t >= t1) { x = x1; y = y1; continue; }
    if (t > t0) {
      const k = E.inOutQuint((t - t0) / (t1 - t0));
      // A slight arc, as a hand moves.
      const arc = Math.sin(k * Math.PI) * Math.hypot(x1 - x0, y1 - y0) * 0.08;
      x = lerp(x0, x1, k) - arc * 0.4; y = lerp(y0, y1, k) - arc;
    }
    break;
  }
  let press = 0, rk = -1;
  for (const c of clicks) {
    if (t >= c - 0.06 && t < c + 0.2) press = t < c ? seg(t, c - 0.06, c) : 1 - seg(t, c, c + 0.2);
    if (t >= c && t < c + 0.5) rk = seg(t, c, c + 0.5);
  }
  const inv = 1 / (pl.s || 1);
  const appear = seg(t, moves[0][0] - 0.25, moves[0][0]);
  cursor.style.transform = `translate(${x - 5 * inv}px, ${y - 3 * inv}px) scale(${inv * (1 - press * 0.16)})`;
  cursor.style.opacity = appear;
  cursor.style.display = 'block';
  if (rk >= 0) {
    const r = (6 + E.out(rk) * 22) * inv;
    Object.assign(ring.style, { display: 'block', width: 2 * r + 'px', height: 2 * r + 'px', transform: `translate(${x - r}px, ${y - r}px)`,
      opacity: 0.7 * (1 - rk), borderWidth: 2 * inv + 'px' });
  } else ring.style.display = 'none';
}

// ── headlines ────────────────────────────────────────────────────────────────
// "*word*" is the accent. pos: 'bottom' (bottom left) or 'center'.
const typeBox = document.getElementById('type');
function headline(text, { tin, tout, pos = 'bottom', size = 104, accent = C.green }) {
  const el = document.createElement('div'); el.className = 'hl';
  el.style.fontSize = size + 'px';
  const words = [];
  for (const part of text.split(/(\*[^*]+\*)/).filter(Boolean)) {
    const em = part.startsWith('*');
    for (const w of part.replace(/\*/g, '').split(' ').filter(Boolean)) {
      if (/^[.,!?]+$/.test(w) && words.length) {
        const last = words[words.length - 1], wrap = document.createElement('span'); wrap.className = 'w';
        last.replaceWith(wrap); last.className = ''; wrap.append(last, w); words[words.length - 1] = wrap;
        if (last.dataset.accent) { delete last.dataset.accent; last.dataset.em = '1'; }
        continue;
      }
      const s = document.createElement(em ? 'em' : 'span'); s.className = 'w'; s.textContent = w;
      if (em) s.dataset.accent = '1';
      words.push(s); el.append(s, document.createTextNode(' '));
    }
  }
  typeBox.append(el);
  if (pos === 'center') Object.assign(el.style, { left: '50%', top: '50%' });
  else Object.assign(el.style, { left: '118px', bottom: '104px' });
  return { el, words, tin, tout, pos, accent };
}
function drawHeadline(h, t, ink, accent) {
  const vis = t >= h.tin - 0.01 && t < h.tout + 0.4;
  h.el.style.display = vis ? 'block' : 'none';
  if (!vis) return;
  h.el.style.transform = h.pos === 'center' ? 'translate(-50%, -50%)' : '';
  h.words.forEach((w, i) => {
    const k = E.outExpo(seg(t, h.tin + i * 0.075, h.tin + i * 0.075 + 0.55));
    const o = E.inOut(seg(t, h.tout + i * 0.03, h.tout + i * 0.03 + 0.28));
    w.style.opacity = k * (1 - o);
    w.style.filter = `blur(${(1 - k) * 14 + o * 12}px)`;
    w.style.transform = `translateY(${(1 - k) * 34 - o * 10}px)`;
    w.style.color = ink;
    for (const e of [w, ...w.children]) if (e.dataset.accent || e.dataset.em) e.style.color = accent;
  });
}

// ── the brand mark ───────────────────────────────────────────────────────────
const brand = document.getElementById('brand');
brand.innerHTML = `
  <div id="mark" style="position:absolute;left:50%;top:50%;display:flex;align-items:center;gap:34px">
    <svg id="icon" width="150" height="150" viewBox="0 0 16 16" style="display:block">
      <rect width="16" height="16" rx="4" fill="${C.ink}"/>
      <path id="carc" d="M 10.946 10.546 A 3.6 3.6 0 1 1 10.946 5.454" fill="none" stroke="#F7F4EC" stroke-width="2" pathLength="1"/>
    </svg>
    <span id="word" style="font-family:Geist;font-weight:500;font-size:168px;letter-spacing:-0.045em;color:${C.ink};line-height:1">candid</span>
  </div>
  <div id="tag" style="position:absolute;left:50%;top:50%;font-family:'Instrument Serif';font-style:italic;font-size:64px;color:${C.ink};white-space:nowrap">See your day as it was.</div>
  <div id="pill" style="position:absolute;left:50%;top:50%;display:flex;gap:16px;align-items:center;font-family:Geist;font-size:30px;white-space:nowrap">
    <span style="background:${C.ink};color:#F7F4EC;border-radius:999px;padding:16px 30px;font-weight:500">Free and open source</span>
    <span style="color:#67635B">github.com/YYZ-CR/candid</span>
  </div>`;
const mark = document.getElementById('mark'), icon = document.getElementById('icon'), carc = document.getElementById('carc');
const word = document.getElementById('word'), tag = document.getElementById('tag'), pill = document.getElementById('pill');
carc.style.strokeDasharray = '1 1';

// ── grain ────────────────────────────────────────────────────────────────────
const grain = document.getElementById('grain');
{
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d'), d = g.createImageData(256, 256);
  let s = 7; const r = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  for (let i = 0; i < d.data.length; i += 4) { const v = 110 + r() * 145; d.data[i] = d.data[i + 1] = d.data[i + 2] = v; d.data[i + 3] = 255; }
  g.putImageData(d, 0, 0); grain.style.backgroundImage = `url(${c.toDataURL()})`;
}

// ── the script ───────────────────────────────────────────────────────────────
// Beats are 0.6 s (100 bpm); scene changes sit on them.
const H = {
  hook: headline('Where did *today* go?', { tin: 0.35, tout: 2.7, pos: 'center', size: 148 }),
  ribbon: headline('Every minute, *one ribbon*.', { tin: 6.0, tout: 8.15 }),
  honest: headline('Honest about the *rest*.', { tin: 8.4, tout: 10.0, accent: C.terra }),
  pick: headline('Pick *one thing*.', { tin: 10.5, tout: 13.25 }),
  doit: headline('Then *do it*.', { tin: 13.7, tout: 15.95 }),
  wait: headline('The rest *can wait*.', { tin: 16.5, tout: 18.95, accent: C.terra }),
  rules: headline('Your rules. Kept *or not*.', { tin: 19.5, tout: 21.95, accent: C.terra }),
  week: headline('Four good days *make a week*.', { tin: 22.45, tout: 23.85 }),
  streak: headline('Weeks make a *streak*.', { tin: 24.1, tout: 25.1 }),
  paper: headline('Streaks unlock *new paper*.', { tin: 25.45, tout: 27.95 }),
  music: headline('Your music, *right there*.', { tin: 28.45, tout: 29.85 }),
  glance: headline('Your day, *at a glance*.', { tin: 30.05, tout: 31.0 }),
  night: headline('Easy on the eyes *at night*.', { tin: 31.45, tout: 33.45, accent: C.greenNight }),
};

// For the sound: when things are clicked, typed, cut and revealed.
const EVENTS = { clicks: [11.1, 12.9, 13.35, 18.3, 29.1, 29.7, 32.0], keys: [], whoosh: [5.4, 10.2, 13.45, 16.0, 19.0, 22.0, 25.0, 25.9, 26.9, 28.0, 30.0, 32.0, 33.6], pops: [3.1, 3.45, 34.2] };
const TYPE0 = 11.2, TYPE_STEP = 0.06;
for (let i = 1; i <= 23; i++) EVENTS.keys.push(+(TYPE0 + i * TYPE_STEP).toFixed(3));

const bgEl = document.getElementById('bg');
const bgNight = document.createElement('div');
Object.assign(bgNight.style, { position: 'absolute', inset: '0', background: C.night, display: 'none' });
bgEl.after(bgNight);
const glow = document.getElementById('glow'), scrim = document.getElementById('scrim');
const PLATES = [NT, FO, BL, RU, PR, PL, PF, PC, ST, SN, NN, X1, X2, X3, X4, X5];

function background(t) {
  // Paper colour through the film.
  const stops = [[0, C.linen], [25.9, C.linen], [26.6, C.fog], [26.9, C.fog], [27.6, C.clay], [28.0, C.clay], [28.6, C.linen], [99, C.linen]];
  let col = C.linen;
  for (let i = 1; i < stops.length; i++) if (t <= stops[i][0]) { col = mix(stops[i - 1][1], stops[i][1], E.inOut(seg(t, stops[i - 1][0], stops[i][0]))); break; }
  bgEl.style.background = col;
  // Night spreads from the click across the whole frame, then lifts for the end card.
  const wipe = E.inOut(seg(t, 32.0, 32.75)), lift = E.inOut(seg(t, 33.6, 34.4));
  bgNight.style.display = wipe > 0 && lift < 1 ? 'block' : 'none';
  bgNight.style.clipPath = `circle(${wipe * 2300}px at 870px 360px)`;
  bgNight.style.opacity = 1 - lift;
  const night = E.inOut(seg(t, 32.2, 32.55)) * (1 - lift);
  col = mix(col.startsWith('rgb') ? '#' + col.slice(4, -1).split(',').map((v) => (+v).toString(16).padStart(2, '0')).join('') : col, C.night, night);
  // Two soft glows that drift, green and clay.
  const a = 0.5 + 0.5 * Math.sin(t * 0.35), b = 0.5 + 0.5 * Math.cos(t * 0.27);
  glow.style.background = `radial-gradient(900px 700px at ${20 + a * 15}% ${25 + b * 20}%, rgba(110,155,122,${0.16 - night * 0.08}), transparent 70%),` +
    `radial-gradient(1000px 800px at ${80 - b * 15}% ${75 - a * 15}%, rgba(201,138,107,${0.13 - night * 0.06}), transparent 70%)`;
  return { col, night };
}

function render(t) {
  for (const p of PLATES) hide(p);
  for (const o of [ribbonEmpty, typed45, musicPaused, gridEmpty, ...typing, ...ticks]) o.style.display = 'none';
  cursor.style.display = 'none'; ring.style.display = 'none'; playhead.style.display = 'none';
  const { col, night } = background(t);

  // 1. Hook (0 to 3).
  // 2. Brand (3 to 5.4).
  {
    const on = seg(t, 3.0, 3.5), off = seg(t, 5.05, 5.4);
    const endOn = seg(t, 34.1, 34.7);
    const show = (t >= 2.95 && t < 5.45) || t >= 34.0;
    brand.style.display = show ? 'block' : 'none';
    if (show) {
      const end = t >= 34.0;
      const k = end ? E.back(endOn) : E.back(on);
      const out = end ? 0 : E.inOut(off);
      const yShift = end ? -70 : -40;
      mark.style.transform = `translate(-50%, calc(-50% + ${yShift}px)) scale(${(0.86 + 0.14 * k) * (1 + out * 0.04)})`;
      mark.style.opacity = clamp(k) * (1 - out);
      mark.style.filter = `blur(${out * 14 + (1 - clamp(k * 1.3)) * 10}px)`;
      const draw = end ? E.inOut(seg(t, 34.2, 34.8)) : E.inOut(seg(t, 3.1, 3.7));
      carc.style.strokeDashoffset = 1 - draw;
      const wk = E.outExpo(seg(t, end ? 34.45 : 3.4, end ? 35.1 : 4.05));
      word.style.opacity = wk; word.style.transform = `translateX(${(1 - wk) * -40}px)`; word.style.filter = `blur(${(1 - wk) * 10}px)`;
      const tk = E.outExpo(seg(t, end ? 34.85 : 3.85, end ? 35.5 : 4.5));
      tag.style.opacity = tk * (1 - out); tag.style.filter = `blur(${(1 - tk) * 12 + out * 12}px)`;
      tag.style.transform = `translate(-50%, ${(end ? 68 : 96) + (1 - tk) * 24}px)`;
      const pk = E.outExpo(seg(t, 35.3, 35.95));
      pill.style.display = end ? 'flex' : 'none';
      pill.style.opacity = pk; pill.style.transform = `translate(-50%, ${190 + (1 - pk) * 24}px)`;
      brand.style.background = end ? `radial-gradient(760px 420px at 50% 52%, rgba(243,241,235,${0.9 * E.out(seg(t, 33.9, 34.8))}) 40%, rgba(243,241,235,0) 100%)` : 'none';
    }
  }

  // 3. Every minute, one ribbon (5.4 to 10.2), then 4. focus, on the same plate.
  if (t >= 5.3 && t < 13.9) {
    const c = track(t, [
      [5.4, { cx: 720, cy: 450, s: 0.92, sy: 900, rx: 34, ry: 0, rz: 0 }],
      [6.5, { cx: 720, cy: 400, s: 1.1, sy: 520, rx: 11, ry: -5, rz: -1, e: 'outExpo' }],
      [8.3, { cx: 720, cy: 390, s: 1.17, sy: 510, rx: 8, ry: -7, rz: -1, e: 'lin' }],
      [9.3, { cx: 720, cy: 374, s: 2.05, sy: 430, rx: 4, ry: -6, rz: 0 }],
      [10.2, { cx: 720, cy: 376, s: 2.14, sy: 430, rx: 3, ry: -4, rz: 0, e: 'lin' }],
      [11.0, { cx: 535, cy: 590, s: 2.05, sx: 1170, sy: 470, rx: 5, ry: 9, rz: 0 }],
      [13.4, { cx: 535, cy: 595, s: 2.18, sx: 1170, sy: 470, rx: 4, ry: 7, rz: 0, e: 'lin' }],
      [13.9, { cx: 535, cy: 595, s: 2.4, sx: 1170, sy: 470, rx: 4, ry: 7, rz: 0, e: 'inOut' }],
    ]);
    const o = seg(t, 5.4, 5.85) * (1 - seg(t, 13.45, 13.85));
    cam(NT, { sx: 960, ...c }, { o, blur: seg(t, 13.45, 13.85) * 16 });
    // The ribbon draws itself from midnight to now.
    const rb = R.newtab.ribbon, td = R.newtab.today;
    const nowX = rb.x + rb.w * ((16 + 42 / 60) / 24) - td.x;
    const k = E.inOut(seg(t, 6.3, 8.2));
    if (t < 8.3) {
      ribbonEmpty.style.display = 'block';
      ribbonEmpty.style.clipPath = `inset(0 0 0 ${(rb.x - td.x) + k * (nowX - (rb.x - td.x))}px)`;
      Object.assign(playhead.style, { display: k > 0 && k < 1 ? 'block' : 'none', left: td.x + (rb.x - td.x) + k * (nowX - (rb.x - td.x)) - 1 + 'px', top: rb.y - 6 + 'px', height: rb.h + 12 + 'px' });
    }
    // Typing, the length, start.
    if (t >= 11.0) {
      const n = clamp(Math.floor((t - TYPE0) / TYPE_STEP), 0, 23);
      if (t < 12.9) typing[t < 11.1 ? 0 : n].style.display = 'block';
      else typed45.style.display = 'block';
      if (t < 11.1) typing[0].style.display = 'none';
    }
    if (t >= 10.3 && t < 13.6) drive(t, NT, [[10.4, 980, 830], [11.0, 470, 512], [11.35, 560, 548], [12.75, 445, 622], [13.2, 632, 622]], [11.1, 12.9, 13.35]);
  }
  // Focus (13.45 to 16.4).
  if (t >= 13.4 && t < 16.5) {
    const c = track(t, [[13.45, { cx: 720, cy: 250, s: 1.32, sy: 470, rx: 8, ry: 0 }], [14.4, { cx: 720, cy: 236, s: 1.62, sy: 450, rx: 5, ry: -2, e: 'outExpo' }],
      [16.0, { cx: 720, cy: 232, s: 1.74, sy: 450, rx: 4, ry: -3, e: 'lin' }], [16.4, { cx: 520, cy: 232, s: 1.74, sy: 450, rx: 4, ry: 12 }]]);
    const o = seg(t, 13.45, 13.85) * (1 - seg(t, 16.0, 16.35));
    cam(FO, c, { o, blur: (1 - seg(t, 13.45, 13.9)) * 16 + seg(t, 16.0, 16.35) * 18 });
    const n = Math.floor((t - 14.4) / 1.0);
    if (n >= 0) ticks[Math.min(8, n)].style.display = 'block';
  }
  // 5. Blocked (16.0 to 19.2).
  if (t >= 16.0 && t < 19.5) {
    const c = track(t, [[16.0, { cx: 920, cy: 430, s: 1.5, sy: 460, rx: 4, ry: -14 }], [16.6, { cx: 720, cy: 440, s: 1.62, sy: 460, rx: 4, ry: -5, e: 'outExpo' }],
      [19.0, { cx: 720, cy: 452, s: 1.8, sy: 460, rx: 3, ry: -2, e: 'lin' }]]);
    const o = seg(t, 16.0, 16.35) * (1 - seg(t, 19.0, 19.4));
    cam(BL, c, { o, blur: (1 - seg(t, 16.0, 16.4)) * 18 + seg(t, 19.0, 19.4) * 16 });
    if (t >= 17.2 && t < 19.0) drive(t, BL, [[17.35, 960, 690], [18.1, 722, 522]], [18.3]);
  }
  // 6. Rules (19.0 to 22.2).
  if (t >= 19.0 && t < 22.5) {
    const sd = R.newtab.side;
    const c = track(t, [[19.0, { cx: sd.x + sd.w / 2, cy: sd.y + sd.h / 2 - 40, s: 1.7, sx: 1140, sy: 480, rx: 9, ry: -14 }],
      [19.8, { cx: sd.x + sd.w / 2, cy: sd.y + sd.h / 2 - 50, s: 2.02, sx: 1140, sy: 470, rx: 7, ry: -9, e: 'outExpo' }],
      [22.2, { cx: sd.x + sd.w / 2, cy: sd.y + sd.h / 2 - 60, s: 2.16, sx: 1140, sy: 470, rx: 6, ry: -5, e: 'lin' }]]);
    const o = seg(t, 19.0, 19.4) * (1 - seg(t, 22.0, 22.35));
    cam(RU, c, { o, blur: (1 - seg(t, 19.0, 19.4)) * 16 + seg(t, 22.0, 22.35) * 16, spot: [sd.x + sd.w / 2, sd.y + sd.h / 2, 620] });
  }
  // 7. Progress: the week, then the year (22.0 to 25.3).
  if (t >= 22.0 && t < 25.5) {
    const pr = R.progress, st = pr.streak, yr = pr.year, gd = pr.grid;
    const c = track(t, [[22.0, { cx: st.x + st.w / 2, cy: st.y + st.h / 2, s: 1.45, sx: 1180, sy: 500, rx: 8, ry: -12 }],
      [22.8, { cx: st.x + st.w / 2, cy: st.y + st.h / 2 - 20, s: 1.62, sx: 1180, sy: 480, rx: 6, ry: -8, e: 'outExpo' }],
      [23.4, { cx: st.x + st.w / 2, cy: st.y + st.h / 2 - 30, s: 1.66, sx: 1180, sy: 480, rx: 6, ry: -7, e: 'lin' }],
      [24.2, { cx: yr.x + yr.w / 2, cy: yr.y + yr.h / 2, s: 1.3, sx: 960, sy: 430, rx: 7, ry: 0 }],
      [25.3, { cx: yr.x + yr.w / 2, cy: yr.y + yr.h / 2, s: 1.36, sx: 960, sy: 430, rx: 6, ry: 2, e: 'lin' }]]);
    const o = seg(t, 22.0, 22.4) * (1 - seg(t, 25.0, 25.35));
    cam(PR, c, { o, blur: (1 - seg(t, 22.0, 22.4)) * 16 + seg(t, 25.0, 25.35) * 16 });
    const k = E.inOut(seg(t, 23.7, 25.0));
    if (k < 1) { gridEmpty.style.display = 'block'; gridEmpty.style.clipPath = `inset(0 0 0 ${k * gd.w}px)`; }
  }
  // Papers (25.0 to 28.2).
  if (t >= 25.0 && t < 28.6) {
    const c = track(t, [[25.0, { cx: 720, cy: 450, s: 0.92, sy: 500, rx: 14, ry: -18, rz: 0 }], [25.8, { cx: 720, cy: 450, s: 1.0, sy: 480, rx: 12, ry: -10, e: 'outExpo' }],
      [28.2, { cx: 720, cy: 450, s: 1.06, sy: 480, rx: 10, ry: 10, e: 'lin' }]]);
    const o = seg(t, 25.0, 25.4) * (1 - seg(t, 28.0, 28.4));
    const blur = (1 - seg(t, 25.0, 25.4)) * 16 + seg(t, 28.0, 28.4) * 16;
    cam(PL, c, { o, blur }); cam(PF, c, { o, blur }); cam(PC, c, { o, blur });
    const wf = E.inOut(seg(t, 25.9, 26.6)), wc = E.inOut(seg(t, 26.9, 27.6));
    PF.layer.style.clipPath = `circle(${wf * 900}px at 720px 450px)`;
    PC.layer.style.clipPath = `circle(${wc * 900}px at 720px 450px)`;
    if (wf <= 0) hide(PF); if (wc <= 0) hide(PC);
  }
  // 8. Music, then the day (28.0 to 31.2).
  if (t >= 28.0 && t < 31.5) {
    const m = R.newtab.music, sd = R.newtab.side;
    const c = track(t, [[28.0, { cx: m.x + m.w / 2, cy: m.y + m.h / 2 + 30, s: 2.6, sx: 1120, sy: 470, rx: 8, ry: -12 }],
      [28.8, { cx: m.x + m.w / 2, cy: m.y + m.h / 2 + 10, s: 3.1, sx: 1120, sy: 450, rx: 5, ry: -7, e: 'outExpo' }],
      [29.95, { cx: m.x + m.w / 2, cy: m.y + m.h / 2 + 10, s: 3.2, sx: 1120, sy: 450, rx: 5, ry: -6, e: 'lin' }],
      [30.8, { cx: sd.x + sd.w / 2, cy: sd.y + sd.h / 2 - 50, s: 2.05, sx: 1140, sy: 470, rx: 6, ry: -9 }],
      [31.3, { cx: sd.x + sd.w / 2, cy: sd.y + sd.h / 2 - 55, s: 2.1, sx: 1140, sy: 470, rx: 6, ry: -8, e: 'lin' }]]);
    const o = seg(t, 28.0, 28.4) * (1 - seg(t, 31.1, 31.45));
    const sp = track(t, [[29.95, { x: m.x + m.w / 2, y: m.y + m.h / 2, r: 300 }], [30.8, { x: sd.x + sd.w / 2, y: sd.y + sd.h / 2, r: 560 }]]);
    cam(NT, c, { o, blur: (1 - seg(t, 28.0, 28.4)) * 16 + seg(t, 31.1, 31.45) * 16, spot: [sp.x, sp.y, sp.r] });
    if (t >= 29.1 && t < 29.7) musicPaused.style.display = 'block';
    if (t >= 28.4 && t < 30.2) drive(t, NT, [[28.5, m.x + m.w / 2 + 30, m.y + 90], [29.0, R.newtab.pause.x + 13, R.newtab.pause.y + 14], [29.95, R.newtab.pause.x + 60, R.newtab.pause.y + 70]], [29.1, 29.7]);
  }
  // 9. Night (31.2 to 33.6).
  if (t >= 31.1 && t < 34.0) {
    const nb = R.settings.night, px = nb.x + nb.w / 2, py = nb.y + nb.h / 2;
    const c = track(t, [[31.1, { cx: px + 120, cy: py + 60, s: 1.7, sx: 1100, sy: 470, rx: 8, ry: -12 }],
      [31.8, { cx: px + 110, cy: py + 50, s: 2.05, sx: 1100, sy: 460, rx: 6, ry: -7, e: 'outExpo' }],
      [32.9, { cx: px + 100, cy: py + 50, s: 2.15, sx: 1100, sy: 460, rx: 5, ry: -5, e: 'lin' }]]);
    const o = seg(t, 31.1, 31.45) * (1 - seg(t, 32.85, 33.2));
    const blur = (1 - seg(t, 31.1, 31.45)) * 16 + seg(t, 32.85, 33.2) * 14;
    const spot = [px + 100, py + 60, 700];
    cam(ST, c, { o, blur, spot }); cam(SN, c, { o, blur, spot });
    const w = E.inOut(seg(t, 32.0, 32.7));
    SN.layer.style.clipPath = `circle(${w * 1700}px at ${px}px ${py}px)`;
    if (w <= 0) hide(SN);
    if (t >= 31.3 && t < 32.9) drive(t, w > 0.5 ? SN : ST, [[31.4, px + 160, py + 140], [31.9, px, py]], [32.0]);
    const n = track(t, [[32.85, { cx: 720, cy: 420, s: 1.0, sy: 500, rx: 14, ry: 10 }], [33.4, { cx: 720, cy: 420, s: 1.12, sy: 480, rx: 9, ry: 4, e: 'outExpo' }],
      [34.0, { cx: 720, cy: 420, s: 1.16, sy: 480, rx: 8, ry: 2, e: 'lin' }]]);
    cam(NN, n, { o: seg(t, 32.85, 33.2) * (1 - seg(t, 33.6, 34.0)), blur: (1 - seg(t, 32.85, 33.2)) * 14 + seg(t, 33.6, 34.0) * 18 });
  }
  // 10. The end card (33.6 to the end).
  if (t >= 33.7) {
    const k = E.outExpo(seg(t, 33.8, 35.0)), d = t - 33.7;
    const set = [
      [X1, { cx: 720, cy: 450, s: 0.52, sx: 300 - d * 6, sy: 260 + d * 3, rx: 18, ry: 22, rz: -6 }],
      [X2, { cx: 720, cy: 450, s: 0.46, sx: 1660 + d * 5, sy: 250 - d * 2, rx: 16, ry: -24, rz: 5 }],
      [X3, { cx: 720, cy: 900, s: 0.4, sx: 260 + d * 4, sy: 930 - d * 4, rx: -14, ry: 20, rz: 4 }],
      [X5, { cx: 720, cy: 450, s: 0.44, sx: 1740 - d * 4, sy: 960 + d * 3, rx: -16, ry: -22, rz: -5 }],
      [X4, { cx: 146, cy: 300, s: 0.78, sx: 1480 + d * 3, sy: 590 - d * 2, rx: 6, ry: -26, rz: 3 }],
    ];
    for (const [p, c] of set) cam(p, { ...c, s: c.s * (0.9 + 0.1 * k) }, { o: k * 0.62, blur: 2.2 + (1 - k) * 12 });
  }

  // The scrim behind bottom headlines, in the paper's colour.
  const [r, g, b] = (col.startsWith('rgb') ? col.slice(4, -1).split(',').map(Number) : hex(col));
  const scrimOn = clamp(seg(t, 5.7, 6.2) * (1 - seg(t, 33.3, 33.8)));
  scrim.style.background = `linear-gradient(to top, rgba(${r},${g},${b},0.94) 0px, rgba(${r},${g},${b},0.82) 150px, rgba(${r},${g},${b},0) 470px)`;
  scrim.style.opacity = scrimOn;

  const ink = mix(C.ink, C.cream, night), accentGreen = mix(C.green, C.greenNight, night);
  for (const h of Object.values(H)) drawHeadline(h, t, ink, h.accent === C.green ? accentGreen : h.accent);

  grain.style.backgroundPosition = `${(Math.floor(t * 24) * 73) % 256}px ${(Math.floor(t * 24) * 151) % 256}px`;
}

window.render = render;
window.DURATION = DURATION;
window.EVENTS = EVENTS;
window.ready = Promise.all([document.fonts.ready, ...imgs.map((i) => i.decode())]).then(() => { render(0); return true; });
