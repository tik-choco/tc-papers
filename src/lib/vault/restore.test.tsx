import { createSharedBus } from '@tik-choco/mistseed/bus'
import { Blob as NodeBlob } from 'node:buffer'
import { webcrypto } from 'node:crypto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { render } from 'preact'
import { act } from 'preact/test-utils'
import { AI_ERROR_COPY, COPY } from '../../copy'
import { ReviewView } from '../../components/ReviewView'
import { createVaultAdapter } from './adapter'
import { VAULT_META_KEY } from './metadata'
import { loadPapers, mutatePapers, savePapers, STORAGE_KEY } from '../store'
import { processPaper } from '../queue'
import type { Paper, ReviewResult } from '../../types'

vi.mock('../ai', () => ({ aiConfigured: () => false, ocrPage: vi.fn(), reviewPaper: vi.fn() }))
vi.mock('../../components/StudyView', () => ({ ModeTabs: () => <div /> }))

const id = 'a'.repeat(64)
const setItem = localStorage.setItem.bind(localStorage)
const review: ReviewResult = {
  createdAt: '2026-11-01T00:00:00.000Z', model: 'provider', title: 'Review',
  summary: 'The saved review must remain readable without its attachment.',
  strengths: [], weaknesses: [], questions: [], fatalFlaws: [],
  criteria: Object.fromEntries(['soundness', 'evidence', 'novelty', 'significance', 'clarity', 'reproducibility']
    .map(key => [key, { score: 3, confidence: 2, rationale: 'Reason', evidence: [] }])) as unknown as ReviewResult['criteria'],
}
const paper = (): Paper => ({
  id, name: 'paper.pdf', title: 'Paper', size: 40 * 1024 * 1024,
  addedAt: '2026-11-01T00:00:00.000Z', state: 'done', review: structuredClone(review),
  score: { total: 50, decision: 'borderline', version: 1 },
})
let host: HTMLDivElement | undefined

beforeEach(() => {
  Object.defineProperty(localStorage, 'setItem', { configurable: true, writable: true, value: setItem })
  localStorage.clear()
  vi.stubGlobal('indexedDB', new IDBFactory())
  vi.stubGlobal('crypto', webcrypto)
  vi.stubGlobal('Blob', NodeBlob)
})
afterEach(() => {
  if (host) { act(() => render(null, host!)); host.remove(); host = undefined }
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  Object.defineProperty(localStorage, 'setItem', { configurable: true, writable: true, value: setItem })
})

it('shows a restored review when its oversized PDF was omitted from the vault', async () => {
  const source = createVaultAdapter()
  savePapers([{ ...paper(), history: [{ ...structuredClone(review), summary: 'Earlier saved review', createdAt: '2026-10-01T00:00:00.000Z' }] }])
  const checkpoint = await source.snapshot()
  localStorage.clear()
  const target = createVaultAdapter()
  await target.apply(checkpoint)
  // The real app queue runs after the main restore. A 40 MiB PDF exceeds
  // the shared library default part cap, so the original device omitted it.
  await processPaper(loadPapers()[0], 'en')
  expect(loadPapers()[0].error).toBe('PDF_MISSING')
  expect(loadPapers()[0].review?.summary).toBe(review.summary)
  host = document.createElement('div')
  document.body.append(host)
  await act(async () => {
    render(<ReviewView paper={loadPapers()[0]} t={COPY.en} errorLabels={AI_ERROR_COPY.en}
      onSettings={() => {}} onOcrRetry={() => {}}
      onBack={() => {}} onMode={() => {}} onRerun={() => {}} onRemove={() => {}} />, host!)
    await new Promise(resolve => setTimeout(resolve, 25))
  })
  expect(host.textContent).toContain(review.summary)
  expect(host.textContent).toContain('Reason')
  expect(host.querySelector('.grounds')).toBeNull()
  expect(host.querySelector('.checks')).toBeNull()
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
  const copyButton = Array.from(host.querySelectorAll('button')).find(button => button.textContent === COPY.en.copyMd)!
  await act(async () => copyButton.click())
  expect(copy).toHaveBeenCalledWith(expect.stringContaining(review.summary))
  expect(copy.mock.calls[0][0]).toContain('Reason')
  expect(copy.mock.calls[0][0]).not.toContain(COPY.en.grounds)
  const history = host.querySelector('select')!
  await act(async () => { history.value = '1'; history.dispatchEvent(new Event('change', { bubbles: true })) })
  expect(host.textContent).toContain('Earlier saved review')
  const open = vi.spyOn(window, 'open').mockReturnValue(null)
  const presenterButton = Array.from(host.querySelectorAll('button')).find(button => button.textContent === COPY.en.makePresentation)!
  await act(async () => presenterButton.click())
  expect(open).toHaveBeenCalledWith('/tc-presenter/', '_blank', 'noopener')
  expect(createSharedBus('tc-presenter').read('note-article')).toMatchObject({
    from: 'tc-papers',
    cid: '',
    meta: { title: 'Paper', format: 'markdown', text: expect.stringContaining('Earlier saved review') },
  })
  expect(copy).toHaveBeenCalledTimes(1)
})

it('can delete a legacy paper at storage quota with the vault off', () => {
  // Existing installations have the paper key but no vault metadata yet.
  const legacy = paper()
  legacy.review!.summary = 'Saved content '.repeat(2000)
  localStorage.setItem(STORAGE_KEY, JSON.stringify([legacy]))
  expect(localStorage.getItem('tc-vault:settings-v1')).toBeNull()
  const footprint = () => Array.from({ length: localStorage.length }, (_, i) => {
    const key = localStorage.key(i)!
    return key.length + localStorage.getItem(key)!.length
  }).reduce((a, b) => a + b, 0)
  const quota = footprint()
  vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
    const old = localStorage.getItem(key)
    const proposed = footprint() - (old === null ? 0 : key.length + old.length) + key.length + value.length
    if (proposed > quota) throw new DOMException('Storage is full', 'QuotaExceededError')
    setItem(key, value)
  })
  // Deletion frees much more space than a tombstone needs.
  expect(() => mutatePapers(current => current.filter(p => p.id !== id))).not.toThrow()
  expect(loadPapers()).toEqual([])
  expect(JSON.parse(localStorage.getItem(VAULT_META_KEY)!).tombstones.papers[id]).toEqual(expect.any(Number))
  expect(localStorage.getItem('tc-vault:settings-v1')).toBeNull()
})

it('rolls back a legacy deletion if its first tombstone cannot be stored', () => {
  const original = JSON.stringify([paper()])
  localStorage.setItem(STORAGE_KEY, original)
  const writes: string[] = []
  vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
    writes.push(key)
    if (key === VAULT_META_KEY) throw new DOMException('Storage is full', 'QuotaExceededError')
    setItem(key, value)
  })
  expect(() => mutatePapers(() => [])).toThrow()
  expect(writes.slice(0, 2)).toEqual([STORAGE_KEY, VAULT_META_KEY])
  expect(localStorage.getItem(STORAGE_KEY)).toBe(original)
  expect(localStorage.getItem(VAULT_META_KEY)).toBeNull()
})
