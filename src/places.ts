import { distanceBetween, navPoint, type GeoPoint, type NavigationStop } from './navigation.ts'

export interface SavedPlace extends GeoPoint { name: string; detail?: string }
export interface PlaceBook { home?: SavedPlace; work?: SavedPlace; favourites: SavedPlace[]; recents: SavedPlace[] }
export type Slot = 'home' | 'work' | 'favourite'

export const MAX_FAVOURITES = 6
export const MAX_RECENTS = 8
export const MAX_STOPS = 6
const SAME_PLACE_M = 30

const clean = (s: unknown, max: number) => typeof s === 'string' ? s.replace(/[\x00-\x1f]+/g, ' ').trim().slice(0, max) : ''

export function savedPlace(raw: any): SavedPlace | undefined {
  const point = navPoint(raw?.latitude, raw?.longitude)
  const name = clean(raw?.name, 70)
  if (!point || !name) return
  const detail = clean(raw?.detail, 90)
  return detail ? { ...point, name, detail } : { ...point, name }
}

export function emptyBook(): PlaceBook { return { favourites: [], recents: [] } }

/** Validates whatever came back from storage; anything malformed is dropped. */
export function normalizeBook(raw: any): PlaceBook {
  const list = (value: unknown, max: number) => (Array.isArray(value) ? value : []).map(savedPlace).filter(Boolean).slice(0, max) as SavedPlace[]
  return { home: savedPlace(raw?.home), work: savedPlace(raw?.work), favourites: list(raw?.favourites, MAX_FAVOURITES), recents: list(raw?.recents, MAX_RECENTS) }
}

const same = (a: GeoPoint, b: GeoPoint) => distanceBetween(a, b) < SAME_PLACE_M

export function remember(book: PlaceBook, place: SavedPlace): PlaceBook {
  return { ...book, recents: [place, ...book.recents.filter(p => !same(p, place))].slice(0, MAX_RECENTS) }
}

export function save(book: PlaceBook, place: SavedPlace, slot: Slot): PlaceBook {
  if (slot === 'home') return { ...book, home: place }
  if (slot === 'work') return { ...book, work: place }
  return { ...book, favourites: [place, ...book.favourites.filter(p => !same(p, place))].slice(0, MAX_FAVOURITES) }
}

export function forget(book: PlaceBook, slot: Slot | 'recent', index = 0): PlaceBook {
  if (slot === 'home') return { ...book, home: undefined }
  if (slot === 'work') return { ...book, work: undefined }
  if (slot === 'recent') return { ...book, recents: book.recents.filter((_, i) => i !== index) }
  return { ...book, favourites: book.favourites.filter((_, i) => i !== index) }
}

export interface Destination { label: string; place: SavedPlace }

/** The pick list shown on the glasses: Home, Work, favourites, then recents not already listed. */
export function destinations(book: PlaceBook, max = 10): Destination[] {
  const out: Destination[] = []
  const add = (label: string, place: SavedPlace | undefined) => {
    if (place && !out.some(d => same(d.place, place)) && out.length < max) out.push({ label, place })
  }
  add('Home', book.home)
  add('Work', book.work)
  for (const place of book.favourites) add('Fav · ' + place.name, place)
  for (const place of book.recents) add('Recent · ' + place.name, place)
  return out
}

export function toStop(place: SavedPlace): NavigationStop {
  return { latitude: place.latitude, longitude: place.longitude, name: place.name }
}
