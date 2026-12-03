import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Paper } from '../types'

const mocks = vi.hoisted(() => ({
  paper: null as Paper | null,
  reviewPaper: vi.fn(),
  scanPdf: vi.fn(),
  getPdf: vi.fn(),
  aiConfigured: vi.fn(() => false),
  withDecision: vi.fn(async (_text: string, review: unknown) => review),
}))

vi.mock('./store', () => ({
  loadPapers: () => mocks.paper ? [mocks.paper] : [],
  patchPaper: (_id: string, patch: Partial<Paper>) => { if (mocks.paper) mocks.paper = { ...mocks.paper, ...patch } },
}))
vi.mock('./ai', () => ({ aiConfigured: mocks.aiConfigured, ocrPage: vi.fn(), reviewPaper: mocks.reviewPaper }))
vi.mock('./decision', () => ({ withDecision: mocks.withDecision }))
vi.mock('./pdf', () => ({
  getPdf: mocks.getPdf,
  getScanCheckpoint: async () => undefined,
  saveScanCheckpoint: vi.fn(), deleteScanCheckpoint: vi.fn(), storePdf: vi.fn(), scanPdf: mocks.scanPdf,
}))

import { processPaper } from './queue'
import { CRITERIA, SCORER_VERSION, scoreReview } from './score'

beforeEach(() => {
  vi.clearAllMocks()
  mocks.aiConfigured.mockReturnValue(false)
  mocks.withDecision.mockImplementation(async (_text, review) => review)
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

describe('scoring a new review', () => {
  const text = 'Paper text '.repeat(30)
  const written = {
    createdAt: '2026-01-01T00:00:00.000Z', model: 'reviewer', title: '', summary: '', strengths: [], weaknesses: [], questions: [], fatalFlaws: [],
    criteria: Object.fromEntries(CRITERIA.map(c => [c.id, { score: 2, confidence: 2, rationale: '', evidence: [] }])),
  } as unknown as NonNullable<Paper['review']>
  const decision = {
    model: 'nimble', unsound: 0.1, fatal: 0.1,
    criteria: Object.fromEntries(CRITERIA.map(c => [c.id, { probabilities: [0, 0, 0, 0, 1], confidence: 0.9 }])),
  } as unknown as NonNullable<NonNullable<Paper['review']>['decision']>
  const start = () => {
    mocks.aiConfigured.mockReturnValue(true)
    mocks.reviewPaper.mockResolvedValue(written)
    mocks.paper = { id: 'a'.repeat(64), name: 'paper.pdf', title: 'Paper', size: 10, addedAt: '2026-01-01T00:00:00Z', state: 'queued' }
    return processPaper(mocks.paper, 'en')
  }

  it('keeps the decision judgement on the review and scores from it', async () => {
    mocks.withDecision.mockImplementation(async (_text, review) => ({ ...(review as object), decision }))
    await start()
    expect(mocks.withDecision).toHaveBeenCalledWith(text, written, expect.any(Function))
    expect(mocks.paper?.state).toBe('done')
    expect(mocks.paper?.review?.decision).toEqual(decision)
    const expected = scoreReview({ ...written, decision }, text)
    expect(expected.method).toBe('decision')
    expect(mocks.paper?.score).toEqual({ total: expected.total, decision: expected.decision, version: SCORER_VERSION })
  })

  it('scores from the review ratings when no judgement comes back', async () => {
    await start()
    expect(mocks.paper?.review).toEqual(written)
    expect(mocks.paper?.score?.total).toBe(scoreReview(written, text).total)
  })
})
