# HeadUp Nav · Even Hub store listing (draft)

Copy these fields into Dev Portal > Store listing. Lengths are checked against the Even Hub limits.

## Name (max 20)
HeadUp Nav

## Tagline (max 50)
Heading-up walk, transit and drive directions

(45 characters)

## Description (max 2000)

HeadUp Nav puts turn-by-turn directions on your G2 so you can keep your phone in your pocket.

Three modes:
- Walk: big turn arrow, distance and a heading-up mini map that turns with you.
- Transit + walk: walk to the stop, see the departure time, line and platform, then the next stop, stops left and where to get off. The whole trip is listed step by step.
- Drive: turn arrow, lane hints, speed and a map that zooms out for fast roads.

How to use: open HeadUp Nav on the glasses, swipe to Home, Work, a favourite or a recent place and tap. Or open HeadUp Nav in the Even app, search an address, place or stop, and tap Go. Add up to 6 stops for a multi-stop trip. Off route? It reroutes after two reliable GPS fixes. No signal? It says so, keeps your route and resumes when GPS is back. Optional phone compass assist turns the arrow while you stand still or wait for transit. Try the built-in demo route if you are indoors.

Coverage: walking and driving work worldwide wherever OpenStreetMap has roads. Public transport works in the regions Transitous covers: most of Europe and many other countries (list: transitous.org/sources).

Data and freshness: routes are planned live when you start a trip. Transitous refreshes timetables daily and real-time data about every minute where operators publish it; departures with real-time data are marked "live", stop counts estimated from the timetable are marked "~".

Data sources: Valhalla routing on the FOSSGIS server; Transitous (public transport and place search); Photon by komoot (fallback place search); OpenFreeMap and OpenMapTiles (map). Map and route data © OpenStreetMap contributors, ODbL.

Privacy: no account, no server of our own, no analytics, no ads. Location is read only while a route runs. Your start point and stops are sent to the routing service for that mode; a search sends your words and a location rounded to about 100 m. Saved places stay on your phone.

Free and open source (MIT): github.com/Ru1ma/headup-nav

(1,987 characters; recount after any edit — the limit is 2,000.)

## Category / track
Daily Utility challenge, **Transit** track.

## Track explanation (for the submission form)
HeadUp Nav is a public-transport-aware navigator: for a Transit + walk trip it guides you on foot to the right stop, shows the departure time, line, platform and direction, follows you on board (next stop, stops left, where to get off, arrival time) and then walks you to the destination, all on the glasses. Walking and driving modes cover the rest of a day's trips.
- Locations covered: public transport in every region Transitous covers (most of Europe, plus many other countries; per-feed list at transitous.org/sources). Walking and driving worldwide (OpenStreetMap).
- Data sources: Transitous / MOTIS (GTFS and GTFS-RT feeds from transport operators, OpenStreetMap), Valhalla on the FOSSGIS server (OpenStreetMap), OpenFreeMap tiles (OpenMapTiles schema, OpenStreetMap).
- Freshness: every route is requested live at trip start and on reroute. Transitous checks timetables daily and polls real-time data about every minute; real-time departures are marked "live" on the glasses.
- Accounts / APIs / backend the user needs: none. No sign-up, no API key, no paid service, no backend of ours. Needs the phone's location permission for the Even app and a data connection.

## Screenshots (simulator, demo route Den Haag Centraal → Kurhaus, synthetic GPS, no personal data)
Files in `store/screenshots/`:
1. `1-home-saved-places.png` – glasses home: mode switch, Home, Work, favourites (demo places).
2. `2-walk.png` – walking guidance with heading-up mini map.
3. `3-transit-to-stop.png` – walking to the tram stop: departure, line, platform, route overview.
4. `4-transit-on-board.png` – on the tram: stops left, next stop, where to get off.
5. `5-drive.png` – driving: roundabout guidance, speed, zoomed-out map.
6. `6-phone-page.png` – phone page: search, saved places.
Extras: `extra-transit-route-info.png`, `extra-no-gps-state.png`.

"Home" and "Work" in the screenshots point to public places (Plein, Beatrixkwartier), not to anyone's address.

## Icon
`assets/icon.png` (24×24, #F4F4F4 on transparent, 2×2 blocks; regenerate with `node scripts/make-icon.mjs`).

## Permissions shown to users (from app.json)
- Location: "Reads your phone location only while a route is running, to guide you and draw the mini map."
- Network: valhalla1.openstreetmap.de, api.transitous.org, photon.komoot.io, tiles.openfreemap.org.

## Attribution (required, already in the app)
- Glasses mini map: "© OpenStreetMap · © OpenMapTiles" in the map corner.
- Phone page "About, data and privacy": OpenStreetMap (link to openstreetmap.org/copyright, ODbL), OpenMapTiles, OpenFreeMap, Valhalla/FOSSGIS, Transitous with a link to transitous.org/sources, Photon.
