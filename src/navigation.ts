import { CLIENT_ID, USER_AGENT, withTimeout } from './app-info.ts'

export type NavigationMode = 'walk' | 'drive' | 'transit'
export interface GeoPoint { latitude: number; longitude: number }
export interface NavigationFix extends GeoPoint { accuracy?: number; speed?: number; heading?: number; timestamp?: number }
export interface NavigationStop extends GeoPoint { name: string }
export interface NavigationRequest { id: string; issuedAt: number; mode: NavigationMode; stops: NavigationStop[] }
export type NavigationDirection = 'arrival' | 'straight' | 'right' | 'left' | 'slight-right' | 'slight-left' | 'reverse-right' | 'reverse-left' | 'roundabout'
export interface NavigationTurn { metres: number; instruction: string; lanes: string; direction?: NavigationDirection }
export interface NavigationRideStop extends GeoPoint {
  name: string
  time?: number
}
export interface NavigationRide {
  line: string
  from: string
  to: string
  platform: string
  headsign?: string
  depart: number
  arrive: number
  realTime: boolean
  stops?: NavigationRideStop[]
}
export interface NavigationLeg {
  kind: 'street' | 'ride'
  shape: GeoPoint[]
  turns: NavigationTurn[]
  seconds: number
  destination?: string
  ride?: NavigationRide
}

export const NAV_MODES = { walk: 'Walk', drive: 'Drive', transit: 'Transit + walk' }
export const NAV_REQUEST_MAX_AGE = 10 * 60_000
const degrees = Math.PI / 180
const earth = 6_371_000 * degrees
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const cleanName = (s: unknown, max = 85) => typeof s === 'string' ? s.replace(/[\x00-\x1f]+/g, ' ').trim().slice(0, max) : ''

