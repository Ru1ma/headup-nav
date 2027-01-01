# HANDOFF — HeadUp Nav (2026-12-08, v0.1.0)

Public Even Hub plugin extracted from G2 Dash navigation, for the Even Hub "Daily Utility" challenge, Transit track.
Deadline: approved **and** publicly published before 2026-12-20 17:00 Europe/Amsterdam (2026-12-21 00:00 GMT+8). Aim: submit by 12-14.
Owner checklist (Chinese): [docs/提交清单.md](docs/提交清单.md).

## Done
- Repo `D:\GIT_PROJECT\headup-nav`, pushed to the **public** GitHub repo https://github.com/Ru1ma/headup-nav (branch `main`, commits authored with the GitHub noreply address). G2 Dash (`D:\GIT_PROJECT\g2-plugin`) untouched.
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

## Even Hub
- 2026-12-08: app created with the owner's OK (`evenhub create`), package `com.personal.headupnav`, build 0.1.0 (draft be902e08-5027-4c54-ac82-9f8b3b1e182d), listing name/tagline/description/icon applied. Private; not promoted.
- 2026-12-09 (owner asked Claude to finish it; owner/OpenClaw logged in to Chrome): Dev Portal store listing completed — 5 screenshots + cover (walk screen, "City" background), category Travel, tags navigation/transit/walking/maps/directions, privacy & terms generated (developer pseudonym "Ru1ma", contact email/phone/city as given by the owner; data collection: location; third-party services listed), developer profile name Ru1ma + website = repo. **Build 0.1.0 submitted for review 2026-12-09 17:49** with challenge entry **Daily Utility → Transit** ("Entry received", entry version v0.1.0). Status: In review.
- 2026-12-10: review of 0.1.0 = **Changes requested**: (1) double-tap exit must call `shutDownPageContainer(1)` (system confirmation dialog; `0` is only for cleanup after the user confirmed), (2) every URL in the bundle must be in `network.whitelist` (flagged transitous.org, openmaptiles.org). Fixed in **0.1.1** (closeApp → mode 1, cleanup left to SYSTEM_EXIT/pagehide; whitelist adds the attribution/project link hosts; new test checks every URL host in src/index.html is whitelisted). Uploaded + resubmitted 2026-12-10 12:47 with Add to submission → Transit ("Entry received", entry version v0.1.1). Status: In review.
- 2026-12-11 (owner asked): 0.1.1 promoted to **beta** channel and owner's own account invited as beta tester, so it can be installed on the glasses from Even App. Review status unaffected (still In Review).
- 2026-12-25: **0.1.2 built, NOT uploaded** (owner approved syncing the fix in the G2 Dash session; upload/review/publish waits for the owner). Walk mode only: Valhalla `costing_options.pedestrian = { walkway_factor: 0.6, sidewalk_factor: 0.7 }` (`WALK_PREFERENCES` in `src/navigation.ts`, same as G2 Dash 4632acf). Reason: Valhalla ignores OSM `foot=use_sidepath` and sent walkers onto the Prins Bernhardviaduct roadway in Den Haag. Drive and transit requests unchanged. Tests 20/20 (new: walk has the options, drive has none). Live check 52.0812,4.3262 → 52.07462,4.31478: old 1.244 km / 15 maneuvers via Prins Bernhardviaduct; new 1.327 km / 20 maneuvers, no Prins Bernhardviaduct. `headupnav.ehpk` 71,835 bytes, dist audit OK.
- Contest effect of a 0.1.2 public update (challenge rules §5, read 2026-12-25): "After the deadline, entries cannot be added or replaced. Ordinary app development, review and publication may continue; those later versions do not replace the version entered in this campaign." Manage participation also says "Entries and version changes are closed." So the entry stays **v0.1.1**; usage evidence only counts Dec 7–20 (GMT+8), so later activity does not count. Not stated anywhere: whether judges test the live store version or v0.1.1 on the glasses (uncertain).
- 2026-12-25 (later, owner asked in the G2 Dash session to port these too): **0.1.2 also includes** the G2 Dash 30698db map refresh and transit alight alert, ported into `src/navigation-assist.ts` (pure, tested) + `src/main.ts`. Still **NOT uploaded**.
- 2027-01-01: **known issue, not fixed.** `WALK_PREFERENCES` lacks `destination_only_penalty: 0`, so Valhalla avoids pedestrian streets where only motor traffic is limited to deliveries and adds detours. Waiting for the owner's decision. 0.1.2 is still not uploaded.
  - Walking map lead: only when walking, on route, GPS speed 0.5–3.5 m/s; lead = speed × (fix age + smoothed map send time), ≤3 s, ≤12 m, never past the leg end. Map centre, turn distance and next turn use it; arrival, off-route and reroute keep real GPS. After a leg's first frame the turn tile is sent before the map. Internal `diag['Navigation map']` records send ms / bytes / frame gap / lead (HeadUp Nav has no on-screen diagnostics page).
  - Alight alert: once one stop is left (second-to-last stop passed), or 90 s before arrival without stop data: ">> Get off at next stop <<", stop name, line · Arrive time (English UI). Once per ride (logged). HeadUp Nav has no display sleep, so no wake step; it just redraws.
  - Tests 25/25 (lead caps, zero at speed 0 / off route / riding; alert not at 2 stops left, yes at 1; time fallback at 90 s). Simulator: `node scripts/capture.mjs alight` → `shots/transit-alight.png` checked. Package 72,502 bytes, dist audit OK.
  - **Both features were only tested in the simulator (here and in G2 Dash); no real-glasses result yet.** Demo walk runs at 4.2 m/s, so the lead never shows in the demo.
