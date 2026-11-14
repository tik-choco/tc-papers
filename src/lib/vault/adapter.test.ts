/// <reference types="node" />
import { Blob as NodeBlob } from 'node:buffer'
import { webcrypto } from 'node:crypto'
import { IDBFactory } from 'fake-indexeddb'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Paper, ReviewResult, Study } from '../../types'
import { getPdf, storePdf } from '../pdf'
import { loadPapers, mutatePapers, patchPaper, savePapers, STORAGE_KEY, subscribePapers } from '../store'
import { createVaultAdapter } from './adapter'
import { VAULT_META_KEY } from './metadata'
import { emptyState, RETENTION_MS } from './state'

const a = 'a'.repeat(64), b = 'b'.repeat(64)
const now = () => Date.now()
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

function review(title = 'Review'): ReviewResult {
  return {
    createdAt: '2026-01-02T00:00:00.000Z', model: 'provider', title, summary: 'Summary',
    strengths: ['Strength'], weaknesses: [], questions: [], fatalFlaws: [],
    criteria: Object.fromEntries(['soundness', 'evidence', 'novelty', 'significance', 'clarity', 'reproducibility']
      .map(id => [id, { score: 3, confidence: 2, rationale: 'Reason', evidence: [{ page: 1, quote: 'Evidence' }] }])) as ReviewResult['criteria'],
  }
}

function study(thesis = 'Thesis'): Study {
  return {
    createdAt: '2026-01-03T00:00:00.000Z', model: 'provider', thesis,
    nodes: [{ id: 'n1', kind: 'claim', label: 'Claim', summary: 'Summary', pages: [1] }], edges: [],
    tree: { n1: [{ id: 'p1', text: 'Point', page: 1, children: [] }] },
    questions: [{ id: 'q1', text: 'Why?', nodeId: 'n1', askedAt: '2026-01-04T00:00:00.000Z', model: 'provider' }],
    followUps: ['What next?'], lang: 'en',
  }
}

function paper(id = a, extra: Partial<Paper> = {}): Paper {
  return { id, name: 'paper.pdf', title: 'Paper', size: 10, addedAt: '2026-01-01T00:00:00.000Z', state: 'done', ...extra }
}

function storageCopy(): Record<string, string> {
  return Object.fromEntries(Array.from({ length: localStorage.length }, (_, i) => {
    const key = localStorage.key(i)!
    return [key, localStorage.getItem(key)!]
  }))
}
function restoreStorage(saved: Record<string, string>): void {
  localStorage.clear()
  for (const [key, value] of Object.entries(saved)) localStorage.setItem(key, value)
}

beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal('indexedDB', new IDBFactory())
  vi.stubGlobal('crypto', webcrypto)
  vi.stubGlobal('Blob', NodeBlob)
})

