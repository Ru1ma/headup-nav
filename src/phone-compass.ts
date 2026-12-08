import { distanceBetween, type NavigationFix } from './navigation.ts'
import { type Course } from './walking-course.ts'
import { preferredAxis, type HorizontalAxes } from './phone-orientation.ts'

const radians = Math.PI / 180
const wrap = (angle: number) => (angle % 360 + 360) % 360
const delta = (from: number, to: number) => wrap(to - from + 180) - 180
const FIX_TIMEOUT = 5000
const ORIENTATION_TIMEOUT = 8000
const WALKING_FRESH_MS = 3000
const MIN_HORIZONTAL = 0.45
const MOTION_GAP_MS = 600
const QUIET_MOTION_MS = 1500
const PHONE_TURN_MS = 2200
const PHONE_TURN_DEG = 50

type Axis = 'top' | 'screen'
type FixSample = { fix: NavigationFix; at: number }
type PhonePriority = 'stillness' | 'phone turn' | 'phone pickup'

export class PhoneCompass {
  private axis?: Axis
  private sample?: { angle: number; at: number; axis: Axis }
  private offset?: number
  private calibration?: { first: number; at: number; count: number; angle: number }
  private conflicts = 0
  private previous?: FixSample
  private courseBearing?: number
  private pose?: { axis: Axis; angle: number; tilt: number; at: number }
  private phoneHold?: { reason: PhonePriority; anchor?: FixSample }
  private movementAt = -Infinity
  private motionAt = -Infinity
  private motionStartedAt = -Infinity
  private stepAt = -Infinity
  private lastImpactAt = -Infinity
  private impactInterval?: number
  private aboveImpact = false

  get calibrated() { return this.offset !== undefined }
  get walkingUntil() { return this.movementAt + WALKING_FRESH_MS }
  get phonePriority() { return this.phoneHold?.reason }

  reset() {
    this.resetCalibration()
    this.pause()
  }

  pause() {
    this.clearSample()
    this.previous = undefined
    this.courseBearing = undefined
    this.phoneHold = undefined
    this.movementAt = -Infinity
    this.clearMotion()
  }

  resetCalibration() {
    this.axis = undefined
    this.offset = undefined
    this.clearSample()
    this.conflicts = 0
  }

  clearSample() {
    this.sample = undefined
    this.calibration = undefined
    this.pose = undefined
  }

  hasSample(now: number) {
    return !!this.sample && now - this.sample.at <= ORIENTATION_TIMEOUT
  }

  clearMotion() {
    this.motionAt = this.motionStartedAt = this.stepAt = this.lastImpactAt = -Infinity
    this.impactInterval = undefined
    this.aboveImpact = false
  }

  motionState(now: number) {
    if (now - this.motionAt > MOTION_GAP_MS) return 'unavailable'
    if (now - this.stepAt < QUIET_MOTION_MS) return 'walking'
    return now - this.motionStartedAt >= QUIET_MOTION_MS ? 'still' : 'unsettled'
  }

  private prefersPhone(now: number) {
    const motion = this.motionState(now)
    return motion !== 'walking' && (motion === 'still' || !!this.phoneHold || now >= this.walkingUntil)
  }

  private holdPhone(reason: PhonePriority, now: number) {
    const anchor = this.phoneHold?.anchor ?? this.previous
    this.phoneHold = { reason, anchor: anchor && now - anchor.at <= FIX_TIMEOUT ? anchor : undefined }
  }

  private observePose(axes: HorizontalAxes, now: number) {
    const axis = preferredAxis(axes)
    const [east, north] = axes[axis]
    const angle = wrap(Math.atan2(east, north) / radians)
    const tilt = Math.hypot(...axes.screen)
    const last = this.pose
    const motion = this.motionState(now)
    if (!last || motion === 'walking' || now - last.at > PHONE_TURN_MS) {
      this.pose = { axis, angle, tilt, at: now }
      return
    }
    const turn = last.axis === axis ? Math.abs(delta(last.angle, angle)) : 0
    const pickup = last.axis !== axis && Math.abs(tilt - last.tilt) >= 0.30
    const course = this.courseBearing
    const facing = angle + (axis === this.axis ? this.offset ?? 0 : 0)
    // A large deliberate rotation can be observed even when WebView provides no acceleration stream.
    const disagreesWithCourse = turn >= PHONE_TURN_DEG && course !== undefined && Math.abs(delta(course, facing)) >= PHONE_TURN_DEG
    if (pickup || turn >= PHONE_TURN_DEG) {
      if ((this.phoneHold || now < this.walkingUntil) && (pickup || disagreesWithCourse)) {
        this.holdPhone(pickup ? 'phone pickup' : 'phone turn', now)
      }
      this.pose = { axis, angle, tilt, at: now }
    } else if (turn < 12 && last.axis === axis && Math.abs(tilt - last.tilt) < 0.12 && now - last.at >= 700) {
      this.pose = { axis, angle, tilt, at: now }
    }
  }

