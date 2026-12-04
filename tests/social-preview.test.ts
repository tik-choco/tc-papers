import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeAll, describe, expect, it } from 'vitest'
// @ts-ignore The image generator is a plain build script without type declarations.
import { encodeOgImage, OG_IMAGE_HEIGHT, OG_IMAGE_WIDTH } from '../scripts/prepare-og-image.mjs'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const dist = join(root, 'dist')
const builtIndex = join(dist, 'index.html')

function pngSize(png: Uint8Array): { width: number; height: number } {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength)
  expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  expect(new TextDecoder().decode(png.subarray(12, 16))).toBe('IHDR')
  return { width: view.getUint32(16), height: view.getUint32(20) }
}

function metaContent(doc: Document, attribute: 'property' | 'name', key: string): string {
  const content = doc.querySelector(`meta[${attribute}="${key}"]`)?.getAttribute('content')?.trim()
  expect(content, `${attribute}=${key}`).toBeTruthy()
  return content!
}

it('generates a 1200x630 PNG link preview image', () => {
  expect(pngSize(encodeOgImage())).toEqual({ width: OG_IMAGE_WIDTH, height: OG_IMAGE_HEIGHT })
})

describe.skipIf(!existsSync(builtIndex))('built index.html (run npm run build first)', () => {
  let doc: Document
  beforeAll(() => {
    doc = new DOMParser().parseFromString(readFileSync(builtIndex, 'utf8'), 'text/html')
  })

  it('has Open Graph and Twitter card tags', () => {
    expect(metaContent(doc, 'property', 'og:title')).toBe('TC Papers')
    expect(metaContent(doc, 'property', 'og:description')).toMatch(/without uploading a file/)
    expect(metaContent(doc, 'name', 'twitter:card')).toBe('summary_large_image')
    expect(metaContent(doc, 'name', 'twitter:image')).toBe(metaContent(doc, 'property', 'og:image'))
  })

  it('uses an absolute og:url at the build base path', () => {
    const base = doc.querySelector('link[rel="icon"]')!.getAttribute('href')!.replace(/favicon\.svg$/, '')
    const pageUrl = new URL(metaContent(doc, 'property', 'og:url'))
    expect(pageUrl.protocol).toBe('https:')
    expect(pageUrl.pathname).toBe(base)
  })

  it('points og:image at an absolute URL of a built PNG under the build base path', () => {
    const pageUrl = metaContent(doc, 'property', 'og:url')
    const image = metaContent(doc, 'property', 'og:image')
    expect(new URL(image).href).toBe(image)
    expect(image.startsWith(pageUrl), `${image} starts with ${pageUrl}`).toBe(true)
    const file = join(dist, image.slice(pageUrl.length))
    expect(existsSync(file), file).toBe(true)
    expect(pngSize(readFileSync(file))).toEqual({ width: 1200, height: 630 })
  })
})
