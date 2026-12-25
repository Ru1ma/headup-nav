import { distanceBetween, headingBetween, matchRoute, navPoint, pathDistances,
  type GeoPoint, type NavigationFix, type NavigationLeg, type NavigationMode, type NavigationRequest } from './navigation.ts'

import { WalkingCourse, type Course } from './walking-course.ts'

interface NavigationHost {
  changed(): void
  trackingStopped(): void
  walkingFix?(fix: NavigationFix, at: number, course: Course | undefined, now: number): void
  fix(): Promise<NavigationFix | null>
  track(on: boolean, mode?: NavigationMode): Promise<boolean>
  plan(mode: NavigationMode, from: GeoPoint, to: GeoPoint): Promise<NavigationLeg[]>
}

const GPS_STALE_MS = 12_000
const GPS_PROBE_GAP_MS = 8_000
const OFF_ROUTE_MAX_ACCURACY = 45
export const NAV_GPS_ACCURACY = 65
export type RerouteFeedback = 'locating' | 'planning' | 'updated' | 'failed' | 'after-ride'

export function navigationFixTime(fix: NavigationFix, now: number) {
  const timestamp = fix.timestamp
  if (timestamp === undefined || timestamp === 0) return now
  if (!Number.isFinite(timestamp) || timestamp < 0) return null
  const ms = timestamp >= 1e17 ? timestamp / 1e6 : timestamp >= 1e14 ? timestamp / 1000
    : timestamp < 1e11 ? timestamp * 1000 : timestamp
  return ms < now - GPS_STALE_MS || ms > now + 5000 ? null : Math.min(now, ms)
}

export function isUsableNavigationFix(fix: NavigationFix | null, now = Date.now()) {
  return !!fix && !!navPoint(fix.latitude, fix.longitude) && navigationFixTime(fix, now) !== null &&
    (fix.accuracy === undefined || (Number.isFinite(fix.accuracy) && fix.accuracy >= 0 && fix.accuracy <= NAV_GPS_ACCURACY))
}

export class NavigationSession {
  request: NavigationRequest | null = null
  stopIndex = 0
  legIndex = 0
  legs: NavigationLeg[] = []
  totals: number[] = []
  fix: NavigationFix | null = null
  heading = 0
  headingSource: 'Phone GPS' | 'Recent walk' | 'Position track' | undefined
  private walkingCourse = new WalkingCourse()
  progress: number | null = null
  reached = false
  loading = false
  error = ''
  waitingForLocation = false
  latestAccuracy: number | undefined
  gpsAccepted = 0
  gpsRejected = 0
  gpsProbes = 0
  gpsStream: 'starting' | 'on' | 'unavailable' | 'stopping' | 'stop failed' | 'off' = 'off'
  private probing: { revision: number; promise: Promise<void> } | undefined
  private lastProbeAt = 0
  private revision = 0
  private offRouteSamples = 0
  rerouting = false
  rerouteFailed = false
  private lastRerouteAt = 0
  private rerouteWaiting = false
  private rerouteAfterRide = false
  private rerouteNotice?: { status: 'updated' | 'failed'; until: number }
  private ridePositions: number[] | undefined
  private rideMatchAt = 0
  private ridePassed = 0
  private lastFixAt = 0
  private previousFix: NavigationFix | null = null
  private tracking: Promise<boolean> = Promise.resolve(false)

  constructor(private readonly host: NavigationHost) {}
  get leg() { return this.legs[this.legIndex] }
  get isWalking() { return this.request?.mode === 'walk' || (this.request?.mode === 'transit' && this.leg?.kind === 'street') }
  get hasTransitMovement() { return this.rideMatchAt > 0 }
  get stop() { return this.request?.stops[this.stopIndex] }
  get offRoute() { return this.offRouteSamples > 0 }
  get rerouteFeedback(): RerouteFeedback | undefined {
    if (this.rerouting) return 'planning'
    if (this.rerouteWaiting) return 'locating'
    if (this.rerouteAfterRide) return 'after-ride'
    if (this.rerouteNotice && Date.now() < this.rerouteNotice.until) return this.rerouteNotice.status
  }
  get fixAgeSeconds() { return this.lastFixAt ? Math.max(0, Math.round((Date.now() - this.lastFixAt) / 1000)) : null }
  get trackingStale() { return Date.now() - this.lastFixAt >= GPS_STALE_MS }
  get nextTurn() { return this.turnAfter(this.progress ?? 0) }
  turnAfter(progress: number) {
    return this.leg?.turns.find(t => t.metres > 0 && t.metres >= progress - 7) ?? this.leg?.turns.at(-1)
  }

