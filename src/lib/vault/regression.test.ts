import { Blob as NodeBlob } from 'node:buffer'
import { webcrypto } from 'node:crypto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Paper, ReviewResult, Study } from '../../types'
import { createVaultAdapter } from './adapter'
import { VAULT_META_KEY } from './metadata'
import { emptyState } from './state'
import { MAX_FUTURE_MS } from './clock'
import { getPdf } from '../pdf'
import { writeStorage } from './storage'
import { loadPapers, mutatePapers, patchPaper, savePapers, STORAGE_KEY } from '../store'

const a = 'a'.repeat(64), b = 'b'.repeat(64)
const setStorageItem = localStorage.setItem.bind(localStorage)
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x))
function paper(id = a, extra: Partial<Paper> = {}): Paper {
  return { id, name: 'paper.pdf', title: 'Paper', size: 10, addedAt: '2026-01-01T00:00:00Z', state: 'done', ...extra }
}
function study(): Study {
  return { createdAt: '2026-01-02T00:00:00Z', model: 'provider', thesis: 'Thesis',
    nodes: [{ id: 'n1', kind: 'claim', label: 'Claim', summary: 'Summary', pages: [1] }],
    edges: [], tree: { n1: [] }, questions: [], followUps: [] }
}
function review(): ReviewResult {
  return { createdAt: '2026-01-02T00:00:00Z', model: 'provider', title: 'Review', summary: 'Summary',
    strengths: [], weaknesses: [], questions: [], fatalFlaws: [],
    criteria: Object.fromEntries(['soundness', 'evidence', 'novelty', 'significance', 'clarity', 'reproducibility']
      .map(id => [id, { score: 3, confidence: 2, rationale: 'Reason', evidence: [] }])) as unknown as ReviewResult['criteria'] }
}
beforeEach(() => {
  Object.defineProperty(localStorage, 'setItem', { configurable: true, writable: true, value: setStorageItem })
  localStorage.clear()
  vi.stubGlobal('indexedDB', new IDBFactory())
  vi.stubGlobal('crypto', webcrypto)
  vi.stubGlobal('Blob', NodeBlob)
})
afterEach(() => {
  vi.restoreAllMocks(); vi.unstubAllGlobals()
  Object.defineProperty(localStorage, 'setItem', { configurable: true, writable: true, value: setStorageItem })
})

it('preserves a legacy answer newer than the remote tracked study', async () => {
  const adapter = createVaultAdapter()
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-10-01T00:00:00Z'))
  savePapers([paper(a, { study: study() })])
  const remote = await adapter.snapshot()
  localStorage.clear()
  const local = study()
  local.questions.push({ id: 'q1', nodeId: 'n1', text: 'My latest question',
    askedAt: '2026-11-13T00:00:00Z', model: 'provider' })
  local.tree.n1.push({ id: 'p1', text: 'My latest answer', page: 1, children: [], q: 'q1' })
  localStorage.setItem(STORAGE_KEY, JSON.stringify([paper(a, { study: local })]))
  vi.mocked(Date.now).mockReturnValue(Date.parse('2026-11-14T00:00:00Z'))
  await adapter.apply(adapter.merge(await adapter.snapshot(), remote))
  expect(loadPapers()[0].study?.questions.map(q => q.text)).toContain('My latest question')
})

it('preserves an edit from another tab between apply metadata and paper writes', async () => {
  const adapter = createVaultAdapter()
  savePapers([paper(a), paper(b)])
  const remote = clone(await adapter.snapshot())
  remote.papers[b].value.title = 'Remote B'
  remote.papers[b].updatedAt += 10
  const setItem = localStorage.setItem.bind(localStorage)
  let injected = false
  vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
    setItem(key, value)
    if (!injected && key === VAULT_META_KEY && JSON.parse(value).source === 'apply') {
      injected = true
      // Deterministic scheduling of a second tab after apply's read, before its final write.
      patchPaper(a, { title: 'Concurrent A' })
      expect(loadPapers().find(p => p.id === a)?.title).toBe('Concurrent A')
    }
  })
  await adapter.apply(remote)
  expect(injected).toBe(true)
  expect(loadPapers().find(p => p.id === a)?.title).toBe('Concurrent A')
})

