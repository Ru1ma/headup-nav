import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { valhallaLeg, transitLegs, decodeNavPolyline, parseNavigationRequest, navMetres, valhallaUrl, transitousPlanUrl, distanceBetween } from '../src/navigation.ts'
import { parseTransitousGeocode, parsePhoton, parseCoordinates, transitousGeocodeUrl, photonUrl } from '../src/geocode.ts'

const fixture = (name: string) => JSON.parse(readFileSync(new URL('./fixtures/' + name, import.meta.url), 'utf8'))
const centraal = { latitude: 52.0809, longitude: 4.3240 }
const kurhaus = { latitude: 52.1125, longitude: 4.2843 }

test('Valhalla walking route parses into one street leg with turns', () => {
  const leg = valhallaLeg(fixture('valhalla-walk.json'))!
  assert.ok(leg)
  assert.equal(leg.kind, 'street')
  assert.ok(leg.shape.length > 50)
  assert.ok(distanceBetween(leg.shape[0], centraal) < 60, 'starts near Den Haag Centraal')
  assert.ok(distanceBetween(leg.shape.at(-1)!, kurhaus) < 120, 'ends near the Kurhaus')
  assert.ok(leg.turns.length >= 10)
  assert.ok(leg.turns.every((t, i) => i === 0 || t.metres >= leg.turns[i - 1].metres), 'turns are in route order')
  assert.equal(leg.turns.at(-1)!.direction, 'arrival')
  assert.ok(leg.seconds > 1800 && leg.seconds < 5400)
})

test('Valhalla driving route parses and keeps lane hints only when present', () => {
  const leg = valhallaLeg(fixture('valhalla-drive.json'))!
  assert.ok(leg && leg.turns.length > 3)
  for (const turn of leg.turns) assert.equal(typeof turn.lanes, 'string')
})

test('Valhalla answers without a usable shape are rejected', () => {
  assert.equal(valhallaLeg({}), null)
  assert.equal(valhallaLeg({ trip: { legs: [{ shape: '', maneuvers: [] }] } }), null)
})

test('Transitous itinerary parses into walk, ride and walk legs', () => {
  const legs = transitLegs(fixture('transitous-plan.json'))
  assert.ok(legs.length >= 2)
  const ride = legs.find(l => l.kind === 'ride')!.ride!
  assert.match(ride.line, /Tram/)
  assert.ok(ride.arrive > ride.depart)
  assert.ok(ride.from && ride.to)
  assert.ok(ride.stops && ride.stops.length >= 2, 'intermediate stops are kept')
  for (const leg of legs.filter(l => l.kind === 'street')) assert.ok(leg.shape.length >= 2 && leg.turns.length >= 1)
})

test('Transitous itineraries that are cancelled or walk-only are skipped', () => {
  const data = fixture('transitous-plan.json')
  const cancelled = { itineraries: data.itineraries.map((i: any) => ({ ...i, legs: i.legs.map((l: any) => ({ ...l, cancelled: true })) })) }
  assert.deepEqual(transitLegs(cancelled), [])
  assert.deepEqual(transitLegs({ itineraries: [{ legs: [{ mode: 'WALK' }] }] }), [])
  assert.deepEqual(transitLegs(null), [])
})

test('polyline decoding rejects garbage', () => {
  assert.deepEqual(decodeNavPolyline(42), [])
  assert.deepEqual(decodeNavPolyline('~~~~~~~~~~~~~~'), [])
})

test('route requests carry the stop list and validate input', () => {
  const now = Date.now()
  const request = parseNavigationRequest({ id: 'trip-abc123', issuedAt: now, mode: 'walk', stops: [{ ...kurhaus, name: 'Kurhaus' }] }, now)
  assert.equal(request?.stops.length, 1)
  assert.equal(parseNavigationRequest({ id: 'trip-abc123', issuedAt: now, mode: 'fly', stops: [{ ...kurhaus, name: 'x' }] }, now), null)
  assert.equal(parseNavigationRequest({ id: 'trip-abc123', issuedAt: now, mode: 'walk', stops: [] }, now), null)
  assert.equal(parseNavigationRequest({ id: 'trip-abc123', issuedAt: now, mode: 'walk', stops: Array(7).fill({ ...kurhaus, name: 'x' }) }, now), null)
  assert.equal(parseNavigationRequest({ id: 'trip-abc123', issuedAt: now, mode: 'walk', stops: [{ latitude: 91, longitude: 0, name: 'x' }] }, now), null)
})

