<p align="center">
  <img src="icons/icon128.png" width="84" alt="" />
</p>

<h1 align="center">Candid</h1>

<p align="center">
  <em>See your day as it was.</em><br />
  A calm Chrome extension that draws where your browsing time goes as one ribbon, midnight to midnight.
</p>

<p align="center">
  <a href="docs/demo.mp4"><img src="docs/demo.webp" width="100%" alt="Candid's new tab: the day's ribbon fills in, then a focus session starts and a distracting site is blocked." /></a>
  <br />
  <sub><a href="docs/demo.mp4">Watch the full demo</a> (39 seconds, with sound)</sub>
</p>

## Version 2, and a lot quieter

Candid is the second version of my earlier extension, Parrot Productivity. The tracking
engine came across with its tests, but almost everything around it went. There's no
parrot, no coins, no XP, no cosmetics shop, no sounds and no pixel art. What's left is
the honest part: where the time went, and whether the day met your goal.

The name is the idea. Candid as in honest and unposed: the day as it was, not as you
meant it to go.

## What it does

<table>
  <tr>
    <td width="50%"><img src="docs/newtab.jpg" alt="The new tab: the clock, today's ribbon and focus, a Now card and today's calendar" /></td>
    <td width="50%"><img src="docs/focus.jpg" alt="A focus session running, with its timer and allowed sites" /></td>
  </tr>
  <tr>
    <td><b>The day as one ribbon.</b> Every site is timed to the second, hour by hour, and the new
    tab draws today from midnight to midnight. Focus % is productive time over productive plus
    distracting; neutral time stays out of it.</td>
    <td><b>Focus sessions.</b> Name one thing, pick a length, and optionally list the sites
    you need. Everything else is blocked until the session ends, though a blocked page
    always offers five more minutes.</td>
  </tr>
  <tr>
    <td><img src="docs/progress.jpg" alt="The Progress page: the weekly streak and your rules, kept or missed" /></td>
    <td><img src="docs/night.jpg" alt="The new tab at night" /></td>
  </tr>
  <tr>
    <td><b>Rules and streaks.</b> Write your own rules ("no youtube.com before 12 pm", "at most
    30 minutes on reddit.com a day"), each kept or missed per day. A week counts when 4 of its
    7 days reach your goal, and streaks unlock new paper tones.</td>
    <td><b>Light, night and three papers.</b> Linen, Fog and Clay, each with a night version.
    There's also a popup, a year grid of every day and a monthly recap.</td>
  </tr>
</table>

Optional extras on the new tab: **Spotify** controls (needs Premium) and **today's Google
Calendar**, read-only.

## Privacy

Your browsing data stays in `chrome.storage.local` and is never sent anywhere. If you
connect Spotify or Google Calendar, the extension talks to their APIs directly, and only
to show what's playing and today's events. Their sign-in tokens stay on your machine and
are left out of exports.

## Install

1. Download or clone this repository.
2. Open `chrome://extensions` and switch on **Developer mode**.
3. Choose **Load unpacked** and pick the folder.

Settings can import a backup from Parrot Productivity, so your history comes with you.

## Connecting Spotify and Google Calendar

Both use an app of your own, so there's no shared secret. Settings shows the redirect URI
to register for each.

- **Spotify:** create an app at developer.spotify.com, tick Web API, add the redirect URI,
  and paste the app's client ID into Settings.
- **Google Calendar:** in the Google Cloud console, enable the Google Calendar API, set up
  the OAuth consent screen with yourself as a test user, then create an OAuth client of
  type Web application with the redirect URI. Paste its client ID into Settings.

The redirect URI follows the extension's ID, which for an unpacked extension follows its
folder. If you move the folder, register the new URI.

## Development

Vanilla JavaScript with no build step and no runtime packages.

```
node tests/core.test.mjs
node tests/tracking.test.mjs
```

The browser tests in `tests/browser/` drive the real extension with Playwright; the
Spotify and Calendar test answers every request to those services itself.
`tools/shot.mjs` screenshots any page with a year of sample data, and `tools/demo/`
rebuilds the demo video from the real extension.

## Licence

The fonts in `fonts/` (Instrument Serif and Geist) are under the SIL Open Font License,
and their licences sit beside them.