  private changeTracking(on: boolean) {
    const request = this.request
    this.gpsStream = on ? 'starting' : 'stopping'
    const firstAttempt = this.tracking.catch(() => false).then(() => this.host.track(on, request?.mode)).catch(() => false)
    const attempt = on ? firstAttempt : firstAttempt.then(ok => {
      if (ok || this.tracking !== change) return ok
      return Promise.resolve().then(() => this.host.track(false)).catch(() => false)
    })
    const change: Promise<boolean> = attempt.then(ok => {
      if (this.tracking !== change) return ok
      this.gpsStream = on ? (ok ? 'on' : 'unavailable') : (ok ? 'off' : 'stop failed')
      if (on) this.host.changed()
      else this.host.trackingStopped()
      return ok
    })
    this.tracking = change
    return change
  }

  start(request: NavigationRequest, stopIndex = 0) {
    this.request = request
    this.stopIndex = stopIndex
    this.fix = null
    this.previousFix = null
    this.lastFixAt = 0
    this.lastProbeAt = 0
    this.latestAccuracy = undefined
    this.gpsAccepted = 0
    this.gpsRejected = 0
    this.gpsProbes = 0
    this.heading = 0
    this.headingSource = undefined
    this.walkingCourse.reset()
    void this.changeTracking(true)
    return this.plan()
  }

  stopNavigation() {
    this.revision++
    this.rerouting = this.rerouteFailed = this.rerouteWaiting = this.rerouteAfterRide = false
    this.rerouteNotice = undefined
    this.request = null
    this.legs = []
    this.fix = null
    this.loading = false
    this.waitingForLocation = false
    this.error = ''
    this.reached = false
    if (this.gpsStream !== 'off' && this.gpsStream !== 'stopping') void this.changeTracking(false)
    this.host.changed()
  }

  advance() {
    if (!this.request) return
    if (this.reached && this.stopIndex < this.request.stops.length - 1) {
      this.stopIndex++
      void this.changeTracking(true)
      void this.plan()
    } else if (this.reached) {
      this.stopNavigation()
    } else if (this.error && !this.loading) {
      void this.changeTracking(true)
      void this.plan()
    }
  }

  async refreshLocation(force = false) {
    if (!this.request || this.reached || this.error) return
    const now = Date.now()
    const gap = this.request.mode === 'walk' || (this.offRoute && this.request.mode === 'transit') ? 3500 : GPS_PROBE_GAP_MS
    if (!force && now - Math.max(this.lastFixAt, this.lastProbeAt) < gap) return
    const revision = this.revision
    if (this.probing?.revision === revision) return this.probing.promise
    this.lastProbeAt = now
    this.gpsProbes++
    const promise = Promise.resolve().then(() => this.host.fix()).catch(() => null).then(async fix => {
      if (revision !== this.revision) return
      if (fix) await this.observe(fix)
      else this.host.changed()
    }).finally(() => {
      if (this.probing?.revision === revision) this.probing = undefined
    })
    this.probing = { revision, promise }
    return promise
  }

  private resetLeg() {
    if (this.request?.mode === 'transit') this.walkingCourse.reset()
    this.totals = pathDistances(this.leg?.shape ?? [])
    this.progress = null
    this.offRouteSamples = 0
    this.rideMatchAt = this.ridePassed = 0
    this.ridePositions = undefined
    const leg = this.leg
    const stops = leg?.ride?.stops
    if (leg && leg.shape.length >= 2 && stops) {
      const positions = stops.map(stop => matchRoute(stop, leg.shape, this.totals, null))
      if (positions.every((match, i) => match && match.distance < 140 &&
        (i === 0 || match.progress > (positions[i - 1]?.progress ?? Infinity)))) {
        this.ridePositions = positions.map(match => match!.progress)
      }
    }
  }

  private finishLeg() {
    if (this.legIndex < this.legs.length - 1) {
      this.legIndex++
      this.headingSource = undefined
      this.previousFix = this.fix
      this.resetLeg()
      if (this.rerouteAfterRide) {
        this.rerouteAfterRide = false
        const revision = this.revision
        queueMicrotask(() => { if (revision === this.revision) void this.reroute(true) })
      }
    } else {
      this.rerouteWaiting = this.rerouteAfterRide = false
      this.reached = true
      void this.changeTracking(false)
    }
  }