describe('vault adapter', () => {
  it('round trips legacy papers, reviews, scores and study trees through the real store', async () => {
    const original = paper(a, { review: review(), history: [review('Earlier')], score: { total: 72, decision: 'accept', version: 1 }, study: study() })
    localStorage.setItem(STORAGE_KEY, JSON.stringify([original]))
    const adapter = createVaultAdapter(), snapshot = await adapter.snapshot()
    expect(adapter.app).toBe('tc-papers')
    expect(adapter.schema).toBe('tc-papers/vault/1')
    expect(snapshot.reviews[a]?.value.history?.[0]?.title).toBe('Earlier')
    expect(snapshot.studies[a]?.value.tree.n1?.[0]?.text).toBe('Point')
    const decoded = adapter.parse(clone(snapshot))
    localStorage.clear()
    const refreshed = vi.fn(), unsubscribe = subscribePapers(refreshed)
    const changed = vi.fn(), stop = adapter.subscribe(changed)
    await adapter.apply(decoded)
    expect(refreshed).toHaveBeenCalledOnce()
    expect(changed).not.toHaveBeenCalled()
    expect(await adapter.snapshot()).toEqual(snapshot)
    expect(loadPapers()[0]).toMatchObject({ ...original, state: 'queued' })
    unsubscribe(); stop()
  })

  it('merges disjoint paper edits in either order and is idempotent', async () => {
    const adapter = createVaultAdapter()
    savePapers([paper(a), paper(b)])
    const initial = storageCopy()
    patchPaper(a, { title: 'Edited A' })
    const left = await adapter.snapshot()
    restoreStorage(initial)
    patchPaper(b, { title: 'Edited B' })
    const right = await adapter.snapshot()
    const merged = adapter.merge(left, right)
    expect(merged).toEqual(adapter.merge(right, left))
    expect(merged.papers[a]?.value.title).toBe('Edited A')
    expect(merged.papers[b]?.value.title).toBe('Edited B')
    expect(adapter.merge(merged, merged)).toEqual(merged)
    expect(adapter.merge(adapter.merge(left, right), right)).toEqual(merged)
  })

  it('keeps independent review and study edits on the same paper', async () => {
    const adapter = createVaultAdapter()
    savePapers([paper(a, { review: review(), study: study() })])
    const initial = storageCopy()
    patchPaper(a, { review: review('New review') })
    const left = await adapter.snapshot()
    restoreStorage(initial)
    patchPaper(a, { study: study('New study') })
    const right = await adapter.snapshot()
    const merged = adapter.merge(left, right)
    expect(merged).toEqual(adapter.merge(right, left))
    expect(merged.reviews[a]?.value.review?.title).toBe('New review')
    expect(merged.studies[a]?.value.thesis).toBe('New study')
    await adapter.apply(merged)
    expect(loadPapers()[0]?.review?.title).toBe('New review')
    expect(loadPapers()[0]?.study?.thesis).toBe('New study')
  })

  it('uses the later record and breaks equal timestamps deterministically', () => {
    const adapter = createVaultAdapter(), left = emptyState(), right = emptyState()
    left.papers[a] = { updatedAt: 100, value: { id: a, name: 'a.pdf', title: 'Older', size: 10, addedAt: '2026-01-01T00:00:00Z' } }
    right.papers[a] = { updatedAt: 101, value: { ...left.papers[a].value, title: 'Newer' } }
    expect(adapter.merge(left, right).papers[a]?.value.title).toBe('Newer')
    right.papers[a].updatedAt = 100
    expect(adapter.merge(left, right)).toEqual(adapter.merge(right, left))
  })

  it('records local deletions and does not resurrect stale records', async () => {
    const adapter = createVaultAdapter()
    savePapers([paper(a, { review: review(), study: study() })])
    const stale = await adapter.snapshot()
    savePapers([])
    const deleted = await adapter.snapshot()
    expect(deleted.tombstones.papers[a]).toBeGreaterThan(stale.papers[a]!.updatedAt)
    expect(deleted.tombstones.reviews[a]).toBeDefined()
    expect(deleted.tombstones.studies[a]).toBeDefined()
    const merged = adapter.merge(deleted, stale)
    expect(merged).toEqual(adapter.merge(stale, deleted))
    expect(merged.papers[a]).toBeUndefined()
    expect(merged.reviews[a]).toBeUndefined()
    expect(merged.studies[a]).toBeUndefined()
    await adapter.apply(merged)
    expect(loadPapers()).toEqual([])
    savePapers([paper(a)])
    const readded = await adapter.snapshot()
    expect(adapter.merge(readded, deleted).papers[a]).toBeDefined()
    expect(adapter.merge(readded, stale).reviews[a]).toBeUndefined()
  })

  it('tombstones removed review and study records without deleting their paper', async () => {
    const adapter = createVaultAdapter()
    savePapers([paper(a, { review: review(), study: study() })])
    const stale = await adapter.snapshot()
    patchPaper(a, { review: undefined, study: undefined })
    const deleted = await adapter.snapshot(), merged = adapter.merge(stale, deleted)
    expect(merged.papers[a]).toBeDefined()
    expect(merged.reviews[a]).toBeUndefined()
    expect(merged.studies[a]).toBeUndefined()
    expect(merged.tombstones.reviews[a]).toBeDefined()
    expect(merged.tombstones.studies[a]).toBeDefined()
  })

  it('keeps a study edited after another device deleted its paper', async () => {
    const adapter = createVaultAdapter()
    savePapers([paper(a, { study: study() })])
    const initial = storageCopy()
    savePapers([])
    const deleted = await adapter.snapshot()
    restoreStorage(initial)
    patchPaper(a, { study: study('Later study') })
    const edited = await adapter.snapshot()
    edited.studies[a]!.updatedAt = deleted.tombstones.papers[a]! + 100
    const merged = adapter.merge(deleted, edited)
    expect(merged).toEqual(adapter.merge(edited, deleted))
    expect(merged.papers[a]).toBeDefined()
    expect(merged.studies[a]?.value.thesis).toBe('Later study')
    await adapter.apply(merged)
    expect(loadPapers()[0]?.study?.thesis).toBe('Later study')
  })

  it('preserves tombstones during pure merges and prunes only on snapshot', async () => {
    const adapter = createVaultAdapter(), deleted = emptyState(), stale = emptyState()
    deleted.tombstones.papers[a] = now() - RETENTION_MS - 60_000
    deleted.tombstones.papers[b] = now() - 1000
    stale.papers[a] = { updatedAt: deleted.tombstones.papers[a]! - 1, value: { id: a, name: 'a.pdf', title: 'A', size: 10, addedAt: '2026-01-01T00:00:00Z' } }
    const merged = adapter.merge(deleted, stale)
    expect(merged.papers[a]).toBeUndefined()
    expect(merged.tombstones.papers[a]).toBeDefined()
    expect(merged.tombstones.papers[b]).toBeDefined()
    expect(adapter.merge(deleted, deleted)).toEqual(deleted)
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now() + RETENTION_MS * 2)
    expect(adapter.merge(deleted, stale)).toEqual(merged)
    clock.mockRestore()
    await adapter.apply(merged)
    expect((await adapter.snapshot()).tombstones.papers[a]).toBeUndefined()
    expect((await adapter.snapshot()).tombstones.papers[b]).toBeDefined()
  })

  it('rejects malformed, dangerous and oversized states', async () => {
    const adapter = createVaultAdapter()
    savePapers([paper(a, { review: review(), study: study() })])
    const valid = await adapter.snapshot()
    const invalid: unknown[] = [null, [], {}, { ...valid, v: 2 }, { ...valid, extra: 'secret' },
      { ...valid, papers: { bad: valid.papers[a] } },
      { ...valid, papers: { [a]: { ...valid.papers[a], updatedAt: -1 } } },
      { ...valid, papers: { [a]: { ...valid.papers[a], value: { ...valid.papers[a]!.value, size: 100_000_000 } } } },
      { ...valid, studies: { [a]: { ...valid.studies[a], value: { ...valid.studies[a]!.value, secret: 'x' } } } },
      { ...valid, reviews: { [a]: { ...valid.reviews[a], value: { review: { ...review(), summary: 'x'.repeat(1_000_001) } } } } },
      JSON.parse('{"v":1,"papers":{},"reviews":{},"studies":{},"tombstones":{"papers":{},"reviews":{},"studies":{}},"__proto__":{}}')]
    const cyclic: Record<string, unknown> = {}; cyclic.self = cyclic; invalid.push(cyclic)
    for (const value of invalid) expect(() => adapter.parse(value)).toThrow()
    expect(adapter.parse(valid)).toEqual(valid)
  })

  it('does not replace unreadable local papers or corrupt deletion metadata', async () => {
    const adapter = createVaultAdapter()
    localStorage.setItem(STORAGE_KEY, '{broken')
    expect(() => adapter.snapshot()).toThrow()
    expect(() => adapter.apply(emptyState())).toThrow()
    expect(localStorage.getItem(STORAGE_KEY)).toBe('{broken')
    localStorage.setItem(STORAGE_KEY, JSON.stringify([paper(a)]))
    localStorage.setItem(VAULT_META_KEY, '{broken')
    expect(() => adapter.snapshot()).toThrow()
    expect(() => savePapers([])).toThrow()
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!)).toHaveLength(1)
  })

  it('excludes secrets, preferences, cache fields and unknown nested fields', async () => {
    const adapter = createVaultAdapter()
    localStorage.setItem('tc-shared-llm-config-v1', JSON.stringify({ apiKey: 'do-not-copy' }))
    localStorage.setItem('tc-vault:settings-v1', JSON.stringify({ code: 'secret-vault-code' }))
    localStorage.setItem('tc-papers:ai-v1', JSON.stringify({ token: 'private-token' }))
    localStorage.setItem('tc-papers:theme', 'dark')
    const unsafe = { ...review(), apiKey: 'nested-secret' }
    savePapers([paper(a, { review: unsafe, progress: { step: 'send', startedAt: 'now' }, scan: { pages: 1, scannedPages: 1, ocrPages: 0, ocrFailed: 0, chars: 5, truncated: false }, error: 'transient', ...({ token: 'paper-secret' } as object) })])
    const json = JSON.stringify(await adapter.snapshot())
    for (const secret of ['do-not-copy', 'secret-vault-code', 'private-token', 'nested-secret', 'paper-secret', 'progress', 'scannedPages']) expect(json).not.toContain(secret)
  })

  it('notifies for local shared edits but not progress, restore, or cross-tab restore events', async () => {
    const adapter = createVaultAdapter(), changed = vi.fn(), stop = adapter.subscribe(changed)
    savePapers([paper(a)])
    expect(changed).toHaveBeenCalledTimes(1)
    patchPaper(a, { progress: { step: 'scan', startedAt: 'now' } })
    expect(changed).toHaveBeenCalledTimes(1)
    const state = await adapter.snapshot(), next = clone(state)
    next.papers[a]!.updatedAt++
    next.papers[a]!.value.title = 'Restored'
    const before = localStorage.getItem(STORAGE_KEY)
    await adapter.apply(next)
    expect(changed).toHaveBeenCalledTimes(1)
    window.dispatchEvent(new StorageEvent('storage', { key: STORAGE_KEY, oldValue: before, newValue: localStorage.getItem(STORAGE_KEY) }))
    expect(changed).toHaveBeenCalledTimes(1)
    patchPaper(a, { title: 'Local' })
    expect(changed).toHaveBeenCalledTimes(2)
    stop()
    patchPaper(a, { title: 'After unsubscribe' })
    expect(changed).toHaveBeenCalledTimes(2)
  })

  it('notifies a different tab about local edits and preserves local-only fields on restore', async () => {
    const adapter = createVaultAdapter()
    savePapers([{ ...paper(a), localOnly: 'keep' } as Paper])
    const previous = localStorage.getItem(STORAGE_KEY)
    const state = clone(await adapter.snapshot())
    state.papers[a]!.updatedAt++
    state.papers[a]!.value.title = 'Restored'
    await adapter.apply(state)
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!)[0].localOnly).toBe('keep')
    const changed = vi.fn(), stop = adapter.subscribe(changed)
    patchPaper(a, { title: 'Edited' })
    changed.mockClear()
    window.dispatchEvent(new StorageEvent('storage', { key: STORAGE_KEY, oldValue: previous, newValue: localStorage.getItem(STORAGE_KEY) }))
    expect(changed).toHaveBeenCalledOnce()
    stop()
  })

  it('does not lose an edit made after the controller took its snapshot', async () => {
    const adapter = createVaultAdapter()
    savePapers([paper(a), paper(b)])
    const remote = clone(await adapter.snapshot())
    remote.papers[b]!.updatedAt += 100
    remote.papers[b]!.value.title = 'Remote B'
    patchPaper(a, { title: 'Local A' })
    await adapter.apply(remote)
    expect(loadPapers().find(p => p.id === a)?.title).toBe('Local A')
    expect(loadPapers().find(p => p.id === b)?.title).toBe('Remote B')
  })

  it('lists, reads, validates and restores PDF parts without sending cache text', async () => {
    const bytes = new TextEncoder().encode('%PDF-1.4\ncontent\n%%EOF')
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource))].map(n => n.toString(16).padStart(2, '0')).join('')
    const id = `f:${hash}`, adapter = createVaultAdapter(), parts = adapter.parts!
    await storePdf({ id: hash, blob: new Blob([bytes as BlobPart], { type: 'application/pdf' }), text: 'cached text' })
    savePapers([paper(hash, { size: bytes.length })])
    const state = await adapter.snapshot()
    expect(parts.list(state)).toEqual([{ id, size: bytes.length }])
    expect(await parts.has(id)).toBe(true)
    expect(await parts.read(id)).toEqual(bytes)
    expect(JSON.stringify(state)).not.toContain('cached text')
    vi.stubGlobal('indexedDB', new IDBFactory())
    expect(await parts.has(id)).toBe(false)
    expect(await parts.read(id)).toBeNull()
    const changed = vi.fn(), refreshed = vi.fn(), stop = adapter.subscribe(changed)
    window.addEventListener('tc-papers:pdf-changed', refreshed)
    await parts.write(id, bytes)
    expect(await parts.has(id)).toBe(true)
    expect(await parts.read(id)).toEqual(bytes)
    expect((await getPdf(hash))?.text).toBe('')
    expect(loadPapers()[0]).toMatchObject({ state: 'queued', scanOnly: true })
    expect(changed).not.toHaveBeenCalled()
    expect(refreshed).toHaveBeenCalledOnce()
    await expect(parts.write(id, new Uint8Array([1, 2]))).rejects.toThrow()
    await expect(parts.write('f:not-a-hash', bytes)).rejects.toThrow()
    stop(); window.removeEventListener('tc-papers:pdf-changed', refreshed)
  })

  it('persists the initialization baseline and creates clocks for future edits', async () => {
    const adapter = createVaultAdapter()
    localStorage.setItem(STORAGE_KEY, JSON.stringify([paper(a)]))
    const initializedAt = Date.now()
    const before = await adapter.snapshot()
    expect(before.papers[a]!.updatedAt).toBeGreaterThanOrEqual(initializedAt)
    expect(before.papers[a]!.updatedAt).toBe(JSON.parse(localStorage.getItem(VAULT_META_KEY)!).baselineAt)
    expect(localStorage.getItem(VAULT_META_KEY)).toBeTruthy()
    mutatePapers(papers => papers.map(p => ({ ...p, title: 'Edited' })))
    const after = await adapter.snapshot()
    expect(after.papers[a]!.updatedAt).toBeGreaterThan(before.papers[a]!.updatedAt)
  })

  it('does not resurrect a legacy paper observed after a newer deletion', async () => {
    const adapter = createVaultAdapter(), deleted = emptyState()
    localStorage.setItem(STORAGE_KEY, JSON.stringify([paper(a, { study: study() })]))
    const legacy = await adapter.snapshot()
    deleted.tombstones.papers[a] = Math.max(legacy.papers[a]!.updatedAt, legacy.studies[a]!.updatedAt) + 1
    const merged = adapter.merge(legacy, deleted)
    expect(merged.papers[a]).toBeUndefined()
    expect(merged.studies[a]).toBeUndefined()
  })
})
