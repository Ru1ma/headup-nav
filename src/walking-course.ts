import { distanceBetween, headingBetween, type NavigationFix } from './navigation.ts'

export const bearingDifference = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180)
const normalize = (degrees: number) => (degrees + 360) % 360
const validCourse = (degrees: unknown): degrees is number => typeof degrees === 'number' &&
  Number.isFinite(degrees) && degrees >= 0 && degrees < 360
const maximumSegmentAge = 3000
const maximumTrackAge = 4500

interface FixSample { fix: NavigationFix; at: number }
interface Segment { from: FixSample; to: FixSample; bearing: number }
export interface Course { bearing: number; source: 'Phone GPS' | 'Recent walk' }

export class WalkingCourse {
  private last: FixSample | undefined
  private track: Segment[] = []

  reset() {
    this.last = undefined
    this.track = []
  }

  observe(fix: NavigationFix, at: number): Course | undefined {
    const previous = this.last
    if (previous && at <= previous.at) return
    const current = { fix, at }
    this.last = current
    const speed = Number.isFinite(fix.speed) && fix.speed! >= 0 ? fix.speed : undefined
    const time = previous ? at - previous.at : 0
    const distance = previous && time <= maximumSegmentAge ? distanceBetween(previous.fix, fix) : 0
    const accuracy = Math.max(previous?.fix.accuracy ?? 12, fix.accuracy ?? 12)
    const trackSpeed = time > 0 ? distance * 1000 / time : 0

    let segment: Segment | undefined
    if (previous && time >= 350 && time <= maximumSegmentAge && distance >= 0.65 &&
        trackSpeed >= 0.45 && trackSpeed <= 4.5 && accuracy <= 18 && (speed === undefined || speed >= 0.4)) {
      segment = { from: previous, to: current, bearing: normalize(headingBetween(previous.fix, fix)) }
    }
    if (!segment) this.track = []
    else {
      if (this.track.length && bearingDifference(this.track.at(-1)!.bearing, segment.bearing) > 55) this.track = []
      this.track = this.track.filter(part => at - part.from.at <= maximumTrackAge)
      this.track.push(segment)
      const start = this.track[0].from.fix
      if (this.track.length >= 2 &&
          distanceBetween(start, fix) >= Math.max(2.3, Math.max(start.accuracy ?? 12, accuracy) * 0.30)) {
        return { bearing: normalize(headingBetween(start, fix)), source: 'Recent walk' }
      }
    }

    if (validCourse(fix.heading) && accuracy <= 18 && speed !== undefined && speed >= 0.55 &&
        (!previous || (segment && this.track.length >= 2 && bearingDifference(fix.heading, segment.bearing) <= 55))) {
      return { bearing: fix.heading, source: 'Phone GPS' }
    }
  }
}
