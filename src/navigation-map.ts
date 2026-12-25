import { VectorTile } from '@mapbox/vector-tile'
import { PbfReader } from 'pbf'
import { headingBetween, offset, type GeoPoint, type NavigationMode } from './navigation.ts'
import { navTone } from './navigation-hud.ts'

const toRadians = Math.PI / 180
const metresPerDegree = 6_371_000 * toRadians
const cacheLimit = 24
const retryMs = 30_000

type Layer = 'water' | 'creek' | 'path' | 'street' | 'main' | 'highway'
type Tile = Partial<Record<Layer, GeoPoint[][]>>
interface Entry { tile?: Tile; revision: number; retryAt: number }
interface MapOptions {
  fix: GeoPoint
  heading: number
  showMarker: boolean
  shape: GeoPoint[]
  totals: number[]
  progress: number
  turn?: number
  brightness: number
}
const roadClasses: Partial<Record<string, Layer>> = {
  motorway: 'highway', trunk: 'highway', primary: 'main', secondary: 'main', tertiary: 'street',
  minor: 'street', service: 'path', track: 'path', path: 'path',
}

function decodeTile(bytes: ArrayBuffer, x: number, y: number, zoom: number) {
  const tilesAcross = 2 ** zoom
  const result: Tile = {}
  const tile = new VectorTile(new PbfReader(new Uint8Array(bytes)))
  for (const name of ['transportation', 'water', 'waterway']) {
    const layer = tile.layers[name]
    if (!layer) continue
    for (let i = 0; i < layer.length; i++) {
      const feature = layer.feature(i)
      const kind = name === 'transportation' ? roadClasses[String(feature.properties.class)] : name === 'water' ? 'water' : 'creek'
      if (!kind || feature.type !== (kind === 'water' ? 3 : 2)) continue
      for (const line of feature.loadGeometry()) {
        (result[kind] ??= []).push(line.map(p => ({
          longitude: ((x + p.x / feature.extent) / tilesAcross) * 360 - 180,
          latitude: Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + p.y / feature.extent) / tilesAcross))) / toRadians,
        })))
      }
    }
  }
  return result
}

function tileRow(latitude: number, tilesAcross: number) {
  const radians = Math.max(-85.05112878, Math.min(85.05112878, latitude)) * toRadians
  const row = Math.floor((1 - Math.asinh(Math.tan(radians)) / Math.PI) * tilesAcross / 2)
  return Math.max(0, Math.min(tilesAcross - 1, row))
}

export class NavigationBasemap {
  private cache = new Map<string, Entry>()
  private revision = 0
  private pending = 0

  constructor(private changed: () => void) {}

  private async load(key: string, x: number, y: number, zoom: number, entry: Entry) {
    this.pending++
    try {
      const response = await fetch('https://tiles.openfreemap.org/planet/latest/' + zoom + '/' + x + '/' + y + '.pbf',
        { signal: AbortSignal.timeout(6000), credentials: 'omit', referrerPolicy: 'no-referrer' })
      if (!response.ok) throw new Error('Map tile unavailable')
      entry.tile = decodeTile(await response.arrayBuffer(), x, y, zoom)
      entry.revision = ++this.revision
    } catch {
      entry.retryAt = Date.now() + retryMs
    } finally {
      this.pending--
      if (entry.tile && this.cache.get(key) === entry) this.changed()
    }
  }

