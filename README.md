# SUMMIT.

Impromptu speaking practice. Plain HTML, CSS and JavaScript. No build step, no packages.

## Files

| File | What it does |
|---|---|
| `index.html` | All screens: age check, home, prompt roll, prep, speaking, review |
| `styles.css` | Green palette, light and dark mode (follows the device) |
| `prompts.js` | Draft prompt bank and Level 2 follow-up questions. Edit this to add prompts. |
| `app.js` | Timers, recording, levels and review logic |

## Try it on your computer

The microphone only works on `https://` or `localhost`, so opening `index.html` by double-clicking may not work. Instead:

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

- 13+ age check
- Levels 1, 2 and 3 with the agreed prep rules
- 2 second prompt roll (skipped if the device has reduced motion on), 1 reroll
- Prep timer with notes
- Recording with warnings at 75s and 90s, auto-stop at 2:00, 1 restart
- Level 2 follow-up question
- Listen back and a short self-check

Recordings stay in the browser tab and are gone when you leave. Nothing is uploaded or saved.

## Not included yet

Transcription, filler-word counts, AI feedback, scores, accounts and the mountain map. These need a server to keep API keys secret, which GitHub Pages can't do on its own.
