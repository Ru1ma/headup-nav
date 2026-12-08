import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { VERSION, APP_NAME } from '../src/app-info.ts'

test('app.json and the code agree on name and version', () => {
  const app = JSON.parse(readFileSync(new URL('../app.json', import.meta.url), 'utf8'))
  assert.equal(app.version, VERSION)
  assert.equal(app.name, APP_NAME)
  const hosts = app.permissions.find((p: any) => p.name === 'network').whitelist.map((u: string) => new URL(u).host).sort()
  assert.deepEqual(hosts, ['api.transitous.org', 'photon.komoot.io', 'tiles.openfreemap.org', 'valhalla1.openstreetmap.de'])
})
