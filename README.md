# Candid

A Chrome extension that records where your browsing time goes and draws it as a
day's timeline, midnight to midnight. Candid as in honest and unposed: the day as it
was, not as you meant it to go.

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
- Optional: Spotify controls and today's Google Calendar events on the new tab.

Your browsing data stays in `chrome.storage.local` and is never sent anywhere. If you
connect Spotify or Google Calendar, the extension talks to their APIs directly, and only
to show what is playing and today's events. Their sign-in tokens stay on your machine
and are left out of exports.

## Install
1. Open `chrome://extensions` and switch on Developer mode.
2. Choose "Load unpacked" and pick this folder.

## Connecting Spotify and Google Calendar
Both use an app of your own, so there is no shared secret. Settings shows the redirect
URI to register for each.
- **Spotify** (needs Premium): create an app at developer.spotify.com, tick Web API, add
  the redirect URI, and paste the app's client ID into Settings.
- **Google Calendar**: in the Google Cloud console, enable the Google Calendar API, set up
  the OAuth consent screen with yourself as a test user, then create an OAuth client of
  type Web application with the redirect URI. Paste its client ID into Settings.

The redirect URI follows the extension's ID, which for an unpacked extension follows its
folder: move the folder and you need to register the new URI.

## Tests
```
node tests/core.test.mjs
node tests/tracking.test.mjs
```
The browser tests in `tests/browser/` drive the real extension with Playwright. The
Spotify and Calendar test answers every request to those services itself.

## Licence
The fonts in `fonts/` are under the SIL Open Font License; the licences sit beside them.
