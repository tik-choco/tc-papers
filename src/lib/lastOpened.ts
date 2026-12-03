import type { Mode } from '../components/StudyView'
import type { Paper } from '../types'

const KEY = 'tc-papers:last-opened'

export function saveLastOpened(id: string, mode: Mode) {
  try { localStorage.setItem(KEY, JSON.stringify({ id, mode })) } catch {}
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
