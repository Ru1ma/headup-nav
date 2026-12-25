// Takes simulator screenshots of fixed demo states (dev server + start-sim.ps1 must be running).
// Usage: node scripts/capture.mjs [scene ...]   Output: shots/<scene>.png
import fs from 'node:fs/promises'
const base = 'http://127.0.0.1:' + (process.env.SIM_AUTOMATION_PORT || 9899)
const pause = ms => new Promise(r => setTimeout(r, ms))
const command = new URL('../public/demo-command.json', import.meta.url)
const out = new URL('../shots/', import.meta.url)
await fs.mkdir(out, { recursive: true })

// Synthetic demo places (public landmarks in The Hague), never real personal addresses.
const book = {
  home: { name: 'Home', detail: 'Demo · Plein, Den Haag', latitude: 52.0797, longitude: 4.3129 },
  work: { name: 'Work', detail: 'Demo · Beatrixkwartier', latitude: 52.0861, longitude: 4.3241 },
  favourites: [{ name: 'Kurhaus, Scheveningen', latitude: 52.1125, longitude: 4.2843 }, { name: 'Mauritshuis', latitude: 52.0804, longitude: 4.3143 }],
  recents: [{ name: 'Den Haag Centraal', latitude: 52.0809, longitude: 4.3240 }, { name: 'Peace Palace', latitude: 52.0866, longitude: 4.2955 }],
}
const scenes = {
  home: [{ op: 'home' }, { op: 'book', book }, { op: 'wait', ms: 600 }, { op: 'capture', name: 'home' }, { op: 'webview', name: 'phone' }],
  walk: [{ op: 'demo', mode: 'walk' }, { op: 'wait', ms: 5000 }, { op: 'skip', metres: 1900 }, { op: 'wait', ms: 6000 }, { op: 'pause', on: true }, { op: 'wait', ms: 3000 }, { op: 'capture', name: 'walk' },
    { op: 'gesture', g: 'click' }, { op: 'wait', ms: 1500 }, { op: 'capture', name: 'walk-stops' }, { op: 'pause', on: false }, { op: 'home' }],
  transit: [{ op: 'demo', mode: 'transit' }, { op: 'wait', ms: 9000 }, { op: 'pause', on: true }, { op: 'wait', ms: 2500 }, { op: 'capture', name: 'transit-walk' },
    { op: 'pause', on: false }, { op: 'until', text: 'ride' }, { op: 'wait', ms: 15000 }, { op: 'pause', on: true }, { op: 'wait', ms: 2500 }, { op: 'capture', name: 'transit-ride' },
    { op: 'panel', panel: 'steps' }, { op: 'wait', ms: 1500 }, { op: 'capture', name: 'transit-steps' }, { op: 'pause', on: false }, { op: 'home' }],
  alight: [{ op: 'demo', mode: 'transit' }, { op: 'until', text: 'ride' }, { op: 'until', text: 'alight' }, { op: 'wait', ms: 2000 }, { op: 'pause', on: true },
    { op: 'wait', ms: 2500 }, { op: 'capture', name: 'transit-alight' }, { op: 'pause', on: false }, { op: 'home' }],
  nogps: [{ op: 'go', mode: 'walk' }, { op: 'wait', ms: 14000 }, { op: 'capture', name: 'no-gps' }, { op: 'home' }],
  drive: [{ op: 'demo', mode: 'drive' }, { op: 'wait', ms: 4000 }, { op: 'skip', metres: 1400 }, { op: 'wait', ms: 5000 }, { op: 'pause', on: true }, { op: 'wait', ms: 3000 }, { op: 'capture', name: 'drive' }, { op: 'pause', on: false }, { op: 'home' }],
}

async function run(name) {
  const nonce = name + '-' + Date.now()
  const before = await fetch(base + '/api/console').then(r => r.json())
  let since = Math.max(0, ...(before.entries || []).map(e => e.id || 0))
  await fs.writeFile(command, JSON.stringify({ nonce, steps: scenes[name] }))
  const deadline = Date.now() + 240_000
  while (Date.now() < deadline) {
    const data = await fetch(base + '/api/console?since_id=' + since).then(r => r.json())
    for (const e of data.entries || []) {
      since = Math.max(since, e.id || 0)
      const shot = e.message?.match(/^CAPTURE (\S+)$/)
      if (shot) {
        const response = await fetch(base + '/api/screenshot/glasses')
        await fs.writeFile(new URL(shot[1] + '.png', out), Buffer.from(await response.arrayBuffer()))
        console.log('captured', shot[1])
      }
      const phone = e.message?.match(/^WEBVIEW (\S+)$/)
      if (phone) {
        const response = await fetch(base + '/api/screenshot/webview')
        await fs.writeFile(new URL(phone[1] + '.png', out), Buffer.from(await response.arrayBuffer()))
        console.log('captured', phone[1])
      }
      if (e.message === 'HARNESS_DONE ' + nonce) return
    }
    await pause(150)
  }
  throw Error('Timed out: ' + name)
}
try {
  for (const name of process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(scenes)) await run(name)
} finally { await fs.rm(command, { force: true }) }