  visible(fix: GeoPoint, heading: number, width: number, height: number, scale: number) {
    const tiles: Tile[] = [], signatures: number[] = []
    if (Math.abs(fix.latitude) > 85) return { tiles, signature: '' }
    const ahead = (navigationMarkerPosition(width, height).y - height / 2) / scale
    const angle = heading * toRadians
    const latitude = fix.latitude + ahead * Math.cos(angle) / metresPerDegree
    const longitude = fix.longitude + ahead * Math.sin(angle) / (metresPerDegree * Math.cos(fix.latitude * toRadians))
    const radius = Math.hypot(width, height) / (2 * scale)
    // Keep the whole rotated view within a small set of road tiles, even at motorway scale.
    const circumference = 360 * metresPerDegree * Math.cos(latitude * toRadians)
    const zoom = Math.min(14, Math.max(0, Math.floor(Math.log2(circumference / radius))))
    const tilesAcross = 2 ** zoom
    const deltaLat = radius / metresPerDegree
    const deltaLon = deltaLat / Math.cos((Math.abs(latitude) + deltaLat) * toRadians)
    const column = (lon: number) => Math.floor((lon + 180) / 360 * tilesAcross)
    const centreX = column(longitude), centreY = tileRow(latitude, tilesAcross)
    const needed: { x: number; y: number; priority: number }[] = []
    for (let y = tileRow(latitude + deltaLat, tilesAcross); y <= tileRow(latitude - deltaLat, tilesAcross); y++) {
      for (let col = column(longitude - deltaLon); col <= column(longitude + deltaLon); col++) {
        needed.push({ x: (col + tilesAcross) % tilesAcross, y, priority: Math.abs(col - centreX) + Math.abs(y - centreY) })
      }
    }
    needed.sort((a, b) => a.priority - b.priority)
    for (const { x, y } of needed.slice(0, cacheLimit)) {
      const key = zoom + '/' + x + '/' + y
      const entry = this.cache.get(key) ?? { revision: 0, retryAt: 0 }
      this.cache.delete(key)
      this.cache.set(key, entry)
      if (entry.tile) {
        tiles.push(entry.tile)
        signatures.push(entry.revision)
      } else if (entry.retryAt <= Date.now() && this.pending < 4) {
        entry.retryAt = Infinity
        void this.load(key, x, y, zoom, entry)
      }
    }
    for (const [key, entry] of this.cache) {
      if (this.cache.size <= cacheLimit) break
      if (entry.retryAt !== Infinity || entry.tile) this.cache.delete(key)
    }
    return { tiles, signature: signatures.join(',') }
  }
}

export function mapScale(height: number, mode: NavigationMode, untilTurn?: number, speed?: number) {
  let horizon = mode === 'walk' ? 70 : 260
  if (mode === 'drive') {
    const measured = speed !== undefined && Number.isFinite(speed) && speed >= 0
    const cruise = Math.max(500, (measured ? speed : 25) * 55)
    const close = Math.max(200, (measured ? speed : 0) * 15)
    const target = Math.max(close, Math.min(cruise, untilTurn === undefined ? cruise : untilTurn * 1.35))
    horizon = [200, 300, 500, 800, 1200, 1600, 2000].find(metres => metres >= target) ?? 2000
  }
  return height * 0.69 / horizon
}

export function pointAt(shape: GeoPoint[], totals: number[], metres: number) {
  const i = totals.findIndex(t => t >= metres)
  if (i <= 0) return i < 0 ? shape.at(-1)! : shape[0]
  const a = shape[i - 1], b = shape[i]
  const r = (metres - totals[i - 1]) / (totals[i] - totals[i - 1] || 1)
  const longitude = a.longitude + ((b.longitude - a.longitude + 540) % 360 - 180) * r
  return { latitude: a.latitude + (b.latitude - a.latitude) * r, longitude: (longitude + 540) % 360 - 180 }
}

// Before a reliable travel course arrives, frame the upcoming route even when it heads south.
export function routeMapBearing(shape: GeoPoint[], totals: number[], progress: number) {
  const end = totals.at(-1) ?? 0
  if (shape.length < 2 || end < 1) return 0
  const start = Math.max(0, Math.min(progress, end - 1))
  const from = pointAt(shape, totals, start)
  return (headingBetween(from, pointAt(shape, totals, Math.min(end, start + 12))) + 360) % 360
}

export function navigationMarkerPosition(width: number, height: number) {
  return { x: width / 2, y: Math.round(height * 0.76) }
}

export function drawNavigationMarker(ctx: CanvasRenderingContext2D, x: number, y: number, offset: number, brightness: number) {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(offset * toRadians)
  ctx.lineJoin = 'round'
  ctx.beginPath()
  ctx.moveTo(0, -10)
  ctx.lineTo(-8, 8)
  ctx.lineTo(0, 5)
  ctx.lineTo(8, 8)
  ctx.closePath()
  ctx.strokeStyle = '#000'
  ctx.lineWidth = 5
  ctx.stroke()
  ctx.fillStyle = navTone(brightness, 1)
  ctx.fill()
  ctx.restore()
}