  observeMotion(magnitude: number, now: number) {
    const previous = this.motionState(now)
    const priority = this.phonePriority
    if (previous === 'unavailable') {
      this.clearMotion()
      this.motionStartedAt = now
    }
    this.motionAt = now
    const impact = magnitude >= 1.2
    if (impact && !this.aboveImpact) {
      const interval = now - this.lastImpactAt
      if (interval >= 250) {
        // A pickup or a turn can cause two impacts. Require a sustained step cadence.
        if (interval <= 950 && this.impactInterval !== undefined && Math.abs(interval - this.impactInterval) <= 210) this.stepAt = now
        this.impactInterval = interval <= 950 ? interval : undefined
        this.lastImpactAt = now
      }
    }
    this.aboveImpact = impact
    const current = this.motionState(now)
    if (current === 'walking') this.phoneHold = undefined
    else if (current === 'still' && !this.phoneHold) this.holdPhone('stillness', now)
    return current !== previous || priority !== this.phonePriority
  }

  observeOrientation(axes: HorizontalAxes, now: number) {
    this.observePose(axes, now)
    const pocketAxis = this.calibrated && this.phonePriority !== 'phone pickup' ? this.axis : undefined
    const axis = pocketAxis && Math.hypot(...axes[pocketAxis]) >= MIN_HORIZONTAL ? pocketAxis : preferredAxis(axes)
    if (axis !== this.sample?.axis) {
      this.sample = undefined
      this.calibration = undefined
    }
    const previous = this.sample
    const [east, north] = axes[axis]
    if (Math.hypot(east, north) < MIN_HORIZONTAL) {
      this.clearSample()
      return false
    }
    const raw = wrap(Math.atan2(east, north) / radians)
    const change = previous ? delta(previous.angle, raw) : 0
    const elapsed = previous ? now - previous.at : Infinity
    const turningInPlace = this.prefersPhone(now) && Math.abs(change) >= 15
    const smoothing = turningInPlace || elapsed >= 350 ? 1 : Math.min(0.8, Math.max(0.18, elapsed / 100))
    const angle = previous ? wrap(previous.angle + smoothing * change) : raw
    if (!this.calibrated) this.axis = axis
    this.sample = { angle, at: now, axis }
    return true
  }

  observeFix(fix: NavigationFix, at: number, course: Course | undefined, now: number) {
    const previous = this.previous
    if (now - at > FIX_TIMEOUT) return
    const spacing = previous ? at - previous.at : 0
    this.previous = { fix, at }
    const speed = Number.isFinite(fix.speed) && fix.speed! >= 0 ? fix.speed : undefined
    const accurate = (fix.accuracy ?? 12) <= 18
    const hasSpacing = previous !== undefined && spacing >= 500 && spacing <= 3000 &&
      (previous.fix.accuracy ?? 12) <= 18
    const metres = hasSpacing ? distanceBetween(previous.fix, fix) : Infinity
    if (course) {
      this.movementAt = at
      this.courseBearing = course.bearing
      if (this.phoneHold && this.motionState(now) === 'unavailable') {
        const anchor = this.phoneHold.anchor ??= { fix, at }
        const movement = Math.max(6, (anchor.fix.accuracy ?? 12) * 1.15, (fix.accuracy ?? 12) * 1.15)
        if (at - anchor.at >= 1800 && distanceBetween(anchor.fix, fix) >= movement) this.phoneHold = undefined
      }
    } else if (accurate && (speed === undefined ? metres <= 0.6 : speed <= 0.35)) {
      this.movementAt = -Infinity
    }

    const sample = this.sample
    if (course?.source !== 'Recent walk' || this.motionState(now) === 'still' || this.phoneHold || !sample ||
        sample.axis !== this.axis || now - sample.at > 3500) {
      this.calibration = undefined
      this.conflicts = 0
      return
    }
    const angle = delta(sample.angle, course.bearing)
    if (this.offset !== undefined) {
      this.conflicts = Math.abs(delta(this.offset, angle)) > 50 ? this.conflicts + 1 : 0
      if (this.conflicts >= 3) this.resetCalibration()
      return
    }
    const candidate = this.calibration
    if (!candidate || at - candidate.at > 3000 || Math.abs(delta(candidate.angle, angle)) > 18) {
      this.calibration = { first: at, at, angle, count: 1 }
      return
    }
    candidate.at = at
    candidate.count++
    candidate.angle += delta(candidate.angle, angle) / candidate.count
    if (candidate.count >= 3 && at - candidate.first >= 1400) this.offset = candidate.angle
  }

  reading(now: number, gpsCourse: number) {
    if (!this.sample || !this.hasSample(now)) return
    const offset = this.sample.axis === this.axis ? this.offset : undefined
    const facing = wrap(this.sample.angle + (offset ?? 0))
    if (this.prefersPhone(now)) {
      return { bearing: facing, source: offset !== undefined ? 'Phone compass' : 'Phone compass (uncalibrated)' }
    }
    if (offset === undefined) return
    const correction = delta(gpsCourse, facing)
    if (Math.abs(correction) <= 28) {
      return { bearing: wrap(gpsCourse + correction * 0.30), source: 'GPS + phone compass' }
    }
  }
}