  private async plan() {
    const request = this.request, stop = this.stop
    if (!request || !stop) return
    const revision = ++this.revision
    this.rerouting = this.rerouteFailed = this.rerouteWaiting = this.rerouteAfterRide = false
    this.rerouteNotice = undefined
    this.lastRerouteAt = 0
    this.reached = false
    this.error = ''
    this.legs = []
    this.legIndex = 0
    this.resetLeg()
    const fix = this.fix
    if (!fix || this.trackingStale) {
      this.loading = false
      this.waitingForLocation = true
      this.host.changed()
      await this.refreshLocation(true)
      return
    }
    this.waitingForLocation = false
    this.loading = true
    this.host.changed()
    try {
      if (distanceBetween(fix, stop) <= 22) {
        this.reached = true
        void this.changeTracking(false)
      } else {
        const legs = await this.host.plan(request.mode, fix, stop)
        if (revision !== this.revision) return
        if (!legs.length) throw new Error('No route returned. Tap to retry')
        this.legs = legs
        this.resetLeg()
      }
    } catch (e) {
      if (revision === this.revision) {
        this.error = e instanceof Error && /^Timeout/.test(e.message) ? 'Route service timed out. Tap to retry'
          : e instanceof Error && !/fetch|aborted/i.test(e.message) ? e.message : 'Route request failed. Tap to retry'
        void this.changeTracking(false)
      }
    } finally {
      if (revision === this.revision) {
        this.loading = false
        this.host.changed()
      }
    }
  }

  async reroute(force = false) {
    const request = this.request, stop = this.stop, fix = this.fix, previousLeg = this.leg
    if (!request || !stop || !previousLeg || this.reached || this.loading || this.rerouting) return
    if (!force && (!this.offRoute || previousLeg.kind !== 'street')) return
    if (previousLeg.ride && this.rideStatus()?.onRide) {
      this.rerouteWaiting = false
      this.rerouteAfterRide = true
      this.host.changed()
      return
    }
    if (!fix || this.trackingStale || (fix.accuracy ?? 20) > OFF_ROUTE_MAX_ACCURACY) {
      if (force) {
        this.rerouteWaiting = true
        this.host.changed()
        void this.refreshLocation(true)
      }
      return
    }
    const now = Date.now()
    const cooldown = this.rerouteFailed ? 10_000 : request.mode === 'walk' ? 5_000 : 10_000
    if (!force && now - this.lastRerouteAt < cooldown) return
    const revision = this.revision
    this.lastRerouteAt = now
    this.rerouteWaiting = false
    this.rerouteNotice = undefined
    this.rerouting = true
    this.host.changed()
    try {
      const legs = await this.host.plan(request.mode, fix, stop)
      if (revision !== this.revision || this.leg !== previousLeg || this.reached || (!force && !this.offRoute)) return
      if (!legs.length) throw new Error('No route returned')
      this.legs = legs
      this.legIndex = 0
      this.rerouteFailed = false
      this.resetLeg()
      this.rerouteNotice = { status: 'updated', until: Date.now() + 5000 }
    } catch {
      if (revision === this.revision && this.leg === previousLeg && !this.reached && (force || this.offRoute)) {
        this.rerouteFailed = true
        this.rerouteNotice = { status: 'failed', until: Date.now() + 8000 }
      }
    } finally {
      if (revision === this.revision) {
        this.rerouting = false
        this.host.changed()
      }
    }
  }

  rideStatus(now = Date.now()) {
    const ride = this.leg?.ride
    if (!ride) return null
    const livePosition = !!this.ridePositions && this.rideMatchAt > 0 && now - this.rideMatchAt < GPS_STALE_MS
    const onRide = this.rideMatchAt > 0 || now >= ride.depart + 15_000
    const stops = ride.stops
    if (!onRide || !stops || stops.length < 2) return { onRide, livePosition }
    let passed = this.ridePassed
    if (!livePosition) {
      if (!stops.slice(1, -1).every(stop => stop.time !== undefined)) return { onRide, livePosition }
      for (let i = 1; i < stops.length - 1; i++) {
        if (stops[i].time! <= now) passed = Math.max(i, passed)
      }
    }
    return {
      onRide, livePosition, remaining: stops.length - 1 - passed,
      previous: stops[passed], next: stops[passed + 1],
    }
  }