export function navPoint(latitude: unknown, longitude: unknown): GeoPoint | null {
  if (!finite(latitude) || !finite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null
  return { latitude, longitude }
}

export function parseNavigationRequest(value: any, now = Date.now()): NavigationRequest | null {
  if (!value || !['drive', 'walk', 'transit'].includes(value.mode) || typeof value.id !== 'string' || !/^[\w-]{6,64}$/.test(value.id) ||
    !finite(value.issuedAt) || now - value.issuedAt > NAV_REQUEST_MAX_AGE || value.issuedAt > now + 60_000 ||
    !Array.isArray(value.stops) || value.stops.length < 1 || value.stops.length > 6) return null
  const stops: NavigationStop[] = []
  for (const stop of value.stops) {
    const point = navPoint(stop?.latitude, stop?.longitude), name = cleanName(stop?.name, 70)
    if (!point || !name) return null
    stops.push({ ...point, name })
  }
  return { mode: value.mode, id: value.id, issuedAt: value.issuedAt, stops }
}

export function offset(origin: GeoPoint, point: GeoPoint) {
  const lonDelta = (point.longitude - origin.longitude + 540) % 360 - 180
  return { x: lonDelta * earth * Math.cos(origin.latitude * degrees), y: (point.latitude - origin.latitude) * earth }
}

export function distanceBetween(a: GeoPoint, b: GeoPoint) {
  const p = offset(a, b)
  return Math.hypot(p.x, p.y)
}

export function headingBetween(a: GeoPoint, b: GeoPoint) {
  const p = offset(a, b)
  return Math.atan2(p.x, p.y) / degrees
}

export function decodeNavPolyline(encoded: unknown): GeoPoint[] {
  if (typeof encoded !== 'string' || encoded.length > 1_200_000) return []
  let i = 0, lat = 0, lon = 0
  const decode = () => {
    let result = 0
    for (let shift = 0; i < encoded.length && shift <= 30; shift += 5) {
      const code = encoded.charCodeAt(i++) - 63
      if (code < 0 || code > 63) break
      result |= (code & 31) << shift
      if (code < 32) return result & 1 ? ~(result >>> 1) : result >>> 1
    }
    return NaN
  }
  const points: GeoPoint[] = []
  while (i < encoded.length) {
    lat += decode(); lon += decode()
    const point = navPoint(lat / 1_000_000, lon / 1_000_000)
    if (!point) return []
    points.push(point)
  }
  return points
}

export function pathDistances(points: GeoPoint[]) {
  const totals = [0]
  for (let i = 1; i < points.length; i++) totals.push(totals[i - 1] + distanceBetween(points[i - 1], points[i]))
  return totals
}

export function matchRoute(point: GeoPoint, shape: GeoPoint[], totals: number[], previous: number | null) {
  let best: { progress: number; distance: number } | null = null
  for (let i = 1; i < shape.length; i++) {
    if (previous !== null && (totals[i] < previous - 60 || totals[i - 1] > previous + 350)) continue
    const a = offset(point, shape[i - 1]), b = offset(point, shape[i])
    const dx = b.x - a.x, dy = b.y - a.y
    const denominator = dx * dx + dy * dy
    if (denominator === 0) continue
    const t = Math.max(0, Math.min(1, -(a.x * dx + a.y * dy) / denominator))
    const distance = Math.hypot(a.x + t * dx, a.y + t * dy)
    if (!best || distance < best.distance) best = { distance, progress: totals[i - 1] + t * (totals[i] - totals[i - 1]) }
  }
  return best
}

const arrowBits: [number, string][] = [[256, '↶'], [4 | 8, '←'], [16 | 512, '↖'], [2, '↑'], [32 | 1024, '↗'], [64 | 128, '→']]
function laneText(raw: any) {
  if (!Array.isArray(raw)) return ''
  const lane = (v: any) => {
    const flags = v?.active || v?.valid || v?.directions
    const arrows = arrowBits.filter(([bits]) => flags & bits).map(([, arrow]) => arrow).join('')
    return arrows ? (v?.active ? '[' + arrows + ']' : v?.valid ? '(' + arrows + ')' : arrows) : '·'
  }
  return raw.some(v => v?.active || v?.valid) ? raw.slice(0, 12).map(lane).join('  ') : ''
}

// Type numbers are Valhalla DirectionsLeg.Maneuver.Type.
const valhallaDirection: Partial<Record<number, NavigationDirection>> = {
  1: 'straight', 4: 'arrival', 5: 'arrival', 6: 'arrival', 7: 'straight', 8: 'straight',
  9: 'slight-right', 10: 'right', 11: 'right', 12: 'reverse-right', 13: 'reverse-left',
  14: 'left', 15: 'left', 16: 'slight-left', 17: 'straight', 18: 'slight-right', 19: 'slight-left',
  20: 'slight-right', 21: 'slight-left', 22: 'straight', 23: 'slight-right', 24: 'slight-left',
  26: 'roundabout', 37: 'slight-right', 38: 'slight-left',
}

export function valhallaLeg(data: any): NavigationLeg | null {
  const leg = data?.trip?.legs?.[0]
  const shape = decodeNavPolyline(leg?.shape)
  if (shape.length < 2 || !Array.isArray(leg?.maneuvers)) return null
  const distances = pathDistances(shape)
  const turns: NavigationTurn[] = []
  for (const maneuver of leg.maneuvers) {
    const metres = distances[maneuver?.begin_shape_index], instruction = cleanName(maneuver?.instruction)
    if (finite(metres) && instruction) turns.push({ metres, instruction, lanes: laneText(maneuver?.lanes), direction: valhallaDirection[maneuver?.type] })
  }
  if (!turns.length) return null
  return { kind: 'street', shape, turns, seconds: Number(leg.summary?.time) || 0 }
}

function transitStreet(raw: any, shape: GeoPoint[]): NavigationLeg {
  const turns: NavigationTurn[] = []
  let metres = 0
  for (const step of Array.isArray(raw.steps) ? raw.steps : []) {
    const direction = cleanName(step.relativeDirection).replaceAll('_', ' ').toLowerCase()
    const street = cleanName(step.streetName, 60)
    if (direction) turns.push({ metres, instruction: direction[0].toUpperCase() + direction.slice(1) + (street ? ' · ' + street : ''), lanes: '' })
    metres += finite(step.distance) ? step.distance : 0
  }
  if (!turns.length) turns.push({ metres: 0, instruction: 'Walk to ' + (cleanName(raw.to?.name, 60) || 'the next stop'), lanes: '' })
  return { kind: 'street', shape, turns, seconds: Number(raw.duration) || 0, destination: cleanName(raw.to?.name, 80) }
}

const vehicleLabels: Record<string, string> = {
  BUS: 'Bus', TRAM: 'Tram', SUBWAY: 'Metro', SUBURBAN: 'Train', RAIL: 'Train',
  REGIONAL_RAIL: 'Train', LONG_DISTANCE: 'Train', HIGH_SPEED_RAIL: 'Train', FERRY: 'Ferry',
}

function rideStops(raw: any): NavigationRideStop[] | undefined {
  if (!Array.isArray(raw.intermediateStops)) return
  const result: NavigationRideStop[] = []
  for (const place of [raw.from, ...raw.intermediateStops, raw.to]) {
    const point = navPoint(place?.lat, place?.lon)
    const name = cleanName(place?.name, 70)
    if (!point || !name) return
    const time = Date.parse(place.departure ?? place.arrival)
    result.push({ ...point, name, time: finite(time) ? time : undefined })
  }
  return result
}

function transitItinerary(rawLegs: any[]): NavigationLeg[] {
  const legs: NavigationLeg[] = []
  for (const raw of rawLegs) {
    const from = navPoint(raw.from?.lat, raw.from?.lon), to = navPoint(raw.to?.lat, raw.to?.lon)
    if (!from || !to) return []
    const shape = decodeNavPolyline(raw.legGeometry?.points)
    if (raw.mode === 'WALK') {
      if (shape.length < 2 && distanceBetween(from, to) > 15) return []
      if (shape.length >= 2 && distanceBetween(from, to) > 8) legs.push(transitStreet(raw, shape))
      continue
    }
    const depart = Date.parse(raw.startTime), arrive = Date.parse(raw.endTime)
    if (!finite(depart) || !finite(arrive)) return []
    const vehicle = vehicleLabels[raw.mode] ?? ''
    const service = cleanName(raw.displayName || raw.routeShortName || raw.mode, 40)
    const line = vehicle && !service.toLowerCase().startsWith(vehicle.toLowerCase()) ? vehicle + ' ' + service : service
    const departureStop = cleanName(raw.from.name, 70), arrivalStop = cleanName(raw.to.name, 70)
    if (!line || !departureStop || !arrivalStop) return []
    legs.push({
      kind: 'ride', shape: shape.length >= 2 ? shape : [], turns: [], seconds: Number(raw.duration) || 0,
      ride: { line, from: departureStop, to: arrivalStop,
        platform: cleanName(raw.from.track, 18) || cleanName(raw.from.scheduledTrack, 18),
        headsign: cleanName(raw.headsign, 55), depart, arrive, realTime: raw.realTime === true, stops: rideStops(raw),
      },
    })
  }
  return legs
}

export function transitLegs(data: any): NavigationLeg[] {
  const choices = (Array.isArray(data?.itineraries) ? data.itineraries : [])
    .filter((x: any) => Array.isArray(x.legs) && x.legs.some((l: any) => l.mode !== 'WALK') && x.legs.every((l: any) => !l.cancelled))
    .sort((a: any, b: any) => Date.parse(a.endTime) - Date.parse(b.endTime))
  for (const choice of choices) {
    const legs = transitItinerary(choice.legs)
    if (legs.length) return legs
  }
  return []
}

export class RouteError extends Error {}

async function routeFetch(url: string, init?: RequestInit) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new RouteError('Offline. Check the phone connection')
  return withTimeout((async () => {
    let r: Response
    try {
      r = await fetch(url, { ...init, redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(12_000) })
    } catch {
      throw new RouteError('Route service unreachable. Tap to retry')
    }
    if (!r.ok) throw new RouteError(r.status === 429 ? 'Route service busy. Try again in a minute'
      : r.status === 400 ? 'No route between these places' : 'Route service error ' + r.status)
    return r.json()
  })(), 13_000, 'Route request')
}

