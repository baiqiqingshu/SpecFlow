import {writeFileSync} from 'node:fs'
import {deflateSync} from 'node:zlib'
import {join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
const PATH = 'M21 8H12a3.5 3.5 0 0 0 0 7h6a3.5 3.5 0 0 1 0 7H9'
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="30" height="30" viewBox="0 0 30 30"><defs><linearGradient id="g" gradientUnits="userSpaceOnUse" x1="1.41" y1="-1.19" x2="28.59" y2="31.19"><stop offset="0" stop-color="#60a5fa"/><stop offset=".55" stop-color="#2563eb"/><stop offset="1" stop-color="#1e40af"/></linearGradient></defs><rect width="30" height="30" rx="9" fill="url(#g)"/><path d="${PATH}" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/></svg>\n`
writeFileSync(join(root, 'launcher', 'icon.svg'), svg)
writeFileSync(join(root, 'web', 'favicon.svg'), svg)

const pts = [[21, 8], [12, 8]]
for (let i = 1; i <= 32; i++) { const a = -Math.PI / 2 - Math.PI * i / 32; pts.push([12 + 3.5 * Math.cos(a), 11.5 + 3.5 * Math.sin(a)]) }
pts.push([18, 15])
for (let i = 1; i <= 32; i++) { const a = -Math.PI / 2 + Math.PI * i / 32; pts.push([18 + 3.5 * Math.cos(a), 18.5 + 3.5 * Math.sin(a)]) }
pts.push([9, 22])
const segs = pts.slice(1).map((p, i) => [...pts[i], ...p])
const distSeg = (x, y, [ax, ay, bx, by]) => {
  const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)))
  return Math.hypot(x - ax - t * dx, y - ay - t * dy)
}
const stops = [[0, [0x60, 0xa5, 0xfa]], [.55, [0x25, 0x63, 0xeb]], [1, [0x1e, 0x40, 0xaf]]]
const grad = t => {
  t = Math.max(0, Math.min(1, t))
  for (let i = 1; i < stops.length; i++) if (t <= stops[i][0]) {
    const [t0, c0] = stops[i - 1], [t1, c1] = stops[i], k = (t - t0) / (t1 - t0)
    return c0.map((v, j) => v + (c1[j] - v) * k)
  }
  return stops[2][1]
}
const th = 140 * Math.PI / 180, gx = Math.sin(th), gy = -Math.cos(th), glen = Math.abs(gx) + Math.abs(gy)
const inRound = (x, y, r) => {
  const cx = Math.max(r, Math.min(30 - r, x)), cy = Math.max(r, Math.min(30 - r, y))
  return Math.hypot(x - cx, y - cy) <= r
}

function render(size) {
  const n = size <= 64 ? 8 : size <= 128 ? 5 : 3, buf = Buffer.alloc(size * size * 4), k = 30 / size
  for (let py = 0; py < size; py++) for (let px = 0; px < size; px++) {
    let a = 0, r = 0, g = 0, b = 0
    for (let sy = 0; sy < n; sy++) for (let sx = 0; sx < n; sx++) {
      const x = (px + (sx + .5) / n) * k, y = (py + (sy + .5) / n) * k
      if (!inRound(x, y, 9)) continue
      let c
      if (segs.some(s => distSeg(x, y, s) <= 1.3)) c = [255, 255, 255]
      else c = grad(.5 + ((x - 15) * gx + (y - 15) * gy) / (30 * glen))
      a++; r += c[0]; g += c[1]; b += c[2]
    }
    const o = (py * size + px) * 4
    if (a) { buf[o] = Math.round(r / a); buf[o + 1] = Math.round(g / a); buf[o + 2] = Math.round(b / a); buf[o + 3] = Math.round(255 * a / (n * n)) }
  }
  return buf
}

const crcTable = Array.from({length: 256}, (_, n) => { let c = n; for (let i = 0; i < 8; i++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
const crc = b => { let c = 0xffffffff; for (const v of b) c = crcTable[(c ^ v) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
const chunk = (type, data) => {
  const t = Buffer.from(type), len = Buffer.alloc(4), sum = Buffer.alloc(4)
  len.writeUInt32BE(data.length); sum.writeUInt32BE(crc(Buffer.concat([t, data])))
  return Buffer.concat([len, t, data, sum])
}
function png(size, rgba) {
  const raw = Buffer.alloc((size * 4 + 1) * size)
  for (let y = 0; y < size; y++) rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4)
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, {level: 9})), chunk('IEND', Buffer.alloc(0))])
}
function dib(size, rgba) {
  const maskRow = Math.ceil(size / 32) * 4, head = Buffer.alloc(40)
  head.writeUInt32LE(40, 0); head.writeInt32LE(size, 4); head.writeInt32LE(size * 2, 8); head.writeUInt16LE(1, 12); head.writeUInt16LE(32, 14)
  head.writeUInt32LE(size * size * 4 + maskRow * size, 20)
  const px = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const s = ((size - 1 - y) * size + x) * 4, d = (y * size + x) * 4
    px[d] = rgba[s + 2]; px[d + 1] = rgba[s + 1]; px[d + 2] = rgba[s]; px[d + 3] = rgba[s + 3]
  }
  return Buffer.concat([head, px, Buffer.alloc(maskRow * size)])
}

const sizes = [16, 24, 32, 48, 64, 128, 256]
const images = sizes.map(s => { const rgba = render(s); return s === 256 ? png(s, rgba) : dib(s, rgba) })
const dir = Buffer.alloc(6 + 16 * sizes.length)
dir.writeUInt16LE(1, 2); dir.writeUInt16LE(sizes.length, 4)
let offset = dir.length
sizes.forEach((s, i) => {
  const o = 6 + i * 16
  dir[o] = s === 256 ? 0 : s; dir[o + 1] = s === 256 ? 0 : s; dir.writeUInt16LE(1, o + 4); dir.writeUInt16LE(32, o + 6)
  dir.writeUInt32LE(images[i].length, o + 8); dir.writeUInt32LE(offset, o + 12)
  offset += images[i].length
})
writeFileSync(join(root, 'launcher', 'icon.ico'), Buffer.concat([dir, ...images]))
if (process.argv[2]) writeFileSync(process.argv[2], png(256, render(256)))
console.log('已生成 launcher/icon.ico、launcher/icon.svg、web/favicon.svg')
