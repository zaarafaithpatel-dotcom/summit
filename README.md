# Soundcheck.

Impromptu speaking practice. Plain HTML, CSS and JavaScript. No build step, no packages.

## Files

| File | What it does |
|---|---|
| `index.html` | Homepage (Dec 5): drawn stage hero (`assets/landing/stage.svg`), how it works, FAQ; styles in `landing.css`, script in `landing.js`, media in `assets/landing/` |
| `app.html` | The app: age check, Path and Practice tabs, prompt roll, prep, speaking, review (was `index.html` until Dec 5) |
| `styles.css` | Dark curtain red and light red palette |
| `prompts.js` | Draft prompt bank and Level 2 follow-up questions. Edit this to add prompts. |
| `app.js` | Tabs, lesson mode, timers, recording, levels and review logic |
| `tour.js` | Tour progress: steps, rooms, missed days, the Path trail (artwork in `assets/tour.svg`) |
| `metrics.js` | Filler, pace and pause counts from a transcript (plain code, no AI) |
| `transcribe-test.html` | Week 2 test page: record, transcribe through the helper, see counts |
| `e2-device-check.html` | Microphone check (E2) |
| `firebase.json`, `firebase/`, `.github/workflows/firebase-hosting.yml` | Firebase Hosting (the website, D52) and Cloud Functions (the AI helper, D50); see `firebase/README.md` |
| `worker/` | Old Cloudflare helper, replaced by Firebase; deleted once Firebase works. Cloudflare helper that keeps API keys secret (runs on Cloudflare, not GitHub Pages) |

## Try it on your computer

The microphone only works on `https://` or `localhost`, so opening `app.html` by double-clicking may not work. Instead:

1. Open Terminal in this folder.
2. Run `python3 -m http.server 8000`
3. Go to http://localhost:8000 in Chrome or Safari.

## Put it on GitHub Pages

1. Create a new repository on GitHub (for example `summit`).
2. Upload these 4 files plus this README to the main branch (Add file > Upload files).
3. Go to Settings > Pages.
4. Under "Build and deployment", set Source to "Deploy from a branch", Branch to `main`, folder `/ (root)`. Save.
5. After a minute or two, the site is live at `https://YOUR-USERNAME.github.io/summit/`.

Note: GitHub Pages sites are public. Anyone with the link can open it.

## What works now

- Path tab: a tour of 20 steps through four rooms, from an empty room to the podium in an arena; today's speech; streak
- Practice tab: Soundcheck (roll a prompt, any level and category) and Open mic (your own speech, up to 2 minutes, no effect on the streak)
- Lesson mode: speeches run full screen with a quit button and progress bar

- 13+ age check
- Levels 1, 2 and 3 with the agreed prep rules (notes stay on screen while speaking on Levels 1 and 2)
- 2 second prompt roll (skipped if the device has reduced motion on), 1 reroll
- Prep timer with notes
- Recording with warnings at 75s and 90s, auto-stop at 2:00, 1 restart
- Level 2 follow-up question
- Listen back and a short self-check

Recordings stay in the browser tab and are gone when you leave. Nothing is uploaded or saved.

## Not included yet

AI feedback, scores, accounts, Leaderboard and Profile tabs. Transcription runs only on the test page until the helper is set up (see `worker/README.md`).
