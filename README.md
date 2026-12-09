# Daybook

A Chrome extension that records where your browsing time goes and draws it as a
day's timeline, midnight to midnight.

It is a variation of my earlier extension, Parrot Productivity
([productivity-extension](https://github.com/YYZ-CR/productivity-extension)): the same
tracking, site categories and blocker, in a smaller and calmer product, without the
parrot, coins, cosmetics, XP or pixel-art UI.

## What it does
- Tracks time per site, per day and per hour, and scores the day: focus % is productive
  time over productive plus distracting time.
- A weekly streak: a week counts when 4 of its 7 days reach your goal. Streaks unlock
  new paper tones.
- Rules you write ("no youtube.com before 12 pm", "at most 30 minutes on reddit.com a
  day"), each kept or missed per day, and optionally enforced by blocking.
- Focus sessions with an optional list of allowed sites.
- A new tab page, a popup, a year grid and a monthly recap.

Everything stays in `chrome.storage.local`. Nothing is sent anywhere.

## Install
1. Open `chrome://extensions` and switch on Developer mode.
2. Choose "Load unpacked" and pick this folder.

## Tests
```
node tests/core.test.mjs
node tests/tracking.test.mjs
```
The browser tests in `tests/browser/` drive the real extension with Playwright.

## Licence
The fonts in `fonts/` are under the SIL Open Font License; the licences sit beside them.
