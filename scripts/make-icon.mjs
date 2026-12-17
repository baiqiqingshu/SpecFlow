// 生成 SpecFlow 图标「流程节点」：Windows 多尺寸 ICO、SVG 和浏览器 PNG。
// 用法：node scripts/make-icon.mjs [预览.png [尺寸=256 [放大倍数=1]]]
import {writeFileSync} from 'node:fs'
import {deflateSync} from 'node:zlib'
import {join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
// 图形定义（30×30 viewBox），SVG 与光栅化共用
const RADIUS = 8
const STOPS = [[0, '#334155'], [1, '#0f172a']]
const PATH = 'M9 8.5V12.5Q9 15 11.5 15H18.5Q21 15 21 17.5V21.5'
const STROKE = 3.2
const DOTS = [[9, 8.5, 3, '#fff'], [15, 15, 2.1, '#fff'], [21, 21.5, 3.2, '#34d399']]
// 140° 线性渐变（与 CSS 一致：方向 (sin, -cos)，渐变线覆盖整个方块）
const th = 140 * Math.PI / 180, gx = Math.sin(th), gy = -Math.cos(th), half = 15 * (Math.abs(gx) + Math.abs(gy))
const f2 = v => +v.toFixed(2)

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="30" height="30" viewBox="0 0 30 30"><defs><linearGradient id="sf-g" gradientUnits="userSpaceOnUse" x1="${f2(15 - gx * half)}" y1="${f2(15 - gy * half)}" x2="${f2(15 + gx * half)}" y2="${f2(15 + gy * half)}">${STOPS.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join('')}</linearGradient></defs><rect width="30" height="30" rx="${RADIUS}" fill="url(#sf-g)"/><path d="${PATH}" fill="none" stroke="#fff" stroke-width="${STROKE}" stroke-linecap="round" stroke-linejoin="round"/>${DOTS.map(([x, y, r, c]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}"/>`).join('')}</svg>\n`

// 路径（仅绝对 M/L/H/V/Q）采样为折线
function polyline(d) {
  const tok = d.match(/[MLHVQ]|-?\d*\.?\d+/g), pts = []
  let i = 0, cmd = '', x = 0, y = 0
  const num = () => +tok[i++]
  while (i < tok.length) {
    if (/[A-Z]/.test(tok[i])) cmd = tok[i++]
    if (cmd === 'M' || cmd === 'L') { x = num(); y = num(); pts.push([x, y]) }
    else if (cmd === 'H') { x = num(); pts.push([x, y]) }
    else if (cmd === 'V') { y = num(); pts.push([x, y]) }
    else if (cmd === 'Q') {
      const cx = num(), cy = num(), ex = num(), ey = num()
      for (let k = 1; k <= 24; k++) { const t = k / 24, u = 1 - t; pts.push([u * u * x + 2 * u * t * cx + t * t * ex, u * u * y + 2 * u * t * cy + t * t * ey]) }
      x = ex; y = ey
    } else throw Error(`不支持的路径命令：${cmd}`)
  }
  return pts
}
const pts = polyline(PATH)
const segs = pts.slice(1).map((p, i) => [...pts[i], ...p])
const distSeg = (x, y, [ax, ay, bx, by]) => {
  const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)))
  return Math.hypot(x - ax - t * dx, y - ay - t * dy)
}
const rgb = h => { h = h.slice(1); if (h.length === 3) h = [...h].map(c => c + c).join(''); return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)) }
const stops = STOPS.map(([o, c]) => [o, rgb(c)])
const dots = DOTS.map(([x, y, r, c]) => [x, y, r, rgb(c)])
const WHITE = [255, 255, 255]
const grad = t => {
  t = Math.max(0, Math.min(1, t))
  for (let i = 1; i < stops.length; i++) if (t <= stops[i][0]) {
    const [t0, c0] = stops[i - 1], [t1, c1] = stops[i], k = (t - t0) / (t1 - t0 || 1)
    return c0.map((v, j) => v + (c1[j] - v) * k)
  }
  return stops.at(-1)[1]
}
const inRound = (x, y, r) => {
  const cx = Math.max(r, Math.min(30 - r, x)), cy = Math.max(r, Math.min(30 - r, y))
  return Math.hypot(x - cx, y - cy) <= r
}
// 按绘制顺序取采样点颜色：渐变底 → 白色连线 → 节点圆（后者覆盖前者）
function sample(x, y) {
  if (!inRound(x, y, RADIUS)) return null
  for (let i = dots.length - 1; i >= 0; i--) { const [cx, cy, r, c] = dots[i]; if (Math.hypot(x - cx, y - cy) <= r) return c }
  if (segs.some(s => distSeg(x, y, s) <= STROKE / 2)) return WHITE
  return grad(.5 + ((x - 15) * gx + (y - 15) * gy) / (2 * half))
}

function render(size) {
  const n = size <= 64 ? 8 : size <= 128 ? 5 : 3, buf = Buffer.alloc(size * size * 4), k = 30 / size
  for (let py = 0; py < size; py++) for (let px = 0; px < size; px++) {
    let a = 0, r = 0, g = 0, b = 0
    for (let sy = 0; sy < n; sy++) for (let sx = 0; sx < n; sx++) {
      const c = sample((px + (sx + .5) / n) * k, (py + (sy + .5) / n) * k)
      if (!c) continue
      a++; r += c[0]; g += c[1]; b += c[2]
    }
    const o = (py * size + px) * 4
    if (a) { buf[o] = Math.round(r / a); buf[o + 1] = Math.round(g / a); buf[o + 2] = Math.round(b / a); buf[o + 3] = Math.round(255 * a / (n * n)) }
  }
  return buf
}
// 最近邻放大（仅预览用）
function zoom(size, rgba, z) {
  if (z <= 1) return rgba
  const S = size * z, out = Buffer.alloc(S * S * 4)
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) rgba.copy(out, (y * S + x) * 4, ((y / z | 0) * size + (x / z | 0)) * 4, ((y / z | 0) * size + (x / z | 0)) * 4 + 4)
  return out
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

{
  writeFileSync(join(root, 'launcher', 'icon.svg'), svg)
  writeFileSync(join(root, 'web', 'favicon.svg'), svg)
  const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256]
  const images = sizes.map(s => {
    const rgba = render(s)
    if ([32, 48, 64].includes(s)) writeFileSync(join(root, 'web', `favicon-${s}.png`), png(s, rgba))
    return s === 256 ? png(s, rgba) : dib(s, rgba)
  })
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
  console.log('已生成 Windows ICO、SVG 和浏览器 PNG')
}
if (process.argv[2]) {
  const size = Number(process.argv[3]) || 256, z = Number(process.argv[4]) || 1
  writeFileSync(process.argv[2], png(size * z, zoom(size, render(size), z)))
  console.log(`已输出预览 ${process.argv[2]}（${size}px ×${z}）`)
}
