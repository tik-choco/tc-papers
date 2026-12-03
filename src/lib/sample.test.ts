// @vitest-environment node
import { readFile } from 'node:fs/promises'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { expect, it } from 'vitest'
import type { ReviewResult, Study } from '../types'
import { CRITERIA, scoreReview } from './score'
import { emptyState } from './vault/state'
import { parseVaultState } from './vault/validate'

it('validates the saved result and verifies all six ratings against the bundled PDF', async () => {
  const assets = new URL('../../public/sample/', import.meta.url)
  const { review, study }: { review: ReviewResult; study: Study } = JSON.parse(await readFile(new URL('result.json', assets), 'utf8'))
  const bytes = await readFile(new URL('shelf-labels.pdf', assets))
  const id = 'a'.repeat(64)
  const updatedAt = Date.parse(review.createdAt)
  parseVaultState({
    ...emptyState(),
    papers: { [id]: { updatedAt, value: { id, title: review.title, addedAt: review.createdAt, name: 'shelf-labels.pdf', size: bytes.length } } },
    reviews: { [id]: { updatedAt, value: { review } } },
    studies: { [id]: { updatedAt, value: study } },
  })

  const task = getDocument({ data: new Uint8Array(bytes), disableFontFace: true, useSystemFonts: true })
  try {
    const pdf = await task.promise
    expect(pdf.numPages).toBe(2)
    const pages: string[] = []
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n)
      const content = await page.getTextContent()
      pages.push(content.items.map(item => 'str' in item ? item.str : '').join(' ').replace(/\s+/g, ' '))
    }
    for (const { id } of CRITERIA) {
      expect(review.criteria[id].evidence.length).toBeGreaterThan(0)
      for (const { page, quote } of review.criteria[id].evidence) {
        expect(pages[(page ?? 0) - 1]).toContain(quote)
      }
    }
    const score = scoreReview(review, pages.join('\n'))
    expect(score.total).toBe(57)
    expect(score.confidenceFactors.verifiedRatio).toBe(1)
  } finally {
    await task.destroy()
  }
})
