// Draws the 1200x630 link preview image (public/og-image.png) used by the
// Open Graph and Twitter card tags in index.html. It reuses the favicon's
// shapes and needs no dependencies, so every build produces the same file.
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'

export const OG_IMAGE_WIDTH = 1200
export const OG_IMAGE_HEIGHT = 630

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const background = [246, 248, 245]
const green = [40, 104, 76]
const white = [255, 255, 255]

// Icon geometry in the favicon's 64-unit coordinate space.
const iconSize = 360
const scale = iconSize / 64
const iconX = (OG_IMAGE_WIDTH - iconSize) / 2
const iconY = (OG_IMAGE_HEIGHT - iconSize) / 2 - 12
const strokeRadius = 1.5
const strokes = [
  // Page outline: M18 17h18l10 10v20H18z
  [[18, 17], [36, 17]], [[36, 17], [46, 27]], [[46, 27], [46, 47]], [[46, 47], [18, 47]], [[18, 47], [18, 17]],
  // Folded corner and text lines: M36 17v11h10 M25 35h14 M25 41h10
  [[36, 17], [36, 28]], [[36, 28], [46, 28]], [[25, 35], [39, 35]], [[25, 41], [35, 41]],
]
const bandHeight = 24

function segmentDistance(px, py, [[ax, ay], [bx, by]]) {
  const dx = bx - ax
  const dy = by - ay
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
  return Math.hypot(px - ax - t * dx, py - ay - t * dy)
}

function insideRoundedSquare(u, v) {
  if (u < 0 || v < 0 || u > 64 || v > 64) return false
  const r = 17
  const cx = Math.min(Math.max(u, r), 64 - r)
  const cy = Math.min(Math.max(v, r), 64 - r)
  return Math.hypot(u - cx, v - cy) <= r
}

function colorAt(x, y) {
  if (y >= OG_IMAGE_HEIGHT - bandHeight) return green
  const u = (x - iconX) / scale
  const v = (y - iconY) / scale
  if (!insideRoundedSquare(u, v)) return background
  return strokes.some((segment) => segmentDistance(u, v, segment) <= strokeRadius) ? white : green
}

export function renderOgImagePixels() {
  const samples = 4
  const rowBytes = OG_IMAGE_WIDTH * 3 + 1
  const pixels = Buffer.alloc(rowBytes * OG_IMAGE_HEIGHT)
  for (let y = 0; y < OG_IMAGE_HEIGHT; y++) {
    pixels[y * rowBytes] = 0 // PNG filter: none
    for (let x = 0; x < OG_IMAGE_WIDTH; x++) {
      const nearIcon = x >= iconX - 2 && x <= iconX + iconSize + 2 && y >= iconY - 2 && y <= iconY + iconSize + 2
      const sum = [0, 0, 0]
      const count = nearIcon ? samples * samples : 1
      for (let i = 0; i < count; i++) {
        const sx = nearIcon ? x + ((i % samples) + 0.5) / samples : x + 0.5
        const sy = nearIcon ? y + (Math.floor(i / samples) + 0.5) / samples : y + 0.5
        const color = colorAt(sx, sy)
        sum[0] += color[0]
        sum[1] += color[1]
        sum[2] += color[2]
      }
      const offset = y * rowBytes + 1 + x * 3
      pixels[offset] = Math.round(sum[0] / count)
      pixels[offset + 1] = Math.round(sum[1] / count)
      pixels[offset + 2] = Math.round(sum[2] / count)
    }
  }
  return pixels
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

function crc32(buffer) {
  let c = 0xffffffff
  for (const byte of buffer) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, crc])
}

export function encodeOgImage() {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(OG_IMAGE_WIDTH, 0)
  header.writeUInt32BE(OG_IMAGE_HEIGHT, 4)
  header[8] = 8 // bit depth
  header[9] = 2 // truecolor RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(renderOgImagePixels(), { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await mkdir(join(root, 'public'), { recursive: true })
  await writeFile(join(root, 'public/og-image.png'), encodeOgImage())
}
