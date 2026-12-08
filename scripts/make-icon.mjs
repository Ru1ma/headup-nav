// Builds assets/icon.png to the Even Hub icon rules: 24x24 PNG, every pixel transparent or opaque #F4F4F4,
// lit pixels in raster-aligned 2x2 blocks. Drawn on a 12x12 grid: a heading-up navigation chevron over a route line.
import fs from 'node:fs'
import zlib from 'node:zlib'
const grid = [
  '.....##.....',
  '....####....',
  '....####....',
  '...######...',
  '...######...',
  '..########..',
  '..###..###..',
  '.###....###.',
  '.##......##.',
  '............',
  '.....##.....',
  '.....##.....',
]
const size = 24
const raw = Buffer.alloc(size * (size * 4 + 1))
for (let y = 0; y < size; y++) {
  raw[y * (size * 4 + 1)] = 0
  for (let x = 0; x < size; x++) {
    const lit = grid[y >> 1][x >> 1] === '#'
    const o = y * (size * 4 + 1) + 1 + x * 4
    if (lit) { raw[o] = 0xF4; raw[o + 1] = 0xF4; raw[o + 2] = 0xF4; raw[o + 3] = 0xFF }
  }
}
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
const crc = buf => { let c = 0xFFFFFFFF; for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0 }
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const body = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(body)); return Buffer.concat([len, body, c]) }
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6
const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
fs.mkdirSync(new URL('../assets/', import.meta.url), { recursive: true })
fs.writeFileSync(new URL('../assets/icon.png', import.meta.url), png)
// Self-check of the 2x2 block rule on the pixel grid.
const lit = (x, y) => grid[y >> 1]?.[x >> 1] === '#'
const used = new Set()
for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
  if (!lit(x, y) || used.has(x + ',' + y)) continue
  if (x === size - 1 || y === size - 1 || !lit(x + 1, y) || !lit(x, y + 1) || !lit(x + 1, y + 1)) throw Error('Block rule fails at ' + x + ',' + y)
  for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) used.add((x + dx) + ',' + (y + dy))
}
console.log('assets/icon.png', png.length, 'bytes, rules ok')
