import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { VERSION, APP_NAME } from '../src/app-info.ts'

test('app.json and the code agree on name and version', () => {
  const app = JSON.parse(readFileSync(new URL('../app.json', import.meta.url), 'utf8'))
  assert.equal(app.version, VERSION)
  assert.equal(app.name, APP_NAME)
  const hosts = app.permissions.find((p: any) => p.name === 'network').whitelist.map((u: string) => new URL(u).host).sort()
  for (const api of ['api.transitous.org', 'photon.komoot.io', 'tiles.openfreemap.org', 'valhalla1.openstreetmap.de']) {
    assert.ok(hosts.includes(api), `${api} missing from whitelist`)
  }
})

test('every URL host referenced by the app is whitelisted (Even Hub review rule)', () => {
  const app = JSON.parse(readFileSync(new URL('../app.json', import.meta.url), 'utf8'))
  const allowed = new Set(app.permissions.find((p: any) => p.name === 'network').whitelist.map((u: string) => new URL(u).host))
  const files = ['../index.html', ...readdirSync(new URL('../src/', import.meta.url)).filter(f => f.endsWith('.ts')).map(f => `../src/${f}`)]
  const missing = new Set<string>()
  for (const f of files) {
    const text = readFileSync(new URL(f, import.meta.url), 'utf8')
    for (const m of text.matchAll(/https?:\/\/([a-z0-9.-]+\.[a-z]{2,})/gi)) if (!allowed.has(m[1].toLowerCase())) missing.add(`${m[1]} (${f})`)
  }
  assert.deepEqual([...missing], [])
})
