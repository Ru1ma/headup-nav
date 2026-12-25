import { test } from 'node:test'
import assert from 'node:assert/strict'
import { alightSoon, walkLeadMetres, type LeadInput } from '../src/navigation-assist.ts'
import type { NavigationRide } from '../src/navigation.ts'

const now = 1_800_000_000_000
const walking = (over: Partial<LeadInput> = {}, speed = 1.4, ageMs = 1000): LeadInput => ({
  fix: { latitude: 52.08, longitude: 4.32, accuracy: 8, speed, timestamp: now - ageMs },
  fixAt: now - ageMs, progress: 200, total: 1000, walking: true, offRoute: false, riding: false, sendMs: 900, now, ...over,
})

test('walking lead is speed x (fix age + map send time)', () => {
  assert.ok(Math.abs(walkLeadMetres(walking()) - 1.4 * 1.9) < 1e-9)
})

test('walking lead is capped at 3 s and 12 m and never passes the end of the leg', () => {
  assert.equal(walkLeadMetres(walking({ sendMs: 2500 }, 3.4, 2500)), 3.4 * 3, 'time capped at 3 s')
  assert.ok(walkLeadMetres(walking({ sendMs: 3000 }, 3.5, 3000)) <= 12)
  assert.equal(walkLeadMetres(walking({ progress: 995 }, 3.0, 2000)), 5, 'stops at the end of the leg')
  for (let speed = 0.5; speed <= 3.5; speed += 0.25) for (const age of [0, 1000, 5000, 11_000]) {
    assert.ok(walkLeadMetres(walking({ sendMs: 3000 }, speed, age)) <= 12)
  }
})

test('no lead when standing, too fast, off route, riding, driving or unmatched', () => {
  assert.equal(walkLeadMetres(walking({}, 0)), 0)
  assert.equal(walkLeadMetres(walking({}, 0.4)), 0)
  assert.equal(walkLeadMetres(walking({}, 4.2)), 0)
  assert.equal(walkLeadMetres(walking({ offRoute: true })), 0)
  assert.equal(walkLeadMetres(walking({ riding: true })), 0)
  assert.equal(walkLeadMetres(walking({ walking: false })), 0)
  assert.equal(walkLeadMetres(walking({ progress: null })), 0)
  assert.equal(walkLeadMetres(walking({ fix: null })), 0)
})

const ride: NavigationRide = { line: 'Tram 1', from: 'Den Haag Centraal', to: 'Kurhaus', platform: 'A',
  depart: now - 600_000, arrive: now + 300_000, realTime: true }

test('alight alert only after the second-to-last stop is passed', () => {
  assert.equal(alightSoon(ride, { onRide: true, remaining: 3 }, false, now), false)
  assert.equal(alightSoon(ride, { onRide: true, remaining: 2 }, false, now), false, 'not before the second-to-last stop')
  assert.equal(alightSoon(ride, { onRide: true, remaining: 1 }, false, now), true, 'one stop left')
  assert.equal(alightSoon(ride, { onRide: false, remaining: 1 }, false, now), false, 'not before boarding')
  assert.equal(alightSoon(ride, { onRide: true, remaining: 1 }, true, now), false, 'not after arriving')
  assert.equal(alightSoon(undefined, { onRide: true, remaining: 1 }, false, now), false)
})

test('without stop data the alert comes 90 s before arrival', () => {
  assert.equal(alightSoon(ride, { onRide: true }, false, ride.arrive - 91_000), false)
  assert.equal(alightSoon(ride, { onRide: true }, false, ride.arrive - 90_000), true)
  assert.equal(alightSoon(ride, { onRide: true }, false, ride.arrive - 10_000), true)
})
