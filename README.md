# Gym Blocks

A personal gym tracker for iPhone. Each exercise is a block. Stack blocks into the day's workout, log sets, rest, and see progress. It runs offline and stores everything on the phone: no server, no account.

## How it works

- **Today**: pull blocks up from the tray (or tap them). Reorder with the grip, or press and hold a block. Swipe one left to delete it, or drop it on the tray. Pause over another block to snap beside it as a **superset** of up to five; drag a block out to remove it, or use the bar underneath to move the whole thing. **Save** turns the stack into a workout block you can drop in whole.
- **Say it**: say or type a list ("bench press, tricep press and shoulder raise") or a saved workout ("today is push"). It replaces today's stack unless you start with "add". You check a preview first and can take things off it, it offers to create exercises you don't have, and there's an Undo.
- **Start workout**: tick off sets while a timer at the top shows how long you've been going. Each tick starts that block's rest timer, with −15, +15 and Skip. Changing a set's weight or reps carries to the sets after it. Supersets alternate between exercises and rest only once the round is done, for the longest of their rests. Lifting heavier than in any past workout sets off a celebration. When you finish, a muscle map shows the exercises and sets each muscle got in that workout.
- **Notes**: type or say a note during a workout, when you finish, or later from the history. The last workout's note sits at the top of Today until you finish the next one, and a named workout's note also comes back the next time you stack that workout; **Keep for next time** copies it forward. Every note stays with its workout in the history.
- **Old exercises**: Today now and then suggests one you did in at least 4 of 6 weeks and then left out for 3 weeks or more while still training. One suggestion a week at most, and the same exercise not again for two months. Settings turns it off.
- **Blocks**: make and edit exercises (sets, reps, weight, rest, color) and saved workouts. Sort them by most used (workouts in the last 30 days), newest or A–Z. Weight 0 means bodyweight.
- **Progress**: workouts in the last 7 days, heaviest set over time per exercise, weekly streak, a grid of the days you trained in the last 16 weeks, full history. Open a past workout to see its note or use **Save as a workout** to reuse it (also offered when you finish). The muscle map counts sets per muscle over the last 7 days, 2 weeks, 4 weeks, 6 months, year or all time (the color scale grows with the period): the main muscle gets every set in full, the others get the share set with their slider, or the default from Settings if it was never moved. Retagging a block also updates past workouts.
- **Settings** (gear): lb or kg label, sound, old exercise suggestions, default share for secondary muscles, backup export and import.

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
- `src/muscles.ts`: muscle groups and the guesses made from exercise names.
- `src/voice.ts`: turns spoken or typed text into blocks. Runs on the device and is tested in `tests/`.
- `src/storage.ts`: localStorage and backup export. To add sync later, this is the file to change.
- `src/ui/drag.ts`: touch and mouse dragging.
- `src/ui/swipe.ts`: swipe left to delete.
- `src/ui/body.ts`: the muscle map drawing.
- `src/ui/app.ts`: screens, tray, rest timer.

## Limits

- Safari's speech recognition may not work from a Home Screen icon. The Say it panel then uses the keyboard's dictation key instead. Where speech recognition does work, the browser may send audio to Apple or Google to turn it into text.
- Deleting the Home Screen icon deletes the data. Export a backup now and then.
- iPhones pause web apps when locked or in the background, so the end-of-rest beep only plays while the app is open. The app keeps the screen on during a workout, and the countdown is still correct when you come back.
