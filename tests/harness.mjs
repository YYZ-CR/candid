// Shared test harness: evaluates background.js in a vm with a stubbed chrome.
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

export const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const WORKER = process.env.WORKER || join(root, 'background.js');

export function makeReport() {
  let pass = 0, fail = 0;
  const failures = [];
  const check = (name, cond, detail) => {
    if (cond) { pass++; return; }
    fail++;
    failures.push(`${name}${detail ? ` (${detail})` : ''}`);
  };
  const eq = (name, actual, expected) => check(name, Object.is(actual, expected), `expected ${expected}, got ${actual}`);
  const near = (name, actual, expected, tol) => check(name, Math.abs(actual - expected) <= tol, `expected ~${expected}, got ${actual}`);
  const done = () => {
    console.log(`\n${pass} passed, ${fail} failed`);
    if (failures.length) {
      console.log('\nFailures:');
      for (const f of failures) console.log(`  x ${f}`);
      process.exit(1);
    }
  };
  return { check, eq, near, done };
}

// Loads lib/core.js alone, for the pure calculations.
export function loadCore() {
  const ctx = createContext({ console, Date, Math, JSON, Object, Array, String, Number, URL, Set, Map, isNaN });
  runInContext(readFileSync(join(root, 'lib/core.js'), 'utf8') + '\nthis.__c = { DEFAULT_GOAL, STREAK_DAYS_PER_WEEK, MIN_SCORED_SECS, RULE_GRACE_SECS, PAPERS, ANY_DISTRACTING };', ctx);
  return ctx;
}

// ── harness ──────────────────────────────────────────────────────────────────
// `hops(op)` is how many microtask hops a storage call takes before acting. Zero
// keeps calls resolving in order; the fuzz test randomises it, and one test
// slows `remove` alone to model a backend that does not service calls FIFO. A
// `get` snapshots AFTER its hops, as a real read sees whatever is committed.
export function makeArea(initial = {}, hops = () => 0) {
  const data = { ...initial };
  const norm = (keys) => (Array.isArray(keys) ? keys : typeof keys === 'string' ? [keys] : Object.keys(keys ?? data));
  return {
    data,
    get: async (keys) => {
      for (let i = hops('get'); i > 0; i--) await null;
      if (keys == null) return { ...data };
      const out = {};
      for (const k of norm(keys)) if (k in data) out[k] = data[k];
      return out;
    },
    set: async (obj) => { for (let i = hops('set'); i > 0; i--) await null; Object.assign(data, obj); },
    remove: async (keys) => { for (let i = hops('remove'); i > 0; i--) await null; for (const k of norm(keys)) delete data[k]; },
  };
}

export function load(initial = {}, hops) {
  const area = makeArea(initial, hops);
  const store = { data: area.data };
  const noop = () => {};
  const listener = { addListener: noop, removeListener: noop };
  let messageListener = null;
  let alarmListener = null;
  const tabs = { list: [], updated: [] };
  const alarmState = new Map();
  const chrome = {
    storage: { local: area, onChanged: listener },
    alarms: {
      create: (name, opts) => { alarmState.set(name, { name, ...(opts || {}) }); },
      clear: async (n) => alarmState.delete(n),
      get: async (n) => alarmState.get(n),
      onAlarm: { addListener: (fn) => { alarmListener = fn; }, removeListener: noop },
    },
    tabs: {
      onActivated: listener, onUpdated: listener, onRemoved: listener,
      query: async () => tabs.list,
      get: async () => ({}),
      update: async (id, opts) => { tabs.updated.push({ id, ...opts }); },
      create: async () => {},
    },
    windows: { onFocusChanged: listener, getAll: async () => [], WINDOW_ID_NONE: -1 },
    idle: { onStateChanged: listener, setDetectionInterval: noop, queryState: async () => 'active' },
    runtime: {
      onInstalled: listener, onStartup: listener,
      onMessage: { addListener: (fn) => { messageListener = fn; }, removeListener: noop },
      getURL: (p) => `chrome-extension://test/${p}`,
    },
    notifications: { create: noop },
    action: { setBadgeText: noop, setBadgeBackgroundColor: noop },
  };
  const ctx = createContext({ chrome, console, Date, Math, JSON, Object, Array, String, Number, URL, URLSearchParams, Set, Map, Promise, setTimeout, clearTimeout, isNaN, parseInt, parseFloat });
  ctx.importScripts = (...files) => { for (const f of files) runInContext(readFileSync(join(root, f), 'utf8'), ctx, { filename: f }); };
  runInContext(readFileSync(WORKER, 'utf8'), ctx, { filename: 'background.js' });
  // Top-level `let` bindings are not properties of the vm global; evaluate to reach them.
  const peek = (expr) => runInContext(expr, ctx);
  const poke = (stmt) => runInContext(stmt, ctx);
  const sendMessage = (msg, sender = {}) =>
    new Promise((resolve) => { messageListener(msg, sender, resolve); });
  const fireAlarm = (name) => alarmListener({ name });
  return { ctx, store, tabs, alarmState, peek, poke, sendMessage, fireAlarm };
}

export const dk = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
