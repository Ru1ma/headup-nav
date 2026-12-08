# HeadUp Nav

Heading-up walk, transit and drive directions for Even Realities G2 glasses (an Even Hub plugin).
Extracted from the navigation of the private G2 Dash plugin and made standalone for public release.

- **Walk** – turn arrow, distance, heading-up mini map, rerouting, optional phone compass assist.
- **Transit + walk** – walk to the stop, departure / line / platform, on-board stops left and next stop, route overview.
- **Drive** – turn arrow, lane hints, speed, speed-dependent map zoom.
- Glasses home lists Home, Work, favourites and recent places; phone page has place search, saved places, multi-stop trips (up to 6) and a demo route.

No account, no backend, no API keys. See [docs/SERVICES.md](docs/SERVICES.md) for the services used and their usage policies,
[LISTING.md](LISTING.md) for the store text and [HANDOFF.md](HANDOFF.md) for status.

## Develop
```powershell
npm ci
npm test               # node tests: route/geocode/place parsing, app.json consistency
npm run build          # tsc --noEmit + vite build
npm run dev            # dev server on http://127.0.0.1:5174
.\start-sim.ps1        # official simulator, automation port 9899
node scripts/capture.mjs            # demo screenshots of all modes into shots/
node scripts/live-check.ts          # optional: query the live services once
npm run pack           # build + dist audit + headupnav.ehpk
```
`scripts/make-demo.mjs` rebuilds `src/demo-routes.json` from `test/fixtures/` (recorded real routes, The Hague).
`scripts/make-icon.mjs` rebuilds the 24×24 store icon. `scripts/audit-dist.mjs` blocks packing if the build contains
personal infrastructure, secrets, personal data or dev-only code.

## Glasses controls
- Home: swipe to select, tap to go (row 1 switches the mode), double-tap closes.
- Guidance: swipe between **View route** and **Reroute**, tap to open; double-tap ends the route. System menu: End route, Next leg (transit), Brightness, Close.
- Waiting for GPS / errors: tap retries.

## Firmware limits respected
576×288 mono green; ≤4 image + ≤8 text containers per page; images 20–288 × 20–144; text ≤999 bytes on create, ≤1999 on upgrade; exactly one `isEventCapture` per page. `validatePage()` in `src/main.ts` enforces these before every page write.

## Data and attribution
Map and route data © OpenStreetMap contributors (ODbL). Walk/drive routing: Valhalla on the FOSSGIS server. Public transport and search: Transitous (https://transitous.org/sources/). Fallback search: Photon by komoot. Map tiles: OpenFreeMap, © OpenMapTiles.

## License
MIT