export function drawNavigationMap(canvas: HTMLCanvasElement, options: MapOptions, scale: number, tiles: Tile[]) {
  const ctx = canvas.getContext('2d')!
  const { width, height } = canvas
  const { fix, heading, showMarker, shape, totals, progress, turn, brightness } = options
  const tone = (level: number) => navTone(brightness, level)
  const angle = (Number.isFinite(heading) ? heading : 0) * toRadians
  const cos = Math.cos(angle), sin = Math.sin(angle)
  const { x: cx, y: cy } = navigationMarkerPosition(width, height)
  const project = (point: GeoPoint) => {
    const { x, y } = offset(fix, point)
    return [cx + (x * cos - y * sin) * scale, cy - (x * sin + y * cos) * scale] as const
  }
  const line = (points: GeoPoint[]) => {
    for (const [i, point] of points.entries()) {
      const [x, y] = project(point)
      if (i) ctx.lineTo(x, y)
      else ctx.moveTo(x, y)
    }
  }
  const rect = new Path2D()
  rect.roundRect(0.5, 0.5, width - 1, height - 1, 4)
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, width, height)
  ctx.save()
  ctx.clip(rect)
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  const layers: [Layer, number, number][] = [
    ['water', 0.045, 0], ['creek', 0.10, 1.4], ['path', 0.045, 1], ['street', 0.13, 1.25], ['main', 0.25, 1.75], ['highway', 0.33, 2.15],
  ]
  for (const [kind, level, width] of layers) {
    if (scale < 0.14 && kind === 'path') continue
    for (const tile of tiles) {
      ctx.beginPath()
      for (const points of tile[kind] ?? []) line(points)
      if (kind === 'water') {
        ctx.fillStyle = tone(level)
        ctx.fill('evenodd')
      } else {
        ctx.strokeStyle = tone(level)
        ctx.lineWidth = width
        ctx.stroke()
      }
    }
  }

  if (shape.length >= 2) {
    const visibleRange = Math.hypot(width, height) / scale
    const position = pointAt(shape, totals, progress)
    const ahead = [position], behind: GeoPoint[] = []
    for (const [i, point] of shape.entries()) {
      if (totals[i] <= progress && (totals[i + 1] ?? totals[i]) >= progress - visibleRange) behind.push(point)
      if (totals[i] > progress && (totals[i - 1] ?? 0) <= progress + visibleRange) ahead.push(point)
    }
    behind.push(position)
    for (const [points, level, width] of [[behind, 0.29, 2.5], [ahead, 1, 4]] as const) {
      ctx.beginPath()
      line(points)
      ctx.strokeStyle = '#000'
      ctx.lineWidth = width + 4
      ctx.stroke()
      ctx.strokeStyle = tone(level)
      ctx.lineWidth = width
      ctx.stroke()
    }

    if (turn !== undefined && turn >= progress - 7) {
      const [x, y] = project(pointAt(shape, totals, turn))
      if (x > 7 && x < width - 7 && y > 7 && y < height - 7 && Math.hypot(x - cx, y - cy) > 15) {
        ctx.beginPath()
        ctx.arc(x, y, 5, 0, 2 * Math.PI)
        ctx.fillStyle = '#000'
        ctx.fill()
        ctx.strokeStyle = tone(1)
        ctx.lineWidth = 2
        ctx.stroke()
      }
    }
  }
  if (showMarker) drawNavigationMarker(ctx, cx, cy, 0, brightness)
  ctx.restore()

  ctx.strokeStyle = tone(0.28)
  ctx.lineWidth = 1
  ctx.stroke(rect)
  ctx.fillStyle = '#000'
  ctx.fillRect(6, 6, 22, 31)
  ctx.fillRect(width - 65, height - 26, 60, 21)
  ctx.fillStyle = tone(0.82)
  ctx.font = 'bold 11px sans-serif'
  ctx.fillText('N', 13, 17)
  const credit = '© OpenStreetMap · © OpenMapTiles'
  ctx.font = '10px sans-serif'
  ctx.fillStyle = '#000'
  ctx.fillRect(4, height - 16, Math.ceil(ctx.measureText(credit).width) + 6, 13)
  ctx.fillStyle = tone(0.78)
  ctx.fillText(credit, 7, height - 6)
  ctx.font = 'bold 11px sans-serif'
  ctx.fillStyle = tone(0.82)
  ctx.strokeStyle = tone(0.82)
  ctx.beginPath()
  ctx.moveTo(17, 27)
  ctx.lineTo(17 - 7 * sin, 27 - 7 * cos)
  ctx.stroke()
  const metres = [1000, 500, 200, 100, 50, 20, 10].find(distance => distance * scale <= 50) ?? 5
  const scaleWidth = metres * scale
  const bar = width - 12 - scaleWidth
  ctx.textAlign = 'right'
  ctx.fillText(metres + ' m', width - 12, height - 12)
  ctx.beginPath()
  ctx.moveTo(bar, height - 9)
  ctx.lineTo(bar, height - 6)
  ctx.lineTo(width - 12, height - 6)
  ctx.lineTo(width - 12, height - 9)
  ctx.stroke()
}
