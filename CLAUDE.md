# Candid

A Chrome MV3 extension that records where browsing time goes, drawn as a day's
timeline. It replaces Parrot Productivity (`../productivity-tracker`) with a
smaller product: the same tracking, without the parrot, coins, cosmetics, XP or
the pixel-art UI. It was called Daybook until December 2026; old Daybook
backups still import.

## Design source
Figma: https://www.figma.com/design/bRXuOLBcKWxmgze7p12PJj
- Style is **A Tonal** (page "Round 4: style variations"): no outlines, cards a shade
  darker than the page, soft fills, the day as one continuous ribbon.
- Focus mode and Night: page "Round 3: Candid". Progress page, year grid and monthly
  recap: page "Round 5: rewards (Tonal)". Where a mock shows a to-do list, that feature
  was cut; the new tab shows today's rules in its place.
- Fonts are self-hosted in `fonts/` (OFL, licences beside them): Instrument Serif for
  headings and big numbers, Geist for everything else.

## What it does
- **Tracking**: seconds per site per day (`tracking_*`) and per hour (`hourly_*`).
- **Categories**: productive / distracting / neutral per site. Focus % is
  productive / (productive + distracting); neutral time is left out of it.
- **Goal**: a day is at goal when focus % >= the goal (default 60) with at least
  10 minutes of scored time.
- **Weekly streak**: a week (Monday to Sunday) counts when **4 of its 7 days** reach
  the goal. The current week joins the streak the moment it reaches 4.
- **Paper tones** are the reward: Linen from the start, Fog at a 2-week streak, Clay
  at 8. Unlocks are stored and never taken back. Night is a setting, not a reward.
- **Rules** the user writes: no SITE before/after an hour, at most N minutes on SITE a
  day, N focus sessions before an hour. SITE can be "anything distracting". Each day
  is kept or missed (a stray minute is forgiven). A rule only blocks if the user
  switched blocking on for it; sessions rules never block.
- **Focus sessions**: a name, a length, optional allowed sites. With allowed sites,
  everything else is blocked while it runs. Pause, resume, end.
- **Blocked page**: always offers "Allow 5 minutes". There is no strict mode.
- **Year grid** (one square per day, shaded by productive hours) and a **monthly recap**
  (tap-through slides for the previous month).
- **Spotify** (optional): the new tab's top bar shows what is playing, with previous,
  play or pause, next, and a progress line. It shows in every layout, focus included; with
  no track to show (not connected, nothing playing, no answer) it is the Spotify mark
  alone, linked to `spotify:`. Needs Premium. `lib/spotify.js`, PKCE with the user's own client ID.
- **Google Calendar** (optional, read-only): today's events from the calendars shown in
  Google Calendar. They share the new tab's rules card behind two text tabs (the open one
  kept in `localStorage` as `candid-nt-card`), and the next event is named beside today's
  totals. Not connected, the card is "Rules today" as before. `lib/gcal.js`, Google's token
  flow with the user's own web client ID; renewed hidden while signed in to Google.
- Both are connected in Settings, which shows the redirect URI to register
  (`chrome.identity.getRedirectURL()`). Design: Figma page "Round 6: Spotify and calendar"
  (option D and the Spotify row are the chosen ones).
- **Toolbar icon**: a c on a rounded square coloured by today: plain ink under 10 scored
  minutes, green at the goal, amber within 15 points below it, terracotta further below.
  The tooltip gives the figure. `ICON_C` / `ICON_TONES` / `iconTone()` in `lib/core.js`
  are the one description; the worker draws it live (`updateIcon()`), and
  `node tools/make-icons.mjs` writes the static PNGs (the plain tone) from it.

## Stack
- Vanilla JS, no build step, no npm packages at runtime. Classic scripts, not modules.
- `lib/core.js`: pure calculations (scoring, streak, rules, formatting). Loaded by the
  worker (`importScripts`), every page and the tests. No `chrome.*` in it.
- `lib/ui.js`: page helpers (`el`, `renderRibbon`, `weekDots`, `watchTheme`,
  `computeStreak`, `readAllDays`, `flushNow`, `openApp`, ...). Read it before writing a
  page; use what is there instead of re-implementing it. The month helpers the
  Progress tiles and the recap share are `window.CandidMonth`, wrapped so their names
  stay out of the global scope (classic scripts share one, and a repeated `const` throws).
  `lib/spotify.js` and `lib/gcal.js` follow the same pattern (`window.CandidSpotify`,
  `window.CandidCalendar`) and are loaded by the new tab and the app, after `lib/ui.js`.
- **No native `<select>`, number spinner or `<datalist>`.** They open the system's own
  menu, which ignores the paper and the mode. Use `dropdown()`, `stepper()` and
  `suggestions()` from `lib/ui.js`, or a `.seg` switch for two to four choices.