it('rejects an unsafe remote clock and keeps local writes usable at the allowed maximum', async () => {
  const adapter = createVaultAdapter(), remote = emptyState()
  const { state: _state, ...value } = paper()
  remote.papers[a] = { updatedAt: Number.MAX_SAFE_INTEGER, value }
  expect(() => adapter.parse(remote)).toThrow()
  remote.papers[a].updatedAt = Date.now() + 366 * 24 * 60 * 60 * 1000
  await adapter.apply(adapter.parse(remote))
  expect(() => patchPaper(a, { title: 'A real user edit' })).not.toThrow()
  expect(loadPapers()[0].title).toBe('A real user edit')
})

it('can recover PDF queue state when a part write is retried after a storage failure', async () => {
  const adapter = createVaultAdapter(), bytes = new TextEncoder().encode('%PDF-1.4\ncontent\n%%EOF')
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(n => n.toString(16).padStart(2, '0')).join('')
  savePapers([paper(hash, { state: 'error', error: 'PDF_MISSING', size: bytes.length })])
  const setItem = localStorage.setItem.bind(localStorage)
  let failed = false
  vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
    if (key === STORAGE_KEY && !failed) { failed = true; throw new DOMException('full', 'QuotaExceededError') }
    setItem(key, value)
  })
  await expect(adapter.parts!.write(`f:${hash}`, bytes)).rejects.toThrow()
  await adapter.parts!.write(`f:${hash}`, bytes)
  expect(loadPapers()[0]).toMatchObject({ state: 'queued', scanOnly: true })
  expect(loadPapers()[0].error).toBeUndefined()
})

it('notifies every shared app edit path and suppresses transient writes and apply', async () => {
  const adapter = createVaultAdapter(), changed = vi.fn(), stop = adapter.subscribe(changed)
  try {
    const expectEdit = (edit: () => void) => { const n = changed.mock.calls.length; edit(); expect(changed).toHaveBeenCalledTimes(n + 1) }
    expectEdit(() => mutatePapers(current => [paper(), ...current])) // drop, file chooser, viewer import
    expectEdit(() => patchPaper(a, { title: 'Scanned title' }))
    expectEdit(() => patchPaper(a, { review: review(), history: [], score: { total: 60, decision: 'accept', version: 1 } }))
    expectEdit(() => patchPaper(a, { review: { ...review(), summary: 'Rerun' }, history: [review()] }))
    expectEdit(() => patchPaper(a, { study: study() })) // build/rebuild
    expectEdit(() => patchPaper(a, { study: { ...study(), thesis: 'Rebuilt' } }))
    const answered = study()
    answered.questions.push({ id: 'q', text: 'Why?', nodeId: 'n1', askedAt: '2026-11-14T00:00:00Z', model: 'provider' })
    answered.tree.n1.push({ id: 'p', text: 'Answer', page: 1, children: [], q: 'q' })
    expectEdit(() => patchPaper(a, { study: answered })) // ask, preset question, selected passage
    expectEdit(() => patchPaper(a, { study: { ...answered, thesis: 'Translated', lang: 'ja' } }))
    expectEdit(() => patchPaper(a, { study: { ...answered, tree: { n1: [] } } })) // tidy
    expectEdit(() => patchPaper(a, { study: answered })) // undo tidy
    const n = changed.mock.calls.length
    patchPaper(a, { progress: { step: 'generate', chars: 100, startedAt: 'now' }, state: 'reviewing', error: undefined })
    patchPaper(a, { scanOnly: undefined, state: 'queued', scan: undefined }) // start/retry intent; result is shared on completion
    expect(changed).toHaveBeenCalledTimes(n)
    await adapter.apply(await adapter.snapshot())
    expect(changed).toHaveBeenCalledTimes(n)
    expectEdit(() => mutatePapers(current => current.filter(p => p.id !== a)))
  } finally { stop() }
})

it('rolls back apply metadata if the main checkpoint write fails', async () => {
  const adapter = createVaultAdapter()
  savePapers([paper()])
  const beforePapers = localStorage.getItem(STORAGE_KEY), beforeMeta = localStorage.getItem(VAULT_META_KEY)
  const remote = clone(await adapter.snapshot())
  remote.papers[a].updatedAt += 10
  remote.papers[a].value.title = 'Remote'
  const setItem = localStorage.setItem.bind(localStorage)
  vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
    if (key === STORAGE_KEY) throw new DOMException('full', 'QuotaExceededError')
    setItem(key, value)
  })
  expect(() => adapter.apply(remote)).toThrow()
  expect(localStorage.getItem(STORAGE_KEY)).toBe(beforePapers)
  expect(localStorage.getItem(VAULT_META_KEY)).toBe(beforeMeta)
})