/** Headers that identify this public client, as the FOSSGIS Valhalla and Transitous usage policies ask. */
export const clientHeaders = { 'X-Client-Id': CLIENT_ID, 'User-Agent': USER_AGENT } as const

// Valhalla ignores OSM foot=use_sidepath, so its defaults put walkers on carriageways such as the Prins
// Bernhardviaduct in The Hague. Factors below 1 favour footpaths and roads with a sidewalk; stronger values
// add long detours. Walk only: drive and transit requests are unchanged.
export const WALK_PREFERENCES = { walkway_factor: 0.6, sidewalk_factor: 0.7 } as const

export function valhallaUrl(mode: 'walk' | 'drive', from: GeoPoint, to: GeoPoint) {
  const coordinate = (p: GeoPoint) => ({ lat: p.latitude, lon: p.longitude })
  return 'https://valhalla1.openstreetmap.de/route?' + new URLSearchParams({ json: JSON.stringify({
    locations: [coordinate(from), coordinate(to)], costing: mode === 'drive' ? 'auto' : 'pedestrian',
    turn_lanes: mode === 'drive', units: 'kilometers', shape_format: 'polyline6',
    ...(mode === 'walk' && { costing_options: { pedestrian: WALK_PREFERENCES } }),
  }) })
}

export function transitousPlanUrl(from: GeoPoint, to: GeoPoint) {
  return 'https://api.transitous.org/api/v5/plan?' + new URLSearchParams({
    fromPlace: from.latitude + ',' + from.longitude, toPlace: to.latitude + ',' + to.longitude, numItineraries: '3',
  })
}

export async function planNavigation(mode: NavigationMode, from: GeoPoint, to: GeoPoint): Promise<NavigationLeg[]> {
  if (mode === 'transit') {
    const data = await routeFetch(transitousPlanUrl(from, to), { headers: clientHeaders })
    const legs = transitLegs(data)
    if (!legs.length) throw new RouteError('No public transport route found. Try walk')
    return legs
  }
  const leg = valhallaLeg(await routeFetch(valhallaUrl(mode, from, to), { headers: { 'X-Client-Id': CLIENT_ID } }))
  if (!leg) throw new RouteError('Turn-by-turn route unavailable')
  return [leg]
}

export const navMetres = (m: number) => m <= 8 ? 'Now' : m >= 1000 ? (m / 1000).toFixed(1) + ' km' : Math.round(m / 10) * 10 + ' m'
const clock = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' })
export const navTime = (t: number) => clock.format(t)