- `tokens.css` (colours, per paper and mode) and `base.css` (fonts, reset, `.card`,
  `.btn`, `.chip`, `.dot`, `.field`, `.switch`, `.ribbon`, `.week`) are shared. Page
  sheets add layout. Every page `<head>` starts with `theme-init.js`, then
  `tokens.css`, `base.css`, its own sheet; scripts are `lib/core.js`, `lib/ui.js`, then
  its own, and it calls `watchTheme()`.
- Popup is 292px wide; Chrome caps its height at 600px.
- CSP is the MV3 default: no inline `<script>`, no `onclick=` attributes.

## Storage (`chrome.storage.local`)
| Key | Shape |
| --- | --- |
| `tracking_YYYY-MM-DD` | `{ domain: seconds }` |
| `hourly_YYYY-MM-DD` | `{ hour: { domain: seconds } }` |
| `categories` | `{ domain: 'productive' \| 'unproductive' \| 'neutral' }` (absent = neutral) |
| `productivitySettings` | `{ threshold }` (the goal, 10 to 90) |
| `appearance` | `{ paper: 'linen'\|'fog'\|'clay', mode: 'light'\|'night'\|'auto' }` |
| `rules` | array, see `sanitizeRule()` in `lib/core.js` |
| `activeFocus` | the running session, see `focusStart()` in `background.js` |
| `focusHistory` | `[{ name, start, end, minutes, workedSecs, finished }]`, newest last |
| `overrides` | `{ domain: expiryMs }` |
| `unlockedPapers` | `['linen', ...]` |
| `recapSeen` | `'YYYY-MM'` of the last recap opened |
| `spotify` | `{ clientId, access, refresh, expires }`; tokens absent when not connected |
| `gcal` | `{ clientId, on, access, expires, hint }`; `hint` is the account, for renewals |
| `_session` | the worker's in-flight session; pages never touch it |

The first five keep the old extension's shapes, so an old JSON export imports as a copy.
Export leaves out `_session`, `spotify` and `gcal`: sign-in tokens never go in a backup file.

## Messages to the worker
`FLUSH_NOW` (write the session in progress), `FOCUS_START { name, minutes, allowlist }`,
`FOCUS_PAUSE`, `FOCUS_RESUME`, `FOCUS_END`, `GRANT_OVERRIDE` (blocked page only).
Pages change focus sessions only through these; everything else they write directly.

## Testing
- `node tests/tracking.test.mjs` and `node tests/core.test.mjs`: `node:` builtins only.
- `node tests/browser/<name>.mjs` drive the real extension and need the Playwright below:
  `import` (an old Parrot backup, twice, never summing a day; export; clear), `ui` (the
  app's navigation and pages), `controls` (the dropdown, stepper and suggestions, by mouse
  and keyboard, and the rule they save), `icon` (the live toolbar icon's tone, tooltip and
  pixels as today changes), `connect` (Spotify and Google Calendar against mocked endpoints:
  token refresh, controls, today's events, the shared card's tabs, export without tokens,
  disconnecting; `SHOTS=<folder>` saves screenshots). `open({ before })` in `launch.mjs`
  sets routes before the page first loads, so no request reaches a real service.
- `node tools/shot.mjs <page> <out.png> [--mode=night] [--paper=fog] [--focus] [--empty]
  [--at=16:42] [--url=https://...]` screenshots the real extension with a year of sample
  data (`tools/sample-data.mjs`). `--at` fixes the page's clock, so a daytime state can be
  shot at any hour; `--url` fakes the popup's active tab.
  Pages: `popup`, `newtab`, `app#today`, `app#progress`, `app#sites`, `app#settings`,
  `blocked?d=...`, `recap?m=YYYY-MM`. Exits 1 on any console or page error.
- `tools/demo/` builds the demo video: `node tools/demo/capture.mjs` (2x plates of the real
  extension, sample data, Spotify and Calendar mocked, plus element boxes), `node
  tools/demo/render.mjs` (`stage.html`/`stage.js`, a pure `render(t)`, stepped at 60 fps into
  ffmpeg; `--stills=1,6.5` for review frames), `python tools/demo/audio.py` (the synthesised
  soundtrack, timed by `out/events.json`). Output in `tools/demo/out/`, which is not committed.
  - It loads the extension over CDP (`Extensions.loadUnpacked`) in Playwright's own
    Chromium, using the Playwright install in `../productivity-tracker`. Recent Chromium
    ignores `--load-extension` silently, and a manifest naming a missing page fails to
    load with no error unless loaded over CDP.

## Porting from the old extension
The tracking engine was ported with its tests, not rewritten: `flushSession()` keeps
the hour-boundary remainder carry and both `withLock` sections. Each is pinned by a test
with a negative control. Do not port coins, XP, cosmetics, the parrot, sounds, the
pixel-art pipeline, the onboarding tour or card inspect.

## Copy
- No em dashes anywhere, in UI copy or comments. No emoji or symbol glyphs as icons.
- Plain, calm sentences. Sentence case.

## Git
- Commits are authored by the owner: `user.name "Yang Yang"`,
  `user.email "93162570+YYZ-CR@users.noreply.github.com"` (set in this repo's config).
- Commit only when asked. No Claude or Anthropic attribution anywhere.