it('initializes one legacy baseline before merge and accounts for later child dates', async () => {
  const adapter = createVaultAdapter(), initialized = Date.parse('2026-10-01T00:00:00Z')
  const clock = vi.spyOn(Date, 'now').mockReturnValue(initialized)
  await adapter.snapshot()
  expect(JSON.parse(localStorage.getItem(VAULT_META_KEY)!).baselineAt).toBe(initialized)
  clock.mockReturnValue(initialized + 100_000)
  const legacyStudy = study()
  legacyStudy.questions.push({ id: 'q', nodeId: 'n1', text: 'Later answer', askedAt: new Date(initialized + 10_000).toISOString(), model: 'provider' })
  const history = { ...review(), createdAt: new Date(initialized + 20_000).toISOString() }
  localStorage.setItem(STORAGE_KEY, JSON.stringify([paper(a, { study: legacyStudy, review: review(), history: [review(), history] })]))
  const snapshot = await createVaultAdapter().snapshot()
  expect(snapshot.papers[a].updatedAt).toBe(initialized)
  expect(snapshot.studies[a].updatedAt).toBe(initialized + 10_000)
  expect(snapshot.reviews[a].updatedAt).toBe(initialized + 20_000)
  expect(adapter.merge(snapshot, emptyState())).toEqual(snapshot)
})

it('skips records edited or deleted since the merge snapshot even with a higher remote revision', async () => {
  const adapter = createVaultAdapter()
  savePapers([paper(a, { study: study() }), paper(b)])
  const remote = clone(await adapter.snapshot())
  remote.studies[a].updatedAt += 100_000
  remote.studies[a].value.thesis = 'Remote study'
  remote.papers[b].updatedAt += 100_000
  remote.papers[b].value.title = 'Remote paper'
  patchPaper(a, { study: { ...study(), thesis: 'Concurrent study' } })
  mutatePapers(papers => papers.filter(p => p.id !== b))
  await adapter.apply(remote)
  expect(loadPapers().find(p => p.id === a)?.study?.thesis).toBe('Concurrent study')
  expect(loadPapers().find(p => p.id === b)).toBeUndefined()
  expect((await adapter.snapshot()).tombstones.papers[b]).toBeDefined()
})

it('preserves local tombstones when applying a checkpoint without them', async () => {
  const adapter = createVaultAdapter()
  savePapers([paper()])
  savePapers([])
  const deleted = await adapter.snapshot()
  await adapter.apply(emptyState())
  expect((await adapter.snapshot()).tombstones).toEqual(deleted.tombstones)
})

it('rejects invalid revisions and future nested timestamps', async () => {
  const adapter = createVaultAdapter()
  savePapers([paper(a, { review: review(), study: study() })])
  const snapshot = await adapter.snapshot(), now = Date.now()
  vi.spyOn(Date, 'now').mockReturnValue(now)
  for (const at of [-1, 0.5, Number.MAX_SAFE_INTEGER, now + MAX_FUTURE_MS + 1]) {
    const record = clone(snapshot); record.papers[a].updatedAt = at
    const tombstone = clone(snapshot); tombstone.tombstones.studies[a] = at
    expect(() => adapter.parse(record)).toThrow()
    expect(() => adapter.parse(tombstone)).toThrow()
  }
  const future = new Date(now + MAX_FUTURE_MS + 1).toISOString()
  for (const field of ['paper', 'review', 'history', 'study', 'question']) {
    const invalid = clone(snapshot)
    if (field === 'paper') invalid.papers[a].value.addedAt = future
    if (field === 'review') invalid.reviews[a].value.review!.createdAt = future
    if (field === 'history') invalid.reviews[a].value.history = [{ ...review(), createdAt: future }]
    if (field === 'study') invalid.studies[a].value.createdAt = future
    if (field === 'question') invalid.studies[a].value.questions.push({ id: 'q', nodeId: 'n1', text: 'Q', askedAt: future, model: 'provider' })
    expect(() => adapter.parse(invalid)).toThrow()
  }
})

it('repairs previously persisted unsafe clocks before a local revision bump', () => {
  savePapers([paper()])
  const meta = JSON.parse(localStorage.getItem(VAULT_META_KEY)!)
  meta.records.papers[a].updatedAt = Number.MAX_SAFE_INTEGER
  localStorage.setItem(VAULT_META_KEY, JSON.stringify(meta))
  expect(() => patchPaper(a, { title: 'Local edit' })).not.toThrow()
  expect(JSON.parse(localStorage.getItem(VAULT_META_KEY)!).records.papers[a].updatedAt).toBeLessThan(Date.now() + 1000)
})

