# Third-party services: usage policies and how HeadUp Nav complies

Read on 2026-12-08 (official pages; FOSSGIS's own terms page was behind a bot challenge and could not be read). Re-check before each major release.

| Service | Used for | Allowed for a free public app? | What we do |
|---|---|---|---|
| FOSSGIS Valhalla `valhalla1.openstreetmap.de` | Walk and drive routes | Yes, fair use ("same fair-usage policy as the OSRM and Nominatim demo servers", rate limited). Apps published to end users should announce themselves in Valhalla's GitHub Discussions and send an identifying `X-Client-Id` header. | Every request sends `X-Client-Id: headup-nav` (CORS allows it, checked 2026-12-08). One request per trip start or reroute; reroutes have a 5–10 s cooldown. **Open: the GitHub Discussions notice must be posted by the owner (outward-facing).** |
| Transitous `api.transitous.org` | Transit plans; primary place search (`/api/v1/geocode`) | Yes if the project is **open source**, **non-commercial** and light on resources. Must identify with a User-Agent naming the app, version and a contact (browser apps: Referer plus contact info on the website). Must link to transitous.org/sources. >720 `/plan` requests per day: contact them first. Best effort, can be stopped any time. | Sends `X-Client-Id: headup-nav` and attempts `User-Agent: HeadUpNav/<ver> (+https://github.com/Ru1ma/headup-nav)` (browsers may drop UA; CORS allows any header). App is MIT licensed and free. Link to /sources on the phone page and in the listing. Searches only on submit. **Open: the GitHub repo must be public for the open-source condition and the contact link; if usage grows past ~720 plans/day, contact Transitous (Matrix).** |
| Photon (komoot) `photon.komoot.io` | Fallback place search only | Only for "very occasional searches"; extensive use is throttled. No typeahead on the public server in our reading. | Called only when Transitous returns nothing or fails, on an explicit Search tap, no search-as-you-type, at most one search per 1.5 s, results cached for the session. From this PC the API timed out on 2026-12-08 (overloaded), so it is a best-effort fallback. |
| OpenFreeMap `tiles.openfreemap.org` | Mini map vector tiles | Yes, free, commercial use allowed, no request limits for normal map views. Attribution required. No bulk/automated scraping. | Fetches only tiles around the current position (≤24 cached, ≤4 parallel), no prefetch/offline download. Attribution "© OpenStreetMap · © OpenMapTiles" drawn on the map; OpenFreeMap credited on the phone page. |
| Nominatim (OSMF) | **Not used** | Forbids client-side autocomplete; 1 request/s for the whole app; results must be cached on our side (a proxy); apps must be switchable off. | Rejected: needs a server-side cache/proxy we do not run. |

## Attribution (OSMF guideline)
Credit "OpenStreetMap" and make the ODbL clear (link to openstreetmap.org/copyright). Apps using OSM-based routing or geocoding must credit OSM. A corner credit on the map plus an About/licences section is acceptable. HeadUp Nav: map corner credit on the glasses, full credits with links on the phone page "About, data and privacy", and in the store description.

## If a service stops working
- Valhalla unavailable or rate limited → the glasses show "Route service busy/unreachable · Tap to retry"; nothing else breaks. Alternative: self-hosted Valhalla or OSRM (needs a server; not free to run).
- Transitous unavailable → transit mode shows the error; walk/drive still work; search falls back to Photon and to typed coordinates.
- OpenFreeMap unavailable → guidance continues; the mini map shows only the route line.

## Sources
- https://github.com/valhalla/valhalla (README, "Demo Server")
- https://transitous.org/api/ , https://transitous.org/doc/ , https://transitous.org/sources/
- https://openfreemap.org/ , https://openfreemap.org/quick_start/ , https://openfreemap.org/tos/
- https://github.com/komoot/photon , https://photon.komoot.io/
- https://operations.osmfoundation.org/policies/nominatim/
- https://osmfoundation.org/wiki/Licence/Attribution_Guidelines
