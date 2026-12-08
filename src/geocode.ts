import { CLIENT_ID, USER_AGENT, withTimeout } from './app-info.ts'
import { navPoint, type GeoPoint } from './navigation.ts'

export interface Place extends GeoPoint {
  name: string
  /** Second line: street, area or stop type. */
  detail: string
  kind: 'address' | 'place' | 'stop'
}

const clean = (s: unknown, max = 80) => typeof s === 'string' ? s.replace(/[\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : ''
const unique = (parts: string[]) => parts.filter((part, i) => part && parts.indexOf(part) === i)

/** MOTIS / Transitous `/api/v1/geocode` result list. */
export function parseTransitousGeocode(data: unknown): Place[] {
  if (!Array.isArray(data)) return []
  const places: Place[] = []
  for (const raw of data) {
    const point = navPoint(raw?.lat, raw?.lon)
    const name = clean(raw?.name)
    if (!point || !name) continue
    const kind = raw.type === 'STOP' ? 'stop' : raw.type === 'ADDRESS' ? 'address' : 'place'
    const areas = Array.isArray(raw.areas) ? raw.areas : []
    const city = clean(areas.find((a: any) => a?.default)?.name ?? areas.find((a: any) => a?.adminLevel === 8)?.name, 40)
    const street = kind === 'address' ? '' : clean([raw.street, raw.houseNumber].filter(Boolean).join(' '), 50)
    const stopKind = kind === 'stop' ? 'Stop' + (Array.isArray(raw.modes) && raw.modes.length
      ? ' · ' + raw.modes.slice(0, 2).map((m: unknown) => clean(m, 16).toLowerCase().replaceAll('_', ' ')).join(', ') : '') : ''
    const detail = unique([stopKind, street, clean(raw.zip, 10), city, clean(raw.country, 4)]).join(', ')
    places.push({ ...point, name, detail, kind })
  }
  return dedupe(places)
}

/** Photon (komoot) GeoJSON FeatureCollection. */
export function parsePhoton(data: any): Place[] {
  const features = Array.isArray(data?.features) ? data.features : []
  const places: Place[] = []
  for (const feature of features) {
    const [lon, lat] = Array.isArray(feature?.geometry?.coordinates) ? feature.geometry.coordinates : []
    const point = navPoint(lat, lon)
    const p = feature?.properties ?? {}
    const street = clean([p.street, p.housenumber].filter(Boolean).join(' '), 50)
    const name = clean(p.name) || street
    if (!point || !name) continue
    const stop = p.osm_key === 'public_transport' || p.osm_value === 'bus_stop' || p.osm_value === 'station' || p.osm_value === 'tram_stop'
    const kind = stop ? 'stop' : p.housenumber && !p.name ? 'address' : 'place'
    const detail = unique([name === street ? '' : street, clean(p.postcode, 10), clean(p.city || p.town || p.village || p.district, 40), clean(p.countrycode, 4)]).join(', ')
    places.push({ ...point, name, detail, kind })
  }
  return dedupe(places)
}

function dedupe(places: Place[]) {
  const seen = new Set<string>()
  return places.filter(place => {
    const key = place.name.toLowerCase() + '|' + place.latitude.toFixed(4) + '|' + place.longitude.toFixed(4)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  }).slice(0, 8)
}

const words = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 1)

/** Stable re-rank: results whose name contains more of the typed words come first. */
export function rankPlaces(places: Place[], query: string): Place[] {
  const wanted = words(query)
  if (!wanted.length) return places
  const score = (place: Place) => {
    const name = words(place.name), detail = words(place.detail)
    return wanted.reduce((sum, w) => sum + (name.some(n => n.startsWith(w)) ? 2 : detail.some(d => d.startsWith(w)) ? 1 : 0), 0)
  }
  return places.map((place, i) => ({ place, i, s: score(place) })).sort((a, b) => b.s - a.s || a.i - b.i).map(x => x.place)
}

/** Accepts "52.0809, 4.3240" or "52.0809 4.3240 Some name". */
export function parseCoordinates(input: string): Place | null {
  const match = input.trim().match(/^(-?\d{1,2}(?:\.\d+)?)\s*[,\s]\s*(-?\d{1,3}(?:\.\d+)?)(?:\s+(.+))?$/)
  if (!match) return null
  const point = navPoint(Number(match[1]), Number(match[2]))
  if (!point) return null
  return { ...point, name: clean(match[3], 70) || match[1] + ', ' + match[2], detail: 'Coordinates', kind: 'place' }
}

export function transitousGeocodeUrl(query: string, near?: GeoPoint) {
  const params = new URLSearchParams({ text: query })
  if (near) { params.set('place', near.latitude.toFixed(3) + ',' + near.longitude.toFixed(3)); params.set('placeBias', '5') }
  return 'https://api.transitous.org/api/v1/geocode?' + params
}

export function photonUrl(query: string, near?: GeoPoint) {
  const params = new URLSearchParams({ q: query, limit: '8', lang: 'en' })
  if (near) { params.set('lat', near.latitude.toFixed(3)); params.set('lon', near.longitude.toFixed(3)) }
  return 'https://photon.komoot.io/api/?' + params
}

const MIN_GAP_MS = 1500
const cache = new Map<string, Place[]>()
let lastRequestAt = 0

async function getJson(url: string, headers?: HeadersInit) {
  return withTimeout((async () => {
    const r = await fetch(url, { headers, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(9000) })
    if (!r.ok) throw new Error('HTTP ' + r.status)
    return r.json()
  })(), 10_000, 'Place search')
}

/**
 * Searches only when the user submits a query (no search-as-you-type), at most once every 1.5 s,
 * and caches answers for the session. Transitous first, Photon as a fallback.
 */
export async function searchPlaces(query: string, near?: GeoPoint): Promise<{ places: Place[]; source: string }> {
  const text = query.trim().slice(0, 120)
  const coordinates = parseCoordinates(text)
  if (coordinates) return { places: [coordinates], source: 'Coordinates' }
  if (text.length < 3) throw new Error('Type at least 3 characters')
  const key = text.toLowerCase() + '|' + (near ? near.latitude.toFixed(2) + ',' + near.longitude.toFixed(2) : '')
  const cached = cache.get(key)
  if (cached) return { places: cached, source: 'cache' }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new Error('Offline. Check the phone connection')
  const wait = lastRequestAt + MIN_GAP_MS - Date.now()
  if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait))
  lastRequestAt = Date.now()
  let places: Place[] = []
  let source = 'Transitous'
  try {
    places = parseTransitousGeocode(await getJson(transitousGeocodeUrl(text, near), { 'X-Client-Id': CLIENT_ID, 'User-Agent': USER_AGENT }))
  } catch { /* fall back to Photon */ }
  if (!places.length) {
    try {
      places = parsePhoton(await getJson(photonUrl(text, near)))
      source = 'Photon'
    } catch {
      throw new Error('Place search unavailable. Try again or enter coordinates')
    }
  }
  places = rankPlaces(places, text)
  if (cache.size > 40) cache.delete(cache.keys().next().value!)
  cache.set(key, places)
  return { places, source }
}