it('rolls back a removal when writing its tombstone exceeds quota', async () => {
  const adapter = createVaultAdapter(), changed = vi.fn()
  savePapers([paper(a, { study: study(), review: review() })])
  const before = [localStorage.getItem(STORAGE_KEY), localStorage.getItem(VAULT_META_KEY)]
  const stop = adapter.subscribe(changed), setItem = localStorage.setItem.bind(localStorage)
  let failed = false
  vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
    if (!failed && key === VAULT_META_KEY && JSON.parse(value).tombstones.papers[a]) {
      failed = true
      expect(loadPapers()).toEqual([])
      throw new DOMException('full', 'QuotaExceededError')
    }
    setItem(key, value)
  })
  expect(() => savePapers([])).toThrow()
  expect([localStorage.getItem(STORAGE_KEY), localStorage.getItem(VAULT_META_KEY)]).toEqual(before)
  expect(changed).not.toHaveBeenCalled()
  stop()
})

it('rolls back a partial apply and retries failed rollbacks after other keys', async () => {
  const adapter = createVaultAdapter()
  savePapers([paper()])
  const remote = clone(await adapter.snapshot())
  remote.papers[a].value.title = 'Remote'
  remote.papers[a].updatedAt += 100
  const beforePapers = localStorage.getItem(STORAGE_KEY)!, beforeMeta = localStorage.getItem(VAULT_META_KEY)!
  const setItem = localStorage.setItem.bind(localStorage), writes: string[] = []
  let failed = false, rollbackFailed = false
  vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
    writes.push(key)
    if (key === VAULT_META_KEY && !failed && JSON.parse(value).source === 'apply') {
      failed = true
      throw new DOMException('full', 'QuotaExceededError')
    }
    if (failed && !rollbackFailed && key === VAULT_META_KEY && value === beforeMeta) {
      rollbackFailed = true
      throw new DOMException('full', 'QuotaExceededError')
    }
    setItem(key, value)
  })
  expect(() => adapter.apply(remote)).toThrow()
  expect(writes.slice(-3)).toEqual([VAULT_META_KEY, STORAGE_KEY, VAULT_META_KEY])
  expect(localStorage.getItem(STORAGE_KEY)).toBe(beforePapers)
  expect(localStorage.getItem(VAULT_META_KEY)).toBe(beforeMeta)
})

it('restores multiple keys in reverse order and retries each failed rollback once', () => {
  for (const key of ['one', 'two', 'three']) localStorage.setItem(key, 'old')
  const setItem = localStorage.setItem.bind(localStorage), writes: string[] = [], failed = new Set<string>()
  vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
    writes.push(`${key}:${value}`)
    if (value === 'new' && key === 'three') throw new DOMException('full', 'QuotaExceededError')
    if (value === 'old' && !failed.has(key)) { failed.add(key); throw new DOMException('full', 'QuotaExceededError') }
    setItem(key, value)
  })
  expect(() => writeStorage([['one', 'new'], ['two', 'new'], ['three', 'new']])).toThrow()
  expect(writes).toEqual(['one:new', 'two:new', 'three:new', 'three:old', 'two:old', 'one:old', 'three:old', 'two:old', 'one:old'])
  for (const key of ['one', 'two', 'three']) expect(localStorage.getItem(key)).toBe('old')
})

it('repairs queue state through parts.has after a partial PDF restore', async () => {
  const adapter = createVaultAdapter(), bytes = new TextEncoder().encode('%PDF-1.4\ncontent\n%%EOF')
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(n => n.toString(16).padStart(2, '0')).join('')
  savePapers([paper(hash, { state: 'error', error: 'PDF_MISSING', size: bytes.length })])
  const setItem = localStorage.setItem.bind(localStorage)
  const fail = vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
    if (key === STORAGE_KEY) throw new DOMException('full', 'QuotaExceededError')
    setItem(key, value)
  })
  await expect(adapter.parts!.write(`f:${hash}`, bytes)).rejects.toThrow()
  expect(await getPdf(hash)).toBeDefined()
  fail.mockRestore()
  Object.defineProperty(localStorage, 'setItem', { configurable: true, writable: true, value: setStorageItem })
  const refreshed = vi.fn()
  window.addEventListener('tc-papers:pdf-changed', refreshed)
  expect(await adapter.parts!.has(`f:${hash}`)).toBe(true)
  expect(refreshed).toHaveBeenCalledOnce()
  window.removeEventListener('tc-papers:pdf-changed', refreshed)
  expect(loadPapers()[0].state).toBe('queued')
  expect(loadPapers()[0].error).toBeUndefined()
  patchPaper(hash, { state: 'done' })
  await adapter.parts!.write(`f:${hash}`, bytes)
  expect(loadPapers()[0].state).toBe('done')
})

