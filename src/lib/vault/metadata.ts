import type { Paper } from '../../types'
import { validClock } from './clock'
import { emptyTombstones, fingerprint, KINDS, projectPaper, RETENTION_MS, type RecordKind, type Tombstones, type VaultState } from './state'

export const VAULT_META_KEY = 'tc-papers:vault-meta-v1'
interface Clock { updatedAt: number; signature: string }
type Clocks = Record<RecordKind, Record<string, Clock>>
interface Metadata { v: 1; baselineAt: number; records: Clocks; tombstones: Tombstones; source: 'local' | 'apply' }
type Values = Record<RecordKind, Record<string, unknown>>

const emptyClocks = (): Clocks => ({ papers: {}, reviews: {}, studies: {} })
const emptyMetadata = (): Metadata => ({ v: 1, baselineAt: Date.now(), records: emptyClocks(), tombstones: emptyTombstones(), source: 'local' })
const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const isClock = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
const isId = (id: string) => /^[a-f0-9]{64}$/.test(id)

// Prepare metadata without consuming storage before a paper removal can free space.
function readMetadata(): Metadata {
  const saved = localStorage.getItem(VAULT_META_KEY)
  if (saved === null) return emptyMetadata()
  let raw: unknown
  try { raw = JSON.parse(saved) } catch { throw new Error('Invalid local vault metadata') }
  if (!isObject(raw) || raw.v !== 1 || !isObject(raw.records) || !isObject(raw.tombstones)
      || (raw.source !== 'local' && raw.source !== 'apply')) throw new Error('Invalid local vault metadata')
  const result = emptyMetadata()
  if (validClock(raw.baselineAt)) result.baselineAt = raw.baselineAt
  result.source = raw.source
  for (const kind of KINDS) {
    const clocks = raw.records[kind], tombstones = raw.tombstones[kind]
    if (!isObject(clocks) || !isObject(tombstones)) throw new Error('Invalid local vault metadata')
    for (const [id, item] of Object.entries(clocks)) {
      if (!isId(id) || !isObject(item) || !isClock(item.updatedAt) || typeof item.signature !== 'string' || item.signature.length >= 100) {
        throw new Error('Invalid local vault metadata')
      }
      result.records[kind][id] = { updatedAt: validClock(item.updatedAt) ? item.updatedAt : Date.now(), signature: item.signature }
    }
    for (const [id, at] of Object.entries(tombstones)) {
      if (!isId(id) || !isClock(at)) throw new Error('Invalid local vault metadata')
      result.tombstones[kind][id] = validClock(at) ? at : Date.now()
    }
  }
  return result
}

function project(papers: Paper[]): Values {
  const values: Values = { papers: {}, reviews: {}, studies: {} }
  for (const paper of papers) {
    if (paper.sample) continue
    const projected = projectPaper(paper)
    for (const kind of KINDS) if (projected[kind] !== undefined) values[kind][paper.id] = projected[kind]
  }
  return values
}

function nextClock(meta: Metadata): number {
  let highest = Date.now() - 1
  for (const kind of KINDS) {
    for (const clock of Object.values(meta.records[kind])) highest = Math.max(highest, clock.updatedAt)
    for (const at of Object.values(meta.tombstones[kind])) highest = Math.max(highest, at)
  }
  return highest + 1
}

function legacyClock(value: unknown, baseline: number): number {
  let latest = baseline
  const visit = (item: unknown): void => {
    if (!item || typeof item !== 'object') return
    for (const [key, child] of Object.entries(item)) {
      if (['addedAt', 'createdAt', 'askedAt', 'updatedAt'].includes(key)) {
        const at = typeof child === 'string' ? Date.parse(child) : child
        if (validClock(at)) latest = Math.max(latest, at)
      } else if (child && typeof child === 'object') visit(child)
    }
  }
  visit(value)
  return latest
}

function prune(meta: Metadata): boolean {
  let changed = false
  const cutoff = Date.now() - RETENTION_MS
  for (const kind of KINDS) for (const [id, at] of Object.entries(meta.tombstones[kind])) {
    if (at < cutoff) { delete meta.tombstones[kind][id]; changed = true }
  }
  return changed
}

