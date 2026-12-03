# Hydro Garden

Planner for an 11-slot kitchen hydroponic tray (Northpoint LED system, no pump). It runs entirely in the browser, on desktop and phone.

- **Tray:** choose which plant sits in which of the 11 slots, with a layout check and a suggested arrangement.
- **Planting drawings:** a to-scale cross-section per plant with the thickness of every layer, computed from the measured basket and tank.
- **Plan:** dated, colour-coded tasks that shift when you record what you see (sprouted, true leaves, roots out, first flower).
- **Water and fertilizer:** fill levels relative to the MIN and MAX marks, and millilitres of fertilizer for the jug you pour.
- **Calendar:** sync reminders to a dedicated Google calendar, or download an .ics file.
- **Plants:** 40+ plants that suit small net baskets, plus your own.

## Run it

It is a static site with no build step. Serve the folder and open it:

```
python3 -m http.server 8000
```

Tests for the calculations: `node tests/run.mjs`

## Google Calendar setup (once)

The steps are in the app under Settings, Google Calendar. In short: create a Google Cloud project, enable the Google Calendar API, configure the consent screen with yourself as test user, create a "Web application" OAuth client with this site's address as an authorized JavaScript origin, and paste the client ID into Settings. The app asks only for the `calendar.app.created` permission, so it can see and change only the calendar it creates.

## Growth model

`js/learn.js` learns each stage per plant: sowing to sprouts, sprouts to true leaves, true leaves to first harvest (fruit plants: to flowering) and harvest life. Every recorded date becomes a result in `state.learn`, kept per plant across resowing (`syncLearn`); the plants in the tray are always re-read from their slots (`deriveRuns`). `learnModel` keeps a normal belief about log(days) per plant and stage: it starts at the packet time (first harvest also uses the starting value and the [Growstuff](https://www.growstuff.org) median), is shifted by what related plants did, and is narrowed by each own result. A "not yet" only counts when it is later than the current estimate. The 80% range is shown where it helps. Manual mode uses packet times with a fixed factor.

## Fully automatic calendar updates

`.github/workflows/calendar.yml` runs `tools/calendar-sync.mjs` whenever the app saves `garden.json` to the `garden-data` branch, and once every morning. It builds the same task list as the app and corrects the Google calendar through a service account (repository secret `GOOGLE_SERVICE_ACCOUNT`, the calendar shared with that account). The result is written to `calendar-status.json` on the data branch, which the app reads. Setup steps are in the app under Settings.

## Data

Everything is stored in the browser's localStorage. With a fine-grained GitHub token (Contents: read and write on this repo only) entered in Settings, every change is also saved to `garden.json` on the `garden-data` branch and loaded by every other device that has the token. The token stays in the browser. That branch is separate from `main`, so saving does not redeploy the site. Without a token, Settings has a transfer link and a backup file.

## Where the numbers come from

`js/geometry.js` holds the tray model. Defaults: baskets 43 mm wide at the top, 32 mm at the bottom, 68 mm high; 13 mm under the baskets; water 34 mm deep at MAX; MIN and MAX 16.5 mm apart. Change them in Settings and every drawing and level follows.

## Updates and browser caching

`node tools/stamp.mjs` writes a content version into `index.html` for every script and the stylesheet (an import map), so a browser never mixes new and cached old files after an update. Run it before each commit; `node tests/run.mjs` fails if it was forgotten. If the page does not start within 6 seconds, it offers a fresh load.
