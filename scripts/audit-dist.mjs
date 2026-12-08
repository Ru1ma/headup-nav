// Refuses to pack if the build contains personal infrastructure, secrets or dev-only code.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const files = []
const walk = dir => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); e.isDirectory() ? walk(p) : files.push(p) } }
walk(fileURLToPath(new URL('../dist/', import.meta.url)))
const banned = [
  [/__GIST_ID__|api\.github\.com\/gists|gist\.json/i, 'private gist'],
  [/ntfy\.sh|g2dash-nav|navigation-push|pairing/i, 'Claw push / pairing'],
  [/127\.0\.0\.1:18890|18890|openclaw|ocuclaw|claw-inbox/i, 'personal PC server / Claw'],
  [/alpaca|rss2json|allorigins|open-meteo/i, 'G2 Dash boards'],
  [/demo-command|dev-harness|HARNESS_DONE/i, 'dev harness'],
  [/ghp_[A-Za-z0-9]{20,}|github_pat_|sk-[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY/, 'secret-like token'],
  [/[A-Za-z0-9._%+-]+@(gmail|outlook|hotmail|qq|163)\.com/i, 'personal email'],
  [/[A-Za-z]:\\(Users|GIT_PROJECT)\\/i, 'local Windows path'],
]
// Personal names, emails or machine names to block go in audit.local.txt (one regex per line, not committed).
try {
  const local = fs.readFileSync(new URL('../audit.local.txt', import.meta.url), 'utf8')
  for (const line of local.split('\n').map(l => l.trim())) {
    if (line && !line.startsWith('#')) banned.push([new RegExp(line, 'i'), 'local blocklist'])
  }
} catch { /* optional */ }
let failed = false
for (const file of files) {
  const text = fs.readFileSync(file, 'utf8')
  for (const [pattern, label] of banned) {
    const m = text.match(pattern)
    if (m) { failed = true; console.error(`FAIL ${label}: ${path.basename(file)} contains "${m[0].slice(0, 40)}"`) }
  }
}
if (failed) process.exit(1)
console.log(`dist audit ok: ${files.length} files, no personal infrastructure, secrets or dev code`)