it('extracts inline attachments including history and restores them without visible placeholders', async () => {
  const adapter = createVaultAdapter(), url = 'data:image/png;base64,' + 'A'.repeat(40_000)
  savePapers([paper(a, { review: { ...review(), summary: `![image](${url})` }, history: [{ ...review(), summary: url }] })])
  const snapshot = await adapter.snapshot(), json = JSON.stringify(snapshot)
  expect(json).not.toContain(url)
  expect(json.length).toBeLessThan(8000)
  expect(Object.keys(snapshot.textParts!)).toHaveLength(1)
  expect(snapshot.reviews[a].value.history![0].summary).toContain('[[tc-papers:part:')
  const [id] = Object.keys(snapshot.textParts!), bytes = await adapter.parts!.read(id)
  expect(new TextDecoder().decode(bytes!)).toBe(url)
  expect(adapter.parts!.list(snapshot)).toContainEqual({ id, size: bytes!.length })
  localStorage.clear()
  vi.stubGlobal('indexedDB', new IDBFactory())
  const restored = createVaultAdapter(), changes = vi.fn(), stop = restored.subscribe(changes)
  await restored.apply(restored.parse(snapshot))
  expect(loadPapers()[0].review).toBeUndefined()
  expect(JSON.stringify(loadPapers())).not.toContain('[[tc-papers:part:')
  expect((await restored.snapshot()).reviews[a].value.review!.summary).toContain('[[tc-papers:part:')
  // Pending records survive reloading the adapter before their parts arrive.
  await createVaultAdapter().parts!.write(id, bytes!)
  expect(loadPapers()[0].review!.summary).toBe(`![image](${url})`)
  expect(loadPapers()[0].history![0].summary).toBe(url)
  expect(JSON.stringify(loadPapers())).not.toContain('[[tc-papers:part:')
  expect(changes).not.toHaveBeenCalled()
  expect(localStorage.getItem('tc-papers:vault-pending-v1')).toBeNull()
  stop()
})

it('does not overwrite edits made while a text part is missing or being read', async () => {
  const source = createVaultAdapter(), url = 'data:image/png;base64,' + 'B'.repeat(20_000)
  savePapers([paper(a, { review: { ...review(), summary: url } })])
  const snapshot = await source.snapshot(), id = Object.keys(snapshot.textParts!)[0], bytes = (await source.parts!.read(id))!
  localStorage.clear()
  vi.stubGlobal('indexedDB', new IDBFactory())
  const restored = createVaultAdapter()
  await restored.apply(snapshot)
  patchPaper(a, { review: { ...review(), summary: 'New local review' } })
  await restored.parts!.write(id, bytes)
  expect(loadPapers()[0].review!.summary).toBe('New local review')
  const target = createVaultAdapter()
  await target.snapshot()
  const restoring = target.apply(snapshot)
  patchPaper(a, { review: { ...review(), summary: 'Edited during attachment read' } })
  await restoring
  expect(loadPapers()[0].review!.summary).toBe('Edited during attachment read')
})

it('rolls back main records and metadata when persisting pending text parts fails', async () => {
  const source = createVaultAdapter(), url = 'data:image/png;base64,' + 'C'.repeat(20_000)
  savePapers([paper(a, { review: { ...review(), summary: url } })])
  const snapshot = await source.snapshot()
  localStorage.clear()
  vi.stubGlobal('indexedDB', new IDBFactory())
  savePapers([paper(b)])
  const restored = createVaultAdapter()
  await restored.snapshot()
  const before = [localStorage.getItem(STORAGE_KEY), localStorage.getItem(VAULT_META_KEY)]
  const setItem = localStorage.setItem.bind(localStorage)
  vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
    if (key === 'tc-papers:vault-pending-v1') throw new DOMException('full', 'QuotaExceededError')
    setItem(key, value)
  })
  await expect(restored.apply(snapshot)).rejects.toThrow()
  expect([localStorage.getItem(STORAGE_KEY), localStorage.getItem(VAULT_META_KEY)]).toEqual(before)
  expect(localStorage.getItem('tc-papers:vault-pending-v1')).toBeNull()
})