  private observeRide(fix: NavigationFix, now: number, at: number) {
    const leg = this.leg!, ride = leg.ride!
    const destination = ride.stops?.at(-1) ?? leg.shape.at(-1)
    const maximumDistance = Math.max(65, (fix.accuracy ?? 25) * 1.35)
    let match = matchRoute(fix, leg.shape, this.totals, this.progress)
    if (this.progress !== null && (!match || match.distance > maximumDistance)) {
      match = matchRoute(fix, leg.shape, this.totals, null)
    }
    if (match && match.distance <= maximumDistance && now >= ride.depart - 60_000) {
      this.progress = Math.max(this.progress ?? 0, match.progress)
      if (this.progress >= 30) this.rideMatchAt = at
      const positions = this.ridePositions
      if (positions) {
        while (this.ridePassed + 1 < positions.length - 1 && positions[this.ridePassed + 1] <= this.progress + 15) {
          this.ridePassed++
        }
      }
    }
    if (destination && distanceBetween(fix, destination) < 65 &&
        (now >= ride.arrive - 45_000 || this.rideMatchAt > 0 && this.progress! >= (this.totals.at(-1) ?? 0) - 55)) {
      this.finishLeg()
    }
  }

  observe(fix: NavigationFix) {
    if (!this.request || this.reached || this.error) return
    const now = Date.now()
    const at = navigationFixTime(fix, now)
    if (Number.isFinite(fix.accuracy) && fix.accuracy! >= 0) this.latestAccuracy = fix.accuracy
    if (at === null || at < this.lastFixAt || !isUsableNavigationFix(fix, now)) {
      this.gpsRejected++
      this.host.changed()
      return
    }
    const newFix = at > this.lastFixAt
    this.gpsAccepted++
    if (newFix) {
      if (this.isWalking) {
        const course = this.walkingCourse.observe(fix, at)
        this.host.walkingFix?.(fix, at, course, now)
        if (course) {
          this.heading = course.bearing
          this.headingSource = course.source
        }
      } else if (Number.isFinite(fix.speed) && fix.speed! >= 0.55 &&
          typeof fix.heading === 'number' && Number.isFinite(fix.heading) && fix.heading >= 0 && fix.heading < 360) {
        this.heading = fix.heading
        this.headingSource = 'Phone GPS'
      } else if (!(Number.isFinite(fix.speed) && fix.speed! >= 0 && fix.speed! < 0.55) &&
          this.previousFix && distanceBetween(this.previousFix, fix) >= Math.max(8, fix.accuracy ?? 0)) {
        this.heading = (headingBetween(this.previousFix, fix) + 360) % 360
        this.headingSource = 'Position track'
      }
      if (!this.previousFix || (this.request.mode !== 'walk' &&
          distanceBetween(this.previousFix, fix) >= Math.max(18, fix.accuracy ?? 0, this.previousFix.accuracy ?? 0))) this.previousFix = fix
    }
    this.fix = fix
    this.lastFixAt = at
    if (this.waitingForLocation) return this.plan()
    if (newFix && this.rerouteWaiting && (fix.accuracy ?? 20) <= OFF_ROUTE_MAX_ACCURACY) {
      void this.reroute(true)
    }
    const leg = this.leg
    if (!leg || this.loading) return
    if (leg.ride) {
      this.observeRide(fix, now, at)
    } else {
      const walking = this.request.mode !== 'drive'
      const accuracy = fix.accuracy ?? 20
      if (this.request.mode === 'walk' && (!newFix || accuracy > OFF_ROUTE_MAX_ACCURACY)) {
        if (newFix && this.offRouteSamples === 1) this.offRouteSamples = 0
        this.host.changed()
        return
      }
      const tolerance = walking ? Math.max(18, accuracy * 1.2) : Math.max(35, accuracy * 1.5)
      const match = matchRoute(fix, leg.shape, this.totals, this.progress)
      const destination = leg.shape.at(-1)
      if (match && match.distance < tolerance) {
        this.offRouteSamples = 0
        this.rerouteFailed = false
        this.progress = Math.max(this.progress ?? 0, match.progress)
        if (destination && distanceBetween(fix, destination) < 26 && this.totals.at(-1)! - this.progress < 32) this.finishLeg()
      } else if (newFix) {
        this.offRouteSamples++
        if (this.offRouteSamples >= (walking ? 2 : 3) && accuracy <= OFF_ROUTE_MAX_ACCURACY) void this.reroute()
      }
    }
    this.host.changed()
  }

  advanceRide() {
    if (this.leg?.kind === 'ride' && this.leg.ride && Date.now() >= this.leg.ride.arrive - 60_000) {
      this.finishLeg()
      this.host.changed()
    }
  }
}
