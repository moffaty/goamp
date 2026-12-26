# Product walkthrough: from nothing to launch

For an agent asked to check whether GOAMP is ready for people. Tests prove that
code works; this finds what they do not look for: dead ends, wrong words,
switches that do nothing. Work through it in order and report as described at
the end.

## 1. Can someone start from the README?

```bash
D=$(mktemp -d) && git clone . "$D" && cd "$D"
pnpm install --frozen-lockfile && pnpm lint && pnpm test
```

Follow the README word for word. A missing step is a finding.

## 2. Walk it

```bash
pnpm walk              # both languages
pnpm walk --lang ru    # one
```

It plays a new user in a clean browser with the backend replaced by recorded
answers: first start, every window, first music, a second start with a saved
queue, real yt-dlp errors, closing. It never fails; it writes to
`e2e/artifacts/walk/`:

| File | Use |
|---|---|
| `ru-sheet-N.png`, `en-sheet-N.png` | six steps per picture: look at all of them |
| `ru/NN-step.png` | one step at full size |
| `report.md` | overlaps, windows off screen, cut text, page errors, text equal in both languages |
| `texts.json` | every text seen, by step: read it like a user |

Raw yt-dlp errors in `texts.json` are tooltips, kept there for bug reports.
"Not in the browser build" in the report means the command has no recorded
answer. That is a limit of the walk, not a bug.

## 3. Questions for each step

1. **What do I do next?** An empty window must say it.
2. **Is it true?** No "Now playing" when nothing plays, no message naming the
   wrong cause.
3. **Can I get back?** Everything that closes or hides can be opened again.
4. **Does it do anything?** For every switch and slider, find the code that
   reads the value (`grep` the key in `src` and `src-tauri/src`). A control
   without a reader is a finding.
5. **What leaves this computer?** Check it against Privacy in the README.
6. **Is it said once and the same way?** One word per thing, «вы» in Russian.

## 4. What only the built app shows

The browser has no backend, tray or OS windows. Never report these as checked
from the walk. In a build, or ask a person to:

- [ ] ✕ hides to the tray, music goes on; the tray icon is visible; clicking it
      and starting GOAMP again both bring the same player back
- [ ] Quit from the tray and from the menu; the next start has the whole queue,
      on the same track, silent
- [ ] a YouTube search result starts within a few seconds
- [ ] a real playlist import (YouTube, Spotify, Yandex Music and VK: VK opens a window) plays
- [ ] a library folder with real files; M3U import and export
- [ ] a long YouTube video with chapters splits into songs: each has its own
      length, the next one starts by itself, seeking stays inside the song
- [ ] a music video with talking in it (kJQP7kiw5Fk) skips to the music and
      says so
- [ ] the ✕ of every window works by its very edge, the player maximized
- [ ] the player opens where it was left
- [ ] title and cover in the system media panel; media keys
- [ ] no internet: search and radio say so
- [ ] a radio station sounds within a few seconds, still sounds after two minutes,
      and goes on live after a pause; the next station does not mix with it
- [ ] with sharing off, a second `goamp-node` gets no file and no catalog, and
      nothing outside this computer reaches the node's port
- [ ] first start: the falling code, genres, artists with photos, new releases;
      Skip works on every step, the player is back in its place afterwards
- [ ] Settings > Interface > Choose genres and artists shows the earlier choice
- [ ] Next pressed right after a long video starts plays the second song
- [ ] the visualizer on the full screen covers the taskbar
- [ ] a radio station is still in the queue after a restart
- [ ] songs of a long video are still separate after a restart
- [ ] an update from the previous version installs

Use a clean profile, not the user's: their queue and history are real data.

## 5. Ready to launch?

- [ ] CI is green on the commit the build is made from
- [ ] the version is the same in `package.json`, `src-tauri/Cargo.toml` and
      `src-tauri/tauri.conf.json`
- [ ] the draft has installers for Windows, macOS and Linux, and `latest.json`
      with a signature for each
- [ ] every item of section 4 is checked, or named as unchecked in the report

## 6. Report

Verify each finding in the code before reporting it. Order by harm to the user:

1. **Blocker:** lost data, a dead end, something sent without asking.
2. **Should fix:** wrong or missing words, a control that does nothing.
3. **Later:** polish.

For each: what the user sees, where (`file:line`), the fix. Then list what was
not checked. If a new kind of problem slipped through, add a question to
section 3 or a step to `e2e/walk/walk.mjs`.
