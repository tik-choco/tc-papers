import type { Paper } from '../types'
import { getPdf, scanPdf, storePdf } from './pdf'
import { scoreReview } from './score'
import { loadPapers, mutatePapers } from './store'

// A reserved key keeps the demo separate from a user importing the same PDF.
const SAMPLE_ID = 'c86e5486c78eff742c494b785a25ce6ede3c2dafd0d4d48be5c6970a168904554'
const FILE_NAME = 'shelf-labels.pdf'

export async function openSamplePaper(): Promise<string> {
  if (loadPapers().some(p => p.id === SAMPLE_ID) && await getPdf(SAMPLE_ID)) return SAMPLE_ID

  const base = import.meta.env.BASE_URL + 'sample/'
  const [pdf, result] = await Promise.all([fetch(base + FILE_NAME), fetch(base + 'result.json')])
  if (!pdf.ok || !result.ok) throw new Error('Sample unavailable')
  const blob = await pdf.blob()
  const { review, study }: Required<Pick<Paper, 'review' | 'study'>> = await result.json()
  const { text, scan } = await scanPdf(blob)
  const { total, decision, version } = scoreReview(review, text, scan)
  const paper: Paper = {
    id: SAMPLE_ID, name: FILE_NAME, title: review.title, size: blob.size,
    addedAt: new Date().toISOString(), state: 'done', sample: true,
    scan, review, score: { total, decision, version }, study,
  }
  await storePdf({ id: SAMPLE_ID, blob, text })
  mutatePapers(papers => [paper, ...papers.filter(p => p.id !== SAMPLE_ID)])
  return SAMPLE_ID
}
