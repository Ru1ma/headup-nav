# HANDOFF — HeadUp Nav (2026-12-08, v0.1.0)

Public Even Hub plugin extracted from G2 Dash navigation, for the Even Hub "Daily Utility" challenge, Transit track.
Deadline: approved **and** publicly published before 2026-12-20 17:00 Europe/Amsterdam (2026-12-21 00:00 GMT+8). Aim: submit by 12-14.
Owner checklist (Chinese): [docs/提交清单.md](docs/提交清单.md).

## Done
- New repo `D:\GIT_PROJECT\headup-nav` (local git, branch `main`, not pushed). G2 Dash (`D:\GIT_PROJECT\g2-plugin`) untouched.
- Navigation core copied from G2 Dash 0.3.88 unchanged in behaviour: `navigation-session.ts`, `navigation-map.ts`, `navigation-hud.ts`, `walking-course.ts`, `phone-compass.ts`, `phone-orientation.ts`; `navigation.ts` minus encrypted envelopes/pairing.
- Removed: Claw pairing, ntfy push, private gist, PC server, news/todos/stocks/weather/battery boards, idle/IMU sleep. `scripts/audit-dist.mjs` greps the build for these, for secrets, personal names/emails/paths and dev code; `npm run pack` fails if any appear.
- New `src/main.ts` (glasses): home list (mode switch, Resume, Home, Work, favourites, recents, demo), guidance UI in English (all G2 Chinese transit strings translated), system menu (End route / Next leg / Brightness / Close).
- Phone page (`src/phone.ts`, `index.html`, English): place search on submit (Transitous geocode → Photon fallback, coordinates accepted, re-ranked by matched words, 1.5 s gap, session cache), results Go / + Stop / Save as Home/Work/Favourite, multi-stop (≤6), saved + recent places in bridge storage, phone compass toggle, demo buttons, About/data/privacy with all attributions.
- Reliability: waiting-for-GPS screen with reason (no permission / weak accuracy / waiting), route errors with retry (offline, unreachable, busy, timed out, no route), "Offline" footer during guidance, reroute feedback. Location updates stop on route end, arrival, route error, Close, exit events and `pagehide`; unfinished trip resumable for 2 h from the glasses home.
- Demo mode: recorded real routes (Den Haag Centraal → Kurhaus) replayed with synthetic GPS through the real session logic; transit times shifted so the tram leaves when the walker arrives.
- Service identification: `X-Client-Id: headup-nav` to Valhalla and Transitous, plus a `User-Agent` attempt with contact URL. Policies and compliance: [docs/SERVICES.md](docs/SERVICES.md).
- `app.json`: name HeadUp Nav, 0.1.0, permissions location + network (4 hosts). Icon `assets/icon.png` (passes the 24×24 / #F4F4F4 / 2×2 rules locally).
- Store text [LISTING.md](LISTING.md) (+ `store/description.txt`, 1,987/2,000 chars), screenshots `store/screenshots/` from the official simulator.
- Verified: `npm test` 18/18, `npm run build`, dist audit, `headupnav.ehpk` packed (≈72 KB, not committed). Simulator walkthrough of all three modes + no-GPS state. Live check (2026-12-08) of search and all three planners from Node: OK.

## Open issues
1. **Package id / namespace unknown.** `app.json` uses placeholder `com.personal.headupnav`. CLI login has expired (`self-check` → "Refresh token is invalid"). Owner logs in, runs `npx evenhub self-check`, then fix `package_id` and re-pack.
2. **Repo must be public** for Transitous's open-source condition and because the in-app contact link is `https://github.com/Ru1ma/headup-nav`. Owner decision; local `gh` is not logged in.
3. **Valhalla notice**: FOSSGIS/Valhalla asks public apps to announce themselves in Valhalla GitHub Discussions — owner should post (outward-facing).
4. **Photon** public API timed out from this PC on 2026-12-08; it is only a fallback. MOTIS geocode is strong for addresses and stops, weaker for POIs (e.g. "Kurhaus Scheveningen" finds nearby POIs but not the hotel). Typed coordinates always work.
5. Not yet tested on real glasses / real phone: GPS streaming, phone compass permission prompts, WebView `User-Agent` behaviour, packaged WebView origin. Simulator has no location (shows the no-GPS state).
6. Real usage evidence (30% of judging) needs installs from other users after publishing.

## Next steps
1. Owner: steps 0–1 of the checklist (public repo, `evenhub login`, `self-check`). Then fix `package_id`, `npm run pack`, push.
2. Real-device test via `evenhub qr` (walk a few hundred metres, a short tram ride, compass toggle).
3. Owner: `evenhub create …` (or Portal), Store listing, Publish to hub → Add to submission → Daily Utility / Transit → accept terms → Submit for review (target 12-14).
4. After approval: Publish to Even Hub before 12-20 17:00 Amsterdam.

## How to resume work
```powershell
cd D:\GIT_PROJECT\headup-nav
npm ci; npm test; npm run build
npx vite --port 5174          # separate terminal
.\start-sim.ps1               # automation port 9899
node scripts/capture.mjs      # screenshots into shots/
npm run pack
```