function reconcile(meta: Metadata, values: Values): boolean {
  let changed = false
  let clock: number | undefined
  const changedAt = () => clock ??= nextClock(meta)
  for (const kind of KINDS) {
    for (const [id, value] of Object.entries(values[kind])) {
      const signature = fingerprint(value), old = meta.records[kind][id]
      if (!old) {
        const updatedAt = meta.tombstones[kind][id] !== undefined || meta.tombstones.papers[id] !== undefined
          ? changedAt() : legacyClock(value, meta.baselineAt)
        meta.records[kind][id] = { updatedAt, signature }; changed = true
      } else if (old.signature !== signature) {
        meta.records[kind][id] = { updatedAt: changedAt(), signature }; changed = true
      }
    }
    for (const id of Object.keys(meta.records[kind])) if (!(id in values[kind])) {
      meta.tombstones[kind][id] = changedAt()
      delete meta.records[kind][id]; changed = true
    }
  }
  return changed
}

export function snapshotMetadata(papers: Paper[], pruneExpired = true): VaultState {
  const meta = readMetadata(), values = project(papers)
  const changed = reconcile(meta, values)
  if ((pruneExpired && prune(meta)) || changed) {
    meta.source = 'local'
  }
  const serialized = JSON.stringify(meta)
  if (localStorage.getItem(VAULT_META_KEY) !== serialized) localStorage.setItem(VAULT_META_KEY, serialized)
  const state: VaultState = { v: 1, papers: {}, reviews: {}, studies: {}, tombstones: meta.tombstones }
  for (const kind of KINDS) for (const [id, value] of Object.entries(values[kind])) {
    // The projections and clock maps are built together above.
    ;(state[kind] as Record<string, { updatedAt: number; value: unknown }>)[id] = { updatedAt: meta.records[kind][id]!.updatedAt, value }
  }
  return state
}

export function prepareLocalPaperWrite(before: Paper[], after: Paper[]): { changed: boolean; metadata: string } {
  const meta = readMetadata()
  const old = project(before), next = project(after)
  let metaChanged = reconcile(meta, old), changed = false
  let clock: number | undefined
  for (const kind of KINDS) {
    for (const id of new Set([...Object.keys(old[kind]), ...Object.keys(next[kind])])) {
      const oldValue = old[kind][id], newValue = next[kind][id]
      if (oldValue !== undefined && newValue !== undefined && fingerprint(oldValue) === fingerprint(newValue)) continue
      const at = clock ??= nextClock(meta)
      if (newValue === undefined) { delete meta.records[kind][id]; meta.tombstones[kind][id] = at }
      else meta.records[kind][id] = { updatedAt: at, signature: fingerprint(newValue) }
      changed = metaChanged = true
    }
  }
  if (metaChanged) meta.source = 'local'
  return { changed, metadata: JSON.stringify(meta) }
}

export function appliedMetadata(state: VaultState): string {
  const previous = readMetadata(), meta = emptyMetadata()
  meta.baselineAt = previous.baselineAt
  meta.source = 'apply'
  for (const kind of KINDS) for (const id of new Set([...Object.keys(previous.tombstones[kind]), ...Object.keys(state.tombstones[kind])])) {
    meta.tombstones[kind][id] = Math.max(previous.tombstones[kind][id] ?? 0, state.tombstones[kind][id] ?? 0)
  }
  for (const kind of KINDS) for (const [id, record] of Object.entries(state[kind])) {
    meta.records[kind][id] = { updatedAt: record.updatedAt, signature: fingerprint(record.value) }
  }
  return JSON.stringify(meta)
}

export function isAppliedPaperState(papers: Paper[]): boolean {
  let meta: Metadata
  try { meta = readMetadata() } catch { return false }
  if (meta.source !== 'apply') return false
  const values = project(papers)
  return KINDS.every(kind => Object.keys(values[kind]).length === Object.keys(meta.records[kind]).length
    && Object.entries(values[kind]).every(([id, value]) => meta.records[kind][id]?.signature === fingerprint(value)))
}

export function sharedPapersChanged(before: Paper[], after: Paper[]): boolean {
  const a = project(before), b = project(after)
  return KINDS.some(kind => Object.keys(a[kind]).length !== Object.keys(b[kind]).length
    || Object.entries(a[kind]).some(([id, value]) => b[kind][id] === undefined || fingerprint(value) !== fingerprint(b[kind][id])))
}
