import type { NavigationFix, NavigationRide } from './navigation.ts'

/** Walking speeds (m/s) for which the map is drawn ahead of the last GPS fix. */
export const LEAD_MIN_SPEED = 0.5
export const LEAD_MAX_SPEED = 3.5
export const LEAD_MAX_SECONDS = 3
export const LEAD_MAX_METRES = 12

export interface LeadInput {
  fix: NavigationFix | null
  /** Metres along the current leg from the last GPS match, or null when not matched. */
  progress: number | null
  /** Total length of the current leg in metres. */
  total: number
  walking: boolean
  offRoute: boolean
  riding: boolean
  /** When the fix was taken (ms, from navigationFixTime), or null if unknown. */
  fixAt: number | null
  /** Smoothed time a map frame takes to reach the glasses, in ms. */
  sendMs: number
  now: number
}

/**
 * Each map frame reaches the glasses one GPS interval plus one Bluetooth image send late. While walking on the
 * route, the map, turn distance and next turn use a position this many metres ahead of the last fix:
 * speed × (fix age + send time), at most 3 s and 12 m, never past the end of the leg. Arrival, off-route and
 * rerouting keep using the real GPS position.
 */
export function walkLeadMetres(input: LeadInput) {
  const { fix, progress, total, now } = input
  if (!fix || progress === null || !input.walking || input.offRoute || input.riding) return 0
  const speed = fix.speed
  if (typeof speed !== 'number' || !Number.isFinite(speed) || speed < LEAD_MIN_SPEED || speed > LEAD_MAX_SPEED) return 0
  const at = input.fixAt ?? now
  const seconds = Math.min(LEAD_MAX_SECONDS, Math.max(0, now - at + input.sendMs) / 1000)
  return Math.max(0, Math.min(LEAD_MAX_METRES, speed * seconds, total - progress))
}

/** Next smoothed map send time from the last one and a new measurement (ms). */
export function smoothSendMs(previous: number, elapsed: number) {
  return Math.min(3000, Math.max(150, previous * 0.7 + elapsed * 0.3))
}

export const ALIGHT_WARNING_MS = 90_000

/**
 * Get-off alert: true once the stop before the exit has been passed (one stop left), or, when the ride has
 * no usable stop data, from 90 s before the scheduled arrival.
 */
export function alightSoon(ride: NavigationRide | undefined, status: { onRide: boolean; remaining?: number } | null,
  reached: boolean, now: number) {
  if (!ride || !status?.onRide || reached) return false
  return status.remaining !== undefined ? status.remaining <= 1 : now >= ride.arrive - ALIGHT_WARNING_MS
}
