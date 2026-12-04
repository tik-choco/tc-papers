import type { Mode } from '../components/StudyView'
import type { Paper } from '../types'

const KEY = 'tc-papers:last-opened'
const paperKey = (id: string) => `${KEY}:${id}`

export function saveLastOpened(id: string, mode: Mode) {
  try { localStorage.setItem(KEY, JSON.stringify({ id, mode })) } catch {}
  try { localStorage.setItem(paperKey(id), new Date().toISOString()) } catch {}
}

export function readPaperOpenedAt(id: string) {
  try {
    const time = Date.parse(localStorage.getItem(paperKey(id)) ?? '')
    if (Number.isFinite(time)) return time
  } catch {}
}

export function forgetPaperOpenedAt(id: string) {
  try { localStorage.removeItem(paperKey(id)) } catch {}
}

export function restoreLastOpened(papers: Pick<Paper, 'id' | 'title'>[]) {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null')
    if (!saved || (saved.mode !== 'review' && saved.mode !== 'study')) return
    const paper = papers.find(paper => paper.id === saved.id)
    if (paper) return { paper, mode: saved.mode as Mode }
  } catch {}
}

export function clearMissingLastOpened(papers: Paper[]) {
  try {
    if (!restoreLastOpened(papers)) localStorage.removeItem(KEY)
  } catch {}
}
