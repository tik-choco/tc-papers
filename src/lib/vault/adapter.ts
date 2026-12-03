import type { Paper } from '../../types'
import { getPdf, MAX_PDF_SIZE, storeRestoredPdf, storeVaultPart } from '../pdf'
import { applyVaultPapers, loadPapersForVault, mutatePapers, subscribePaperEdits } from '../store'
import { snapshotMetadata } from './metadata'
import { emptyState, fingerprint, KINDS, stableStringify, type RecordKind, type Tombstones, type VaultRecord, type VaultState } from './state'
import type { VaultAdapter } from './types'
import { parseVaultState } from './validate'
import { extractTextParts, hashBytes, hydrateTextParts, isTextPart, readTextPart, withTextParts } from './text-parts'

export type { VaultState } from './state'

interface Revisions {
  v: 1
  records: Record<RecordKind, Record<string, { updatedAt: number; signature: string }>>
  tombstones: Tombstones
}

function revisions(state: VaultState): Revisions {
  const records: Revisions['records'] = { papers: {}, reviews: {}, studies: {} }
  for (const kind of KINDS) for (const [id, record] of Object.entries(state[kind])) {
    records[kind][id] = { updatedAt: record.updatedAt, signature: fingerprint(record.value) }
  }
  return { v: 1, records, tombstones: state.tombstones }
}

function mergeStates(local: VaultState, remote: VaultState): VaultState {
  if (stableStringify(local) === stableStringify(remote)) return local
  const result = emptyState()
  for (const kind of KINDS) {
    const target = result[kind] as Record<string, VaultRecord<unknown>>
    const a = local[kind] as Record<string, VaultRecord<unknown>>
    const b = remote[kind] as Record<string, VaultRecord<unknown>>
    for (const id of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
      const left = a[id], right = b[id]
      if (!left) target[id] = right!
      else if (!right) target[id] = left
      else if (left.updatedAt !== right.updatedAt) target[id] = left.updatedAt > right.updatedAt ? left : right
      else target[id] = stableStringify(left.value) >= stableStringify(right.value) ? left : right
    }
    const left = local.tombstones[kind], right = remote.tombstones[kind]
    for (const id of [...new Set([...Object.keys(left), ...Object.keys(right)])].sort()) {
      result.tombstones[kind][id] = Math.max(left[id] ?? 0, right[id] ?? 0)
    }
  }

  // A later review or study keeps its paper alive after a concurrent deletion.
  for (const kind of ['reviews', 'studies'] as const) for (const [id, record] of Object.entries(result[kind])) {
    const deletedAt = Math.max(result.tombstones.papers[id] ?? -1, result.tombstones[kind][id] ?? -1)
    if (record.updatedAt <= deletedAt || !result.papers[id]) delete result[kind][id]
  }
  for (const [id, record] of Object.entries(result.papers)) {
    const deletedAt = result.tombstones.papers[id] ?? -1
    if (record.updatedAt <= deletedAt && !result.reviews[id] && !result.studies[id]) delete result.papers[id]
  }

  const sizes = { ...local.textParts }
  for (const [id, size] of Object.entries(remote.textParts ?? {})) sizes[id] = Math.max(sizes[id] ?? 0, size)
  return withTextParts(result, sizes)
}

function prepareState(stored: Paper[], next: VaultState, expected?: Revisions, missing = new Set<string>()): { papers: Paper[]; state: VaultState } {
  const local = snapshotMetadata(stored, false)
  const currentRevisions = revisions(local)
  const state = mergeStates(local, next)
  if (expected) for (const kind of KINDS) {
    const records = state[kind] as Record<string, VaultRecord<unknown>>
    for (const id of new Set([...Object.keys(expected.records[kind]), ...Object.keys(local[kind]), ...Object.keys(local.tombstones[kind])])) {
      if (!local[kind][id] && local.tombstones[kind][id] === undefined) continue
      if (stableStringify([expected.records[kind][id] ?? null, expected.tombstones[kind][id] ?? null])
          === stableStringify([currentRevisions.records[kind][id] ?? null, local.tombstones[kind][id] ?? null])) continue
      if (local[kind][id]) records[id] = local[kind][id]!
      else delete records[id]
      if (kind !== 'papers' && local[kind][id] && local.papers[id]) state.papers[id] = local.papers[id]!
    }
  }
  for (const kind of KINDS) for (const id of Object.keys(state[kind])) {
    if (!missing.has(`${kind}:${id}`)) continue
    const records = state[kind] as Record<string, VaultRecord<unknown>>
    if (local[kind][id]) records[id] = local[kind][id]!
    else delete records[id]
  }
  for (const kind of ['reviews', 'studies'] as const) for (const id of Object.keys(state[kind])) {
    if (!state.papers[id]) delete state[kind][id]
  }
  const current = new Map(stored.map(p => [p.id, p]))
  const papers: Paper[] = Object.values(state.papers)
    .sort((a, b) => b.value.addedAt.localeCompare(a.value.addedAt) || a.value.id.localeCompare(b.value.id))
    .map(({ value }) => {
      const old = current.get(value.id), review = state.reviews[value.id]?.value, study = state.studies[value.id]?.value
      const paper: Paper = old ? { ...old, ...value } : { ...value, state: 'queued', scanOnly: true }
      delete paper.review; delete paper.history; delete paper.score; delete paper.study
      Object.assign(paper, review, study ? { study } : {})
      if (old && (old.state === 'scanned' || old.state === 'done')) paper.state = review?.review ? 'done' : 'scanned'
      return paper
    })
  papers.unshift(...stored.filter(p => p.sample))
  return { papers, state }
}

