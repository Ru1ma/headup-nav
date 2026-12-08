// Trims the recorded service responses in test/fixtures into the small demo bundle in src/demo-routes.json.
// The demo is synthetic playback of a real route (Den Haag Centraal -> Kurhaus, Scheveningen); no personal data.
import fs from 'node:fs'
const read = name => JSON.parse(fs.readFileSync(new URL('../test/fixtures/' + name, import.meta.url), 'utf8'))
const valhalla = data => {
  const leg = data.trip.legs[0]
  return { trip: { legs: [{ shape: leg.shape, summary: { time: leg.summary.time },
    maneuvers: leg.maneuvers.map(m => ({ type: m.type, instruction: m.instruction, begin_shape_index: m.begin_shape_index, ...(m.lanes ? { lanes: m.lanes } : {}) })) }] } }
}
const plan = read('transitous-plan.json')
const pick = (o, keys) => Object.fromEntries(keys.filter(k => o?.[k] !== undefined).map(k => [k, o[k]]))
const place = p => pick(p, ['name', 'lat', 'lon', 'departure', 'arrival', 'track', 'scheduledTrack'])
const itinerary = plan.itineraries.find(i => i.legs.some(l => l.mode !== 'WALK'))
const transit = { itineraries: [{ endTime: itinerary.endTime, legs: itinerary.legs.map(l => ({
  ...pick(l, ['mode', 'startTime', 'endTime', 'duration', 'displayName', 'routeShortName', 'headsign', 'realTime', 'cancelled']),
  realTime: false, from: place(l.from), to: place(l.to),
  ...(l.intermediateStops ? { intermediateStops: l.intermediateStops.map(place) } : {}),
  legGeometry: { points: l.legGeometry?.points ?? '' },
  ...(l.steps ? { steps: l.steps.map(s => pick(s, ['relativeDirection', 'streetName', 'distance'])) } : {}),
})) }] }
const demo = {
  from: { name: 'Den Haag Centraal', latitude: 52.0809, longitude: 4.3240 },
  to: { name: 'Kurhaus, Scheveningen', latitude: 52.1125, longitude: 4.2843 },
  walk: valhalla(read('valhalla-walk.json')), drive: valhalla(read('valhalla-drive.json')), transit,
}
fs.writeFileSync(new URL('../src/demo-routes.json', import.meta.url), JSON.stringify(demo))
console.log('demo-routes.json', JSON.stringify(demo).length, 'bytes')