test('service URLs use the documented endpoints and parameters', () => {
  const v = new URL(valhallaUrl('drive', centraal, kurhaus))
  assert.equal(v.host, 'valhalla1.openstreetmap.de')
  assert.equal(JSON.parse(v.searchParams.get('json')!).costing, 'auto')
  const t = new URL(transitousPlanUrl(centraal, kurhaus))
  assert.equal(t.pathname, '/api/v5/plan')
  assert.equal(t.searchParams.get('fromPlace'), '52.0809,4.324')
  const g = new URL(transitousGeocodeUrl('Kurhaus', { latitude: 52.08123, longitude: 4.31987 }))
  assert.equal(g.searchParams.get('place'), '52.081,4.320', 'search location is rounded to about 100 m')
  assert.equal(new URL(photonUrl('Kurhaus')).searchParams.get('q'), 'Kurhaus')
})

test('walk routes prefer footpaths and sidewalks; drive requests are unchanged', () => {
  const walk = JSON.parse(new URL(valhallaUrl('walk', centraal, kurhaus)).searchParams.get('json')!)
  assert.equal(walk.costing, 'pedestrian')
  assert.deepEqual(walk.costing_options, { pedestrian: { walkway_factor: 0.6, sidewalk_factor: 0.7 } })
  const drive = JSON.parse(new URL(valhallaUrl('drive', centraal, kurhaus)).searchParams.get('json')!)
  assert.equal(drive.costing, 'auto')
  assert.equal(drive.costing_options, undefined)
})

test('distance labels', () => {
  assert.equal(navMetres(5), 'Now')
  assert.equal(navMetres(144), '140 m')
  assert.equal(navMetres(2345), '2.3 km')
})

test('Transitous geocode results become places with readable details', () => {
  const stops = parseTransitousGeocode(fixture('geocode-stop.json'))
  assert.equal(stops[0].name, 'Den Haag Centraal')
  assert.equal(stops[0].kind, 'stop')
  assert.match(stops[0].detail, /^Stop · regional rail/)
  const addresses = parseTransitousGeocode(fixture('geocode-address.json'))
  assert.equal(addresses[0].kind, 'address')
  assert.equal(addresses[0].name, 'Lange Voorhout 34')
  assert.match(addresses[0].detail, /Den Haag/)
  assert.ok(addresses.length <= 8)
  assert.deepEqual(parseTransitousGeocode({ error: 'x' }), [])
  assert.deepEqual(parseTransitousGeocode([{ name: 'No coordinates' }, { lat: 1, lon: 2 }]), [])
})

test('Photon GeoJSON results become places', () => {
  const places = parsePhoton({ features: [
    { geometry: { coordinates: [4.2843, 52.1125] }, properties: { name: 'Kurhaus', street: 'Gevers Deynootplein', housenumber: '30', city: 'Den Haag', countrycode: 'NL', osm_key: 'tourism', osm_value: 'hotel' } },
    { geometry: { coordinates: [4.3240, 52.0809] }, properties: { name: 'Den Haag Centraal', osm_key: 'public_transport', osm_value: 'station', city: 'Den Haag' } },
    { geometry: { coordinates: [4.31, 52.08] }, properties: { street: 'Lange Voorhout', housenumber: '34', city: 'Den Haag' } },
    { geometry: { coordinates: [999, 52] }, properties: { name: 'Bad point' } },
  ] })
  assert.equal(places.length, 3)
  assert.equal(places[0].detail, 'Gevers Deynootplein 30, Den Haag, NL')
  assert.equal(places[1].kind, 'stop')
  assert.equal(places[2].kind, 'address')
  assert.equal(places[2].name, 'Lange Voorhout 34')
  assert.deepEqual(parsePhoton(null), [])
})

test('coordinates can be typed directly', () => {
  assert.deepEqual(parseCoordinates('52.0809, 4.3240 Den Haag Centraal'), { latitude: 52.0809, longitude: 4.324, name: 'Den Haag Centraal', detail: 'Coordinates', kind: 'place' })
  assert.equal(parseCoordinates('52.0809 4.3240')?.name, '52.0809, 4.3240')
  assert.equal(parseCoordinates('95, 4'), null)
  assert.equal(parseCoordinates('Kurhaus'), null)
})

test('search results that match more typed words rank first, otherwise order is kept', async () => {
  const { rankPlaces } = await import('../src/geocode.ts')
  const p = (name: string, detail = '') => ({ name, detail, latitude: 52, longitude: 4, kind: 'place' as const })
  const ranked = rankPlaces([p('WW Scheveningen'), p('Esso'), p('Kurhaus', 'Gevers Deynootplein, Scheveningen'), p('Muzee Scheveningen')], 'Kurhaus Scheveningen')
  assert.deepEqual(ranked.map(x => x.name), ['Kurhaus', 'WW Scheveningen', 'Muzee Scheveningen', 'Esso'])
  assert.equal(rankPlaces([p('Café Zoë')], 'cafe zoe')[0].name, 'Café Zoë')
})