function partId(id: string): string {
  if (!/^f:[a-f0-9]{64}$/.test(id)) throw new Error('Invalid PDF part id')
  return id.slice(2)
}

async function readPart(id: string): Promise<Uint8Array | null> {
  const hash = partId(id)
  const text = await readTextPart(id)
  if (text) return text
  const stored = await getPdf(hash)
  if (!stored || !stored.blob || stored.blob.size > MAX_PDF_SIZE || !stored.blob.size) return null
  const bytes = new Uint8Array(await stored.blob.arrayBuffer())
  return await hashBytes(bytes) === hash ? bytes : null
}

async function writePart(id: string, bytes: Uint8Array): Promise<void> {
  const hash = partId(id)
  if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > MAX_PDF_SIZE) throw new Error('Invalid PDF part')
  const copy = bytes.slice()
  if (await hashBytes(copy) !== hash) throw new Error('Invalid vault part')
  if (new TextDecoder().decode(copy.subarray(0, 5)).toLowerCase() === 'data:') {
    if (!isTextPart(copy)) throw new Error('Invalid text part')
    await storeVaultPart(id, copy)
    return
  }
  if (!new TextDecoder().decode(copy.subarray(0, 1024)).includes('%PDF-')) throw new Error('Invalid PDF part')
  const existing = await readPart(id)
  if (!existing) {
    await storeRestoredPdf({ id: hash, blob: new Blob([copy as BlobPart], { type: 'application/pdf' }), text: '' })
  }
  recoverPdf(hash, !existing)
  window.dispatchEvent(new CustomEvent('tc-papers:pdf-changed', { detail: { id: hash } }))
}

function recoverPdf(hash: string, fresh = false): boolean {
  const needsRecovery = (p: Paper) => p.id === hash && (fresh || p.error === 'PDF_MISSING')
  if (!loadPapersForVault().some(needsRecovery)) return false
  mutatePapers(papers => papers.map(p => needsRecovery(p)
    ? { ...p, state: 'queued', scanOnly: true, progress: undefined, error: undefined, scan: undefined } : p))
  return true
}

export function createVaultAdapter(): VaultAdapter<VaultState> {
  let expected: Revisions | undefined
  const pendingKey = 'tc-papers:vault-pending-v1'
  const readPending = (): { state: VaultState; baseline: Revisions; raw: string } | null => {
    const raw = localStorage.getItem(pendingKey)
    if (!raw) return null
    const value = JSON.parse(raw) as { state: unknown; baseline: Revisions }
    if (!value.baseline || value.baseline.v !== 1 || !value.baseline.records || !value.baseline.tombstones
        || KINDS.some(kind => !value.baseline.records[kind] || !value.baseline.tombstones[kind])) throw new Error('Invalid pending vault state')
    return { state: parseVaultState(value.state), baseline: value.baseline, raw }
  }
  const apply = (next: VaultState, baseline = expected, pendingRevision?: string): void | Promise<void> => {
    if (!next.textParts) {
      applyVaultPapers(stored => prepareState(stored, next, baseline), [[pendingKey, null]])
      return
    }
    const captured = baseline ?? revisions(snapshotMetadata(loadPapersForVault(), false))
    return (async () => {
      const hydrated = await hydrateTextParts(next)
      if (pendingRevision !== undefined && localStorage.getItem(pendingKey) !== pendingRevision) return
      // Re-read revisions after every asynchronous attachment read.
      const pending = hydrated.missing.size ? JSON.stringify({ state: next, baseline: captured }) : null
      applyVaultPapers(stored => prepareState(stored, hydrated.state, captured, hydrated.missing), [[pendingKey, pending]])
    })()
  }
  const resumePending = async (): Promise<void> => {
    const pending = readPending()
    if (pending) await apply(pending.state, pending.baseline, pending.raw)
  }
  return {
    app: 'tc-papers',
    schema: 'tc-papers/vault/1',
    snapshot: () => {
      const stored = loadPapersForVault()
      const local = snapshotMetadata(stored)
      expected = revisions(local)
      const pending = readPending()
      const state = pending ? prepareState(stored, pending.state, pending.baseline).state : local
      const extracted = extractTextParts(state)
      return extracted instanceof Promise ? extracted.then(parseVaultState) : parseVaultState(extracted)
    },
    parse: parseVaultState,
    merge: mergeStates,
    apply: next => apply(parseVaultState(next)),
    subscribe: subscribePaperEdits,
    parts: {
      list: state => [...Object.values(state.papers).map(({ value }) => ({ id: `f:${value.id}`, size: value.size })),
        ...Object.entries(state.textParts ?? {}).map(([id, size]) => ({ id, size }))].sort((a, b) => a.id.localeCompare(b.id)),
      read: readPart,
      has: async id => {
        if (!(await readPart(id))) return false
        if (!(await readTextPart(id)) && recoverPdf(partId(id))) {
          window.dispatchEvent(new CustomEvent('tc-papers:pdf-changed', { detail: { id: partId(id) } }))
        }
        await resumePending()
        return true
      },
      write: async (id, bytes) => { await writePart(id, bytes); await resumePending() },
    },
  }
}
