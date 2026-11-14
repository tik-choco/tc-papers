import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Paper } from '../types'

const mocks = vi.hoisted(() => ({
  paper: null as Paper | null,
  reviewPaper: vi.fn(),
  scanPdf: vi.fn(),
  getPdf: vi.fn(),
}))

vi.mock('./store', () => ({
  loadPapers: () => mocks.paper ? [mocks.paper] : [],
  patchPaper: (_id: string, patch: Partial<Paper>) => { if (mocks.paper) mocks.paper = { ...mocks.paper, ...patch } },
}))
vi.mock('./ai', () => ({ aiConfigured: () => false, ocrPage: vi.fn(), reviewPaper: mocks.reviewPaper }))
vi.mock('./pdf', () => ({
  getPdf: mocks.getPdf,
  getScanCheckpoint: async () => undefined,
  saveScanCheckpoint: vi.fn(), deleteScanCheckpoint: vi.fn(), storePdf: vi.fn(), scanPdf: mocks.scanPdf,
}))

import { processPaper } from './queue'

beforeEach(() => {
  vi.clearAllMocks()
  mocks.getPdf.mockReset().mockImplementation(async (id: string) => ({ id, blob: new Blob(['pdf']), text: '' }))
  mocks.scanPdf.mockResolvedValue({
    text: 'Paper text '.repeat(30), title: '',
    scan: { pages: 1, scannedPages: 1, ocrPages: 0, ocrFailed: 0, chars: 330, truncated: false },
  })
})

describe('scan-only processing', () => {
  it('keeps an existing review visible after rebuilding the text cache', async () => {
    const review = { title: 'Existing review' } as Paper['review']
    mocks.paper = { id: 'a'.repeat(64), name: 'paper.pdf', title: 'Paper', size: 10, addedAt: '2026-01-01T00:00:00Z', state: 'queued', scanOnly: true, review }
    await processPaper(mocks.paper, 'en')
    expect(mocks.paper.state).toBe('done')
    expect(mocks.paper.review).toEqual(review)
    expect(mocks.paper.scan?.chars).toBe(330)
    expect(mocks.reviewPaper).not.toHaveBeenCalled()
  })

  it('leaves a paper without a review in the scanned state', async () => {
    mocks.paper = { id: 'a'.repeat(64), name: 'paper.pdf', title: 'Paper', size: 10, addedAt: '2026-01-01T00:00:00Z', state: 'queued', scanOnly: true }
    await processPaper(mocks.paper, 'en')
    expect(mocks.paper.state).toBe('scanned')
    expect(mocks.reviewPaper).not.toHaveBeenCalled()
  })

  it('retries when a missing PDF arrives before the job reports the error', async () => {
    mocks.paper = { id: 'a'.repeat(64), name: 'paper.pdf', title: 'Paper', size: 10, addedAt: '2026-01-01T00:00:00Z', state: 'queued', scanOnly: true }
    mocks.getPdf.mockResolvedValueOnce(undefined).mockResolvedValueOnce({ id: mocks.paper.id, blob: new Blob(['pdf']), text: '' })
    await processPaper(mocks.paper, 'en')
    expect(mocks.paper.state).toBe('queued')
    expect(mocks.paper.error).toBeUndefined()
    expect(mocks.getPdf).toHaveBeenCalledTimes(2)
  })
})
