export type HorizontalAxes = {
  top: readonly [east: number, north: number]
  screen: readonly [east: number, north: number]
}

export type PhoneOrientation = Pick<DeviceOrientationEvent, 'absolute' | 'alpha' | 'beta' | 'gamma'>
export type OrientationSource = 'sensor' | 'event'

export function motionMagnitude(event: Pick<DeviceMotionEvent, 'acceleration' | 'accelerationIncludingGravity'>) {
  const magnitude = (sample: DeviceMotionEventAcceleration | null) => {
    const values = [sample?.x, sample?.y, sample?.z]
    return values.every(Number.isFinite) ? Math.hypot(values[0]!, values[1]!, values[2]!) : undefined
  }
  const linear = magnitude(event.acceleration)
  const gravity = magnitude(event.accelerationIncludingGravity)
  if (gravity === undefined || gravity < 1) return linear
  return Math.max(linear ?? 0, Math.abs(gravity - 9.81))
}

const radians = Math.PI / 180

export function eventAxes(event: PhoneOrientation): HorizontalAxes | undefined {
  const { alpha, beta, gamma } = event
  if (!event.absolute || alpha === null || beta === null || gamma === null ||
      ![alpha, beta, gamma].every(Number.isFinite)) return
  const a = alpha * radians, b = beta * radians, g = gamma * radians
  const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b)
  const cg = Math.cos(g), sg = Math.sin(g)
  return {
    top: [-sa * cb, ca * cb],
    screen: [ca * sg + sa * sb * cg, sa * sg - ca * sb * cg],
  }
}

export function quaternionAxes(quaternion: readonly number[] | null): HorizontalAxes | undefined {
  if (!quaternion || quaternion.length !== 4 || !quaternion.every(Number.isFinite)) return
  const [x, y, z, w] = quaternion
  const square = x * x + y * y + z * z + w * w
  if (square < 0.9 || square > 1.1) return
  const k = 2 / square
  // ENU projections of the top and screen-normal columns of the rotation matrix.
  return {
    top: [k * (x * y - z * w), 1 - k * (x * x + z * z)],
    screen: [k * (x * z + y * w), k * (y * z - x * w)],
  }
}

export function preferredAxis(axes: HorizontalAxes) {
  return Math.hypot(...axes.top) >= Math.hypot(...axes.screen) ? 'top' : 'screen'
}

export function magneticBearing(axes: HorizontalAxes) {
  const [east, north] = axes[preferredAxis(axes)]
  return (Math.atan2(east, north) / radians + 360) % 360
}

type AbsoluteSensor = EventTarget & {
  readonly quaternion: readonly number[] | null
  start(): void
  stop(): void
}

type OrientationWindow = Window & {
  AbsoluteOrientationSensor?: new (options: { frequency: number; referenceFrame: 'device' }) => AbsoluteSensor
}

const READOUT_RETRY_MS = 2000
const FOREGROUND_RETRY_MS = 750
const MAX_RETRY_GAP_MS = 8000
export type OrientationRecovery = 'quiet' | 'stop' | 'foreground'

export class PhoneOrientationFeed {
  private sensor?: AbsoluteSensor
  private lastSensorReading = -Infinity
  private listeningSince = Infinity
  private lastReadingAt = -Infinity
  private retries = 0
  private hasReadSensor = false
  private sensorState = 'off'
  private absoluteEvents = 0
  private otherEvents = 0

  constructor(private readonly received: (axes: HorizontalAxes, source: OrientationSource) => void) {}

  supported() {
    return window.isSecureContext && Boolean((window as OrientationWindow).AbsoluteOrientationSensor || window.DeviceOrientationEvent)
  }

  start() {
    this.stop()
    this.absoluteEvents = this.otherEvents = 0
    this.listen()
  }

  diagnostic() {
    return `sensor ${this.sensorState} · absolute events ${this.absoluteEvents} · other events ${this.otherEvents}`
  }

  recoverIfStale(now = performance.now(), reason: OrientationRecovery = 'quiet') {
    if (!Number.isFinite(this.listeningSince)) return false
    // An event-only source can legitimately stay quiet when the phone is still.
    if (reason === 'quiet' && this.retries > 0 && (!this.hasReadSensor || !this.sensor)) return false
    const wait = reason === 'foreground' ? FOREGROUND_RETRY_MS : reason === 'stop' ? READOUT_RETRY_MS
      : Math.min(MAX_RETRY_GAP_MS, READOUT_RETRY_MS * 2 ** Math.min(this.retries, 2))
    if (now - Math.max(this.listeningSince, this.lastReadingAt) < wait) return false
    this.unlisten()
    this.retries++
    this.listen(now)
    return true
  }

  private listen(now = performance.now()) {
    this.listeningSince = now
    window.addEventListener('deviceorientationabsolute', this.onOrientationEvent)
    window.addEventListener('deviceorientation', this.onOrientationEvent)
    const Sensor = (window as OrientationWindow).AbsoluteOrientationSensor
    this.sensorState = Sensor ? 'starting' : 'event only'
    if (!Sensor) return
    try {
      const sensor = new Sensor({ frequency: 25, referenceFrame: 'device' })
      this.sensor = sensor
      sensor.addEventListener('reading', this.onSensorReading)
      sensor.addEventListener('error', this.onSensorError)
      sensor.start()
    } catch (error) {
      this.onSensorError({ error })
    }
  }

  stop() {
    this.listeningSince = Infinity
    this.lastReadingAt = -Infinity
    this.retries = 0
    this.unlisten()
    this.sensorState = 'off'
  }

  private unlisten() {
    window.removeEventListener('deviceorientationabsolute', this.onOrientationEvent)
    window.removeEventListener('deviceorientation', this.onOrientationEvent)
    this.stopSensor()
  }

  private onOrientationEvent = (event: DeviceOrientationEvent) => {
    const axes = eventAxes(event)
    if (axes) {
      this.absoluteEvents++
      if (performance.now() - this.lastSensorReading >= 400) this.report(axes, 'event')
    } else this.otherEvents++
  }

  private onSensorReading = () => {
    const axes = quaternionAxes(this.sensor?.quaternion ?? null)
    if (!axes) return
    this.lastSensorReading = performance.now()
    this.hasReadSensor = true
    this.sensorState = 'reading'
    this.report(axes, 'sensor')
  }

  private report(axes: HorizontalAxes, source: OrientationSource) {
    this.lastReadingAt = performance.now()
    this.retries = 0
    this.received(axes, source)
  }

  private onSensorError = (event: Event | { error: unknown }) => {
    const error = 'error' in event ? event.error : undefined
    this.sensorState = error instanceof Error ? error.name : 'error'
    this.stopSensor()
  }

  private stopSensor() {
    this.lastSensorReading = -Infinity
    const sensor = this.sensor
    this.sensor = undefined
    if (!sensor) return
    sensor.removeEventListener('reading', this.onSensorReading)
    sensor.removeEventListener('error', this.onSensorError)
    sensor.stop()
  }
}
