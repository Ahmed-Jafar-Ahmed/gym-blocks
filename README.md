# Gym Blocks

A personal gym tracker for iPhone. Each exercise is a block. Stack blocks into the day's workout, log sets, rest, and see progress. It runs offline and stores everything on the phone: no server, no account.

## How it works

- **Today**: pull blocks up from the tray (or tap them). Reorder with the grip, or press and hold a block. Drop one on the tray to remove it. **Save** turns the stack into a workout block you can drop in whole.
- **Start workout**: tick off sets. Each tick starts that block's rest timer, with −15, +15 and Skip. Changing a set's weight or reps carries to the sets after it.
- **Blocks**: make and edit exercises (sets, reps, weight, rest, color) and saved workouts. Weight 0 means bodyweight.
- **Progress**: heaviest set over time per exercise, weekly streak, full history.
- **Settings** (gear): lb or kg label, sound, backup export and import.

## Run it

```bash
npm install
npm run dev
npm test
npm run build      # dist/, with the offline service worker
npm run preview    # serves dist/ at localhost:4173
```

## Deploy

Pushing to `main` runs `.github/workflows/deploy.yml`, which tests, builds and publishes to GitHub Pages. In the repo's Settings → Pages, set the source to **GitHub Actions** once. Then open the site in Safari and use Share → Add to Home Screen.

## Code

- `src/model.ts`: all data and rules, no DOM. Tested in `tests/`. `parse()` validates saves and backups; add new fields there.
- `src/storage.ts`: localStorage and backup export. To add sync later, this is the file to change.
- `src/ui/drag.ts`: touch and mouse dragging.
- `src/ui/app.ts`: screens, tray, rest timer.

## Limits

- Deleting the Home Screen icon deletes the data. Export a backup now and then.
- iPhones pause web apps when locked or in the background, so the end-of-rest beep only plays while the app is open. The app keeps the screen on during a workout, and the countdown is still correct when you come back.
