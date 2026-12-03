import { render } from 'preact'
import { act } from 'preact/test-utils'
import { expect, it, vi } from 'vitest'
import { AI_ERROR_COPY, COPY } from '../copy'
import { getPdf, openDocument } from '../lib/pdf'
import { CRITERIA, scoreReview } from '../lib/score'
import type { Paper, ReviewResult } from '../types'
import { ReviewView, reviewToMarkdown } from './ReviewView'

vi.mock('../lib/pdf', () => ({ getPdf: vi.fn(), openDocument: vi.fn() }))
vi.mock('./PdfPane', () => ({ PdfPane: () => null }))

const t = COPY.en
const evidence = CRITERIA.map(({ id }) => `The paper provides supporting evidence for ${id}.\nThe result holds across three trials.`)
const review: ReviewResult = {
  title: 'A reviewed paper', model: 'fixture', createdAt: '2026-01-01',
  summary: '', strengths: [], weaknesses: [], fatalFlaws: [], questions: [],
  criteria: Object.fromEntries(CRITERIA.map(({ id }, i) => [id, {
    score: 4, rationale: '', confidence: 3, evidence: [{ quote: evidence[i], page: i + 1 }],
  }])) as ReviewResult['criteria'],
}
const paper: Paper = {
  id: 'paper', name: 'paper.pdf', size: 1, title: review.title,
  addedAt: review.createdAt, state: 'done', review,
}
const source = evidence.join('\n')
const score = scoreReview(review, source)

it('formats the title, score, all criterion ratings and quotes, and scoring method', () => {
  const markdown = reviewToMarkdown(paper, review, score, t)

  expect(markdown).toMatch(/^# A reviewed paper\n/)
  expect(markdown).toContain(`**${t.score}: ${score.total}/100`)
  for (const [i, { id }] of CRITERIA.entries()) {
    expect(markdown).toContain(`### ${t.criteria[id]} (4/5)\n\n> ${evidence[i]!.replace('\n', '\n> ')}\n> — p.${i + 1}`)
  }
  expect(markdown).toContain(t.scoredBy.review)
  expect(markdown).toContain(`**${t.howScored}:** ${t.formula}`)
})

it('copies the finished review to the clipboard', async () => {
  const container = document.createElement('div')
  const noop = () => {}
  vi.mocked(getPdf).mockResolvedValue({ id: paper.id, blob: new Blob(), text: source })
  const pdfTask = { promise: Promise.resolve({ getPage: vi.fn() }), destroy: vi.fn().mockResolvedValue(undefined) }
  vi.mocked(openDocument).mockResolvedValue(pdfTask as unknown as Awaited<ReturnType<typeof openDocument>>)
  const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()

  try {
    act(() => render(
      <ReviewView paper={paper} t={t} errorLabels={AI_ERROR_COPY.en} onBack={noop} onMode={noop}
        onSettings={noop} onOcrRetry={noop} onRerun={noop} onRemove={noop} />, container,
    ))
    await vi.waitFor(() => expect(container.querySelector('.score-badge')?.textContent).toBe(String(score.total)))
    const button = [...container.querySelectorAll('button')].find(b => b.textContent === 'Copy as Markdown')
    expect(button?.disabled).toBe(false)
    await act(async () => { button!.click() })

    expect(writeText).toHaveBeenCalledExactlyOnceWith(reviewToMarkdown(paper, review, score, t))
    expect(button?.textContent).toBe(t.copied)
  } finally {
    act(() => render(null, container))
    writeText.mockRestore()
  }
})
