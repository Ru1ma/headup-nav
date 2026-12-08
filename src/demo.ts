import demoRoutes from './demo-routes.json'
import { decodeNavPolyline, distanceBetween, headingBetween, pathDistances, transitLegs, valhallaLeg,
  type GeoPoint, type NavigationFix, type NavigationLeg, type NavigationMode, type NavigationRequest } from './navigation.ts'

/** Demo playback speeds in metres per second (about 3x real life so a demo finishes in a few minutes). */
const SPEED: Record<'walk' | 'drive' | 'ride', number> = { walk: 4.2, drive: 15, ride: 24 }

export const DEMO_FROM: GeoPoint & { name: string } = demoRoutes.from
export const DEMO_TO: GeoPoint & { name: string } = demoRoutes.to

function shiftTimes(value: any, offset: number): any {
  if (Array.isArray(value)) return value.map(v => shiftTimes(v, offset))
  if (!value || typeof value !== 'object') return value
  const out: any = {}
  for (const [key, v] of Object.entries(value)) {
    out[key] = ['startTime', 'endTime', 'departure', 'arrival'].includes(key) && typeof v === 'string'
      ? new Date(Date.parse(v) + offset).toISOString() : shiftTimes(v, offset)
  }
  return out
}

/** Real recorded routes; transit times are moved so the tram leaves when the demo walker reaches the stop. */
export function demoLegs(mode: NavigationMode, now = Date.now()): NavigationLeg[] {
  if (mode !== 'transit') {
    const leg = valhallaLeg(mode === 'drive' ? demoRoutes.drive : demoRoutes.walk)
    return leg ? [leg] : []
  }
  const raw = demoRoutes.transit.itineraries[0]
  const firstRide = raw.legs.find(l => l.mode !== 'WALK')!
  const walkBefore = raw.legs.slice(0, raw.legs.indexOf(firstRide))
  const walkSeconds = walkBefore.reduce((sum, leg) =>
    sum + (pathDistances(decodeNavPolyline(leg.legGeometry.points)).at(-1) ?? 0) / SPEED.walk, 0)
  const offset = now + (walkSeconds + 25) * 1000 - Date.parse(firstRide.startTime)
  return transitLegs(shiftTimes(demoRoutes.transit, offset))
}

export function demoRequest(mode: NavigationMode, now = Date.now()): NavigationRequest {
  return { id: 'demo-' + mode + '-' + now.toString(36), issuedAt: now, mode, stops: [{ ...DEMO_TO }] }
}

function pointAlong(shape: GeoPoint[], totals: number[], metres: number): GeoPoint {
  const i = totals.findIndex(t => t >= metres)
  if (i <= 0) return i < 0 ? shape.at(-1)! : shape[0]
  const a = shape[i - 1], b = shape[i]
  const r = (metres - totals[i - 1]) / (totals[i] - totals[i - 1] || 1)
  return { latitude: a.latitude + (b.latitude - a.latitude) * r, longitude: a.longitude + (b.longitude - a.longitude) * r }
}

/**
 * Feeds synthetic GPS fixes along whatever leg the navigation session is on, so the real
 * guidance, map and transit logic run exactly as they do outdoors.
 */
export class DemoWalker {
  private leg: NavigationLeg | undefined
  private totals: number[] = []
  private metres = 0
  private last: GeoPoint = DEMO_FROM
  private lastFix: NavigationFix | undefined
  paused = false

  constructor(private readonly mode: NavigationMode) {}

  /** Jump ahead along the current leg (used by the screenshot harness). */
  skip(metres: number) { this.metres += metres }

  fix(leg: NavigationLeg | undefined, seconds: number, now = Date.now()): NavigationFix {
    if (leg !== this.leg) {
      this.leg = leg
      this.totals = pathDistances(leg?.shape ?? [])
      this.metres = 0
    }
    if (this.paused && this.lastFix) return { ...this.lastFix, timestamp: now }
    let speed = 0
    if (leg && leg.shape.length >= 2) {
      const ride = leg.ride
      const kind = ride ? 'ride' : this.mode === 'drive' ? 'drive' : 'walk'
      if (!ride || now >= ride.depart) {
        speed = SPEED[kind]
        this.metres = Math.min(this.totals.at(-1)!, this.metres + speed * seconds)
      }
    }
    const point = leg && leg.shape.length >= 2 ? pointAlong(leg.shape, this.totals, this.metres) : this.last
    const moved = distanceBetween(this.last, point)
    const heading = moved > 0.5 ? (headingBetween(this.last, point) + 360) % 360 : undefined
    this.last = point
    this.lastFix = { ...point, accuracy: 5, speed: moved > 0.5 ? speed : 0, heading: heading ?? this.lastFix?.heading, timestamp: now }
    return this.lastFix
  }
}