- Next builds: bump `app.json` + `src/app-info.ts`, `npm run pack`, `npx evenhub upload headupnav.ehpk -m "<changelog>"` (owner OK each time).

## Open issues
1. ~~Package id / namespace~~ Resolved 2026-12-08: owner logged in; `self-check` shows numeric `namespace_id` 13724 (role Developer), not a package prefix. The account already owns `com.personal.g2dash`, and `evenhub pack --check` reports `com.personal.headupnav` as free, so it stays as the final package id.
2. ~~Repo must be public~~ Done 2026-12-08: public repo created and pushed (local `gh` logged in as Ru1ma).
3. ~~Valhalla notice~~ Posted 2026-12-08 with the owner's OK: https://github.com/valhalla/valhalla/discussions/6583 — watch it for replies (they may ask to throttle or change the header).
4. **Photon** public API timed out from this PC on 2026-12-08; it is only a fallback. MOTIS geocode is strong for addresses and stops, weaker for POIs (e.g. "Kurhaus Scheveningen" finds nearby POIs but not the hotel). Typed coordinates always work.
5. Not yet tested on real glasses / real phone: GPS streaming, phone compass permission prompts, WebView `User-Agent` behaviour, packaged WebView origin. Simulator has no location (shows the no-GPS state).
6. Real usage evidence (30% of judging) needs installs from other users after publishing.

## Next steps
2. Real-device test via `evenhub qr` (walk a few hundred metres, a short tram ride, compass toggle).
3. ~~Submit for review + challenge entry~~ Done 2026-12-09 (In review, Transit).
4. ~~Publish~~ Done: as of 2026-12-17 the Portal shows v0.1.1 **Public — "Your project is Live"**. The Daily Utility / Transit entry says "Entry received, v0.1.1, awaiting campaign eligibility review" (nothing to do, just wait).
5. After publishing: share the store link to get real installs (30% of judging).

## How to resume work
```powershell
cd D:\GIT_PROJECT\headup-nav
npm ci; npm test; npm run build
npx vite --port 5174          # separate terminal
.\start-sim.ps1               # automation port 9899
node scripts/capture.mjs      # screenshots into shots/
npm run pack
```
