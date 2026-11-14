import type { Paper } from '../types'
import { isStudy } from './study'
import { appliedMetadata, isAppliedPaperState, prepareLocalPaperWrite, sharedPapersChanged, VAULT_META_KEY } from './vault/metadata'
import type { VaultState } from './vault/state'
import { writeStorage } from './vault/storage'

export const STORAGE_KEY = 'tc-papers:reviews-v1'
const CHANGE_EVENT = 'tc-papers:reviews-changed'
const STATES = ['queued', 'scanning', 'scanned', 'reviewing', 'done', 'error']

function isPaper(value: unknown): value is Paper {
  if (!value || typeof value !== 'object') return false
  const p = value as Record<string, unknown>
  return typeof p.id === 'string' && /^[a-f0-9]{64}$/.test(p.id) && typeof p.name === 'string' && typeof p.title === 'string'
    && typeof p.size === 'number' && typeof p.addedAt === 'string' && STATES.includes(p.state as string)
}

function parsePapers(raw: string | null): Paper[] {
  if (!raw) return []
  try {
    const value: unknown = JSON.parse(raw)
    // Drop malformed progress/history entries rather than trusting stored data.
    return Array.isArray(value) ? value.filter(isPaper).map(p => ({
      ...p,
      progress: typeof p.progress === 'object' && p.progress ? p.progress : undefined,
      history: Array.isArray(p.history) ? p.history.filter(r => r && typeof r === 'object' && r.criteria) : undefined,
      study: isStudy(p.study) ? p.study : undefined,
    })) : []
  } catch { return [] }
}

export function loadPapers(): Paper[] {
  try { return parsePapers(localStorage.getItem(STORAGE_KEY)) } catch { return [] }
}

export function loadPapersForVault(): Paper[] {
  const raw = localStorage.getItem(STORAGE_KEY)
  if (raw === null) return []
  const value: unknown = JSON.parse(raw)
  if (!Array.isArray(value) || !value.every(isPaper) || new Set(value.map(p => p.id)).size !== value.length
      || value.some(p => (p.study !== undefined && !isStudy(p.study))
        || (p.history !== undefined && (!Array.isArray(p.history) || p.history.some(r => !r || typeof r !== 'object' || !r.criteria))))) {
    throw new Error('Invalid local paper data')
  }
  return parsePapers(raw)
}

export function savePapers(papers: Paper[]): void {
  const tracking = prepareLocalPaperWrite(loadPapers(), papers)
  // Removing a paper frees space before its tombstone is committed.
  writeStorage([[STORAGE_KEY, JSON.stringify(papers)], [VAULT_META_KEY, tracking.metadata]])
  window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: { source: 'local', sharedChanged: tracking.changed } }))
}

export function applyVaultPapers(prepare: (current: Paper[]) => { papers: Paper[]; state: VaultState }, extra: [string, string | null][] = []): void {
  for (let attempt = 0; ; attempt++) {
    const original = localStorage.getItem(STORAGE_KEY)
    const { papers, state } = prepare(loadPapersForVault())
    const metadata = appliedMetadata(state), serialized = JSON.stringify(papers)
    // All records share one key. Check its revision and commit synchronously.
    if (localStorage.getItem(STORAGE_KEY) !== original) {
      if (attempt >= 3) throw new Error('Paper data changed during restore')
      continue
    }
    writeStorage([[STORAGE_KEY, serialized], [VAULT_META_KEY, metadata], ...extra])
    break
  }
  window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: { source: 'vault', sharedChanged: false } }))
}

/** Read-modify-write against the latest stored list so concurrent tabs and the queue don't clobber each other. */
export function mutatePapers(transform: (papers: Paper[]) => Paper[]): Paper[] {
  const next = transform(loadPapers())
  savePapers(next)
  return next
}

export function patchPaper(id: string, patch: Partial<Paper>): void {
  mutatePapers(papers => papers.map(p => p.id === id ? { ...p, ...patch } : p))
}

export function subscribePapers(callback: () => void): () => void {
  const onStorage = (event: StorageEvent) => { if (event.key === STORAGE_KEY || event.key === null) callback() }
  window.addEventListener('storage', onStorage)
  window.addEventListener(CHANGE_EVENT, callback)
  return () => { window.removeEventListener('storage', onStorage); window.removeEventListener(CHANGE_EVENT, callback) }
}

export function subscribePaperEdits(callback: () => void): () => void {
  const onLocal = (event: Event) => {
    const detail = (event as CustomEvent<{ source?: string; sharedChanged?: boolean }>).detail
    if (!detail || (detail.source !== 'vault' && detail.sharedChanged !== false)) callback()
  }
  const onStorage = (event: StorageEvent) => {
    if (event.key !== STORAGE_KEY && event.key !== null) return
    if (event.key === null) { callback(); return }
    const before = parsePapers(event.oldValue), after = parsePapers(event.newValue)
    if (sharedPapersChanged(before, after) && !isAppliedPaperState(after)) callback()
  }
  window.addEventListener(CHANGE_EVENT, onLocal)
  window.addEventListener('storage', onStorage)
  return () => { window.removeEventListener(CHANGE_EVENT, onLocal); window.removeEventListener('storage', onStorage) }
}
