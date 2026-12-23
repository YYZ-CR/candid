# Decision log

## 2026-12-03

### 09:50 UTC — Fresh repo for the redesign; engine ported, not rewritten *(no commit)*
- New folder beside `productivity-tracker`, not a branch of it: of 47k lines there, about
  18k are rewards, parrot, pixel art, onboarding and sound, all of which the redesign drops.
- The tracking engine (`background.js`, content scripts, their tests: about 8.5k lines)
  is ported with its tests, because its fixes are subtle and the tests record them.
- Storage shapes kept identical, so old history imports from the old JSON export.
- Rejected: a branch of the old repo, which would mean deleting most of it first.
- Rejected: a full rewrite of the engine, which would lose fixes the tests encode.
- Only the manifest, palette and project notes exist so far.

### 09:53 UTC — Weekly streak counts 4 of 7 days *(no commit)*
- Owner delegated it. A week counts when 4 of its 7 days reach the goal.
- Covers both kinds of week with one rule: weekends off plus one slow weekday, or a
  weekend worker with three days off.
- Rejected: 5 of 7, which demands every weekday of anyone who rests at weekends.
- Rejected: weekdays only, which wrongs anyone whose working days are not Mon to Fri.
- Figma's Weekly streak card copy updated to match (2 of 4, one more day needed).

### 09:53 UTC — Feature cut proposed, awaiting owner *(no commit)*
- Keep: tracking, categories, site blocker, rules, focus sessions (a name, a length and
  an optional allowlist), JSON export and import.
- Drop: pomodoro cycles, stash, task categories and calendar; to-dos; the check-in
  overlay; YouTube focus mode. Sync deferred until two computers are actually in use.
- Unverified: whether rules should block or only be checked.

### 10:21 UTC — Build plan: engine ported, rules replace the blocker *(no commit)*
- Owner approved the 09:53 feature cut and keep-score rules; now building the whole extension.
- Rules ARE the blocker: a rule blocks only when its own switch is on. Replaces schedules
  and the block list. Rejected: keeping both, two ways to say the same thing.
- "Allow 5 minutes" always offered; no strict mode. Rejected: strict mode, the punishment
  feel the owner wanted gone.
- Streak and rule status are computed from history on read, not stored by a midnight
  rollover. No rollover state to race or sync. Cost: changing a category or the goal
  rewrites past days. Paper unlocks are stored so they are never taken back.
- Focus sessions: name, length, optional allowlist, pause. Rejected: pomodoro cycles,
  stash, detour (the 5-minute allowance covers it).
- New tab search uses chrome.search (the user's own engine), not a hard-coded Google URL.
- Screenshot harness loads the extension over CDP: Chromium 151 ignores --load-extension,
  and a manifest naming a missing page failed with no error until loaded that way.
- Verified live: a real page is recorded, a blocking rule redirects. Idle detection reads
  the real OS state, so an unattended run records nothing until stubbed.

### 10:32 UTC — Pages built; the extension is complete *(no commit)*
- Built in parallel, one builder per surface (popup, new tab, app shell with Today, Sites,
  Settings, Progress with the recap); each checked against screenshots I took myself.
- Paper tones get a night version each. Rejected: night ignoring the paper, which hid the
  only reward from anyone using Night.
- Import keeps the larger copy of a day, never the sum, so importing twice is harmless.
  Accepts an old Parrot Productivity backup; coins, cosmetics and unknown keys are dropped.
- "Not sorted yet" asks only about sites with no category; Neutral chosen by hand is an
  answer. Days with nothing tracked do not count for or against a rule.
- The recap's focus line says "Leaving neutral sites aside," because focus % excludes them.
- Month helpers moved into lib/ui.js. Rejected: the recap loading the Progress page script.
- Unverified: autofocus on the new tab's search box (Chrome usually keeps the address bar
  focused there), and the end-of-session desktop notification, reasoned, not seen.

### 15:48 UTC — Owner review: native controls out, Past 8 weeks out, a "d" icon *(no commit)*
- Native dropdowns, number spinners and the site datalist replaced with controls drawn in
  the theme (lib/ui.js). The Sites category picker became the three-way switch its rows
  already use. Rejected: styling <select> itself; the open menu is the OS's and ignores it.
- Past 8 weeks strip removed from Progress: it repeated the streak count and the year grid,
  and on a new profile was a row of empty bars. Its "the streak began..." line went with it.
- Toolbar icon is a d coloured by today: ink under 10 scored minutes, green at goal, amber
  within 15 points, terracotta below. Rejected: a smooth blend between red and green (the
  middle is a muddy brown), and colouring the d alone (thin strokes vanish at 16px).
- Night swatches in Settings show each paper's night colours.
- Not done, noted for the owner: Sites lists all 60 starter sites; Today's By hour card
  repeats the timeline above it.

## 2026-12-09

### 22:45 UTC: Day ribbon runs midnight to midnight; first public push · initial commit
- The day ribbon is always 12 am to 12 am, so its width means the same thing every day.
  Rejected: 8 am to 8 pm widened to the hours used (the old rule), which stretched or
  shrank the bar from day to day. The month picture keeps the old rule; not asked.
- Public repo `YYZ-CR/daybook`. The README names Parrot Productivity and links its repo,
  which is private, so the link only works for the owner.
- .gitignore keeps exported backups and the import test's JSON out of git. All tracking
  data in the repo is generated (tools/sample-data.mjs).
- Kept public: CLAUDE.md with the Figma link (the file's own sharing setting still
  decides who can open it) and this log. Rejected: leaving both out, as the sibling repo
  tracks them too.

### 23:07 UTC: Spotify and Google Calendar on the new tab *(no commit)*
- Both use the user's own app (Spotify PKCE, Google token flow), client ID typed in
  Settings. Rejected: a client ID in the manifest, which would put it in the public repo,
  and chrome.identity.getAuthToken, which ties Calendar to Chrome's signed-in profile.
- Calendar shares the rules card behind two text tabs, plus a "Next" line by the totals
  (Figma "Round 6", option D). Rejected: a side column (built first; the owner found it
  out of place), events on a ribbon lane (no titles, ambiguous), the next event in the Now
  card (page scrolls), a calendar card with rules cut to one line (hides which rule).
- Spotify stays in the top bar; square cover and a progress line. Nothing playing: the
  Spotify mark, linked to `spotify:`, which opens the app if installed (does nothing if not).
- Figma's colour variables still hold Round 3 values (white cards), so the Round 6 mocks
  use the tokens.css hex values directly, as the Tonal mock does. Variables left as they are.
- Tokens are kept out of exports. Unverified: real sign-in for either service, CORS and
  Google accepting a chromiumapp.org redirect (tested only against mocked endpoints).

## 2026-12-23

### 09:14 UTC: Spotify mark in every state; Settings guard · (this commit)
- The top bar always shows Spotify: not connected, nothing playing or no answer is the
  mark alone, linked to `spotify:`. A failed poll keeps the last good answer on screen.
  Rejected: hiding the player when not connected (owner: "make sure it shows up in every
  state"); a not-connected mark that opens Settings (owner asked for the app).
- Settings shows "reload the extension" in place of the connection cards when
  `chrome.identity` is missing, after a manifest change before Chrome reloads it.
  Rejected: nothing, since the whole page failed to load.

### 09:28 UTC: Renamed Daybook to Candid *(no commit)*
- Owner wanted a short, catchy word with a meaning, like the study app Latent. Two rounds
  of clash checks (web and store searches, no trademark or domain check: unverified).
  Rejected: Kairos, Horae, Lucid, Fathom, Tandem, Vivid, Umbra, Lumen, Glimmer (focus or
  time-tracking tools already use them); Heliograph, Selvage, Gnomon (not catchy enough);
  Sunlit, Dapple, Ardent (offered, owner chose Candid). Known: a nonprofit, a photo app and
  an aligner brand share the name.
- Everything renamed, globals and localStorage keys included. Kept: past log entries,
  Figma page names, and imports of `app: 'daybook'` files (tested, with a negative control).
- Not renamed: the local folder, since an unpacked extension's ID, and so the Spotify and
  Google redirect URIs, follow the folder path.

### 09:36 UTC: Candid branding pass: icon, Figma, GitHub · (this commit)
- Reverses part of 09:28 (Figma names kept): owner asked for everything with the old name
  updated. Figma wordmarks, notes, frame and page names and the colour collection now say
  Candid. Kept: past log entries and git history (rewriting either loses the record).
- Toolbar icon is now a lowercase c, an open ring (opening on the right, a little right of
  centre so it sits optically centred). The pixel test also checks the opening shows the
  tone, so an o or a d fails. Rejected: keeping the d (it stood for Daybook).
- The repo is renamed to candid; GitHub redirects the old URL. The local folder stays
  `daybook`: the extension ID, and so the redirect URIs and the stored history, follow it.

### 10:09 UTC: Demo video *(no commit)*
- Owner's reference (a 33 s, 1080p60 promo) for pace: a beat every 1 to 2 s, word-by-word blur
  type, tilted UI, a cursor that clicks something in most beats. Kept Candid's own look: paper
  tones, Instrument Serif headlines with one italic accent word, the real UI.
- Frames are real screenshots of the extension at 2x (sample data, services mocked), composed
  by a stage that is a pure function of time and rendered frame by frame. Rejected: a screen
  recording (not repeatable, timing drifts), Remotion (an npm dependency for one video), the
  reference's dark neon style (not this product).
- Soundtrack synthesised (FM electric piano, drums, UI sounds on the stage's events), since no
  licensed track is to hand. Unverified: nobody has listened to it yet; it was checked only
  by loudness, waveform and spectrum.

### 10:42 UTC: README redone around the demo · (this commit)
- The README shows a looping animated WebP of the demo (2 MB, 960 px) linked to
  `docs/demo.mp4` (19 MB). Rejected: a GIF (18 MB at 880 px, 5.6 MB only at 640 px and
  12 fps), a `<video>` tag (GitHub plays only videos uploaded through its web editor).
- Framed as version 2 of Parrot Productivity, much quieter. The link to the old repo is
  dropped: that repo is private, so the link was a 404 for everyone else.

## Open
- ~~Name: is "Daybook" final?~~ Candid.
- ~~Which old features come across besides tracking, categories and the blocker: tasks and
  pomodoro, to-dos, the check-in overlay, YouTube focus mode, cross-device sync?~~ The 09:53 cut.
- ~~Weekly streak: 5 of 7 days, 4 of 7, or weekdays only?~~ 4 of 7.
- ~~Rules: do they block the site, or only get checked and marked kept or missed?~~ Checked; blocking per rule.
- ~~Icon: the ribbon-in-a-square mark is a placeholder drawn in code, not designed.~~ A d, by the owner.
- Sites: hide the starter-list sites never visited? Today: drop the By hour card?
- Figma: update the Daybook colour variables to the Tonal values, so new mocks can bind to them?
- Friends (sign in, add friends, see each other's daily summary): on hold by the owner.
  Agreed if resumed: Supabase, summary only (focus %, hours, goal, streak, in focus), never sites.
