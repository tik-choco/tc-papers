import { AiFailure, type ErrorCopy } from './AiFailure'
import { classifyAiError } from '../lib/aiErrors'
import { useEffect, useMemo, useState } from 'preact/hooks'
import { ArrowLeft, Check, Copy, ExternalLink, Presentation, RotateCw, Trash2, X } from 'lucide-preact'
import type { Paper, ReviewResult } from '../types'
import { getPdf, openDocument } from '../lib/pdf'
import { paperSourceUrl, shareReviewWithPresenter } from '../lib/presenter'
import { CRITERIA, DECISION_BANDS, scoreReview, type ScoreBreakdown } from '../lib/score'
import type { Copy as CopyText } from '../copy'
import { ProgressView } from './ProgressView'
import { MathText } from './MathText'
import { ModeTabs, type Mode } from './StudyView'

export function ScoreBadge({ score }: { score: ScoreBreakdown }) {
  return <span class={`score-badge d-${score.decision}`}>{score.total}</span>
}

const pct = (value: number) => Math.round(value * 100)
const fmt = (value: number) => value.toFixed(1)

/** The decision band containing the total, with its exclusive upper bound (null for the top band). */
function bandOf(score: ScoreBreakdown) {
  const index = DECISION_BANDS.findIndex(band => band.decision === score.decision)
  return { min: DECISION_BANDS[index]!.min, max: index > 0 ? DECISION_BANDS[index - 1]!.min : null }
}

/** Ratings from the review model are whole numbers; a decision model's are probability-weighted. */
const rawText = (value: number) => Number.isInteger(value) ? String(value) : fmt(value)

function capReasons(score: ScoreBreakdown, t: CopyText) {
  const gates = score.gates
  if (gates) return score.caps.map(cap => cap === 'unsound' ? t.capUnsoundGate(pct(gates.unsound)) : t.capFatalGate(pct(gates.fatal)))
  return score.caps.map(cap => cap === 'unsound' ? t.capUnsound(fmt(score.criteria.find(c => c.id === 'soundness')!.adjusted)) : t.capFatal)
}

function scoredBy(score: ScoreBreakdown, review: ReviewResult, t: CopyText) {
  return score.method === 'decision' ? t.scoredBy.decision(review.decision?.model || '?') : t.scoredBy.review
}

export function reviewToMarkdown(paper: Paper, r: ReviewResult, score: ScoreBreakdown | null, t: CopyText) {
  const list = (items: string[]) => items.map(item => '- ' + item).join('\n')
  const { min, max } = score ? bandOf(score) : { min: 0, max: null }
  const present = score?.structure.filter(s => s.present).length ?? 0
  return [
    `# ${paper.title}`, '',
    ...(score ? [`**${t.score}: ${score.total}/100 (${t.decisions[score.decision]})** · ${t.confidence} ${pct(score.confidence)}%`, '', `_${scoredBy(score, r, t)}_`, ''] : []),
    ...(r.overall ? [`## ${t.overall}`, r.overall, ''] : []),
    ...(score ? [`## ${t.grounds}`, '',
      `| ${t.cols.criterion} | ${t.cols.raw} | ${t.cols.verified} | ${t.cols.adjusted} | ${t.cols.weight} | ${t.cols.points} |`, '|---|---|---|---|---|---|',
      ...score.criteria.map(c => `| ${t.criteria[c.id]} | ${rawText(c.raw)} | ${c.verified}/${c.quotes} | ${fmt(c.adjusted)} | ${pct(c.weight)}% | ${fmt(c.points)} |`),
      `| ${t.structureRow(present, score.structure.length)} | | | | 10% | ${fmt(score.structurePoints)} |`,
      `| **${t.subtotal}** | | | | | **${fmt(score.uncapped)}** |`, '',
      ...capReasons(score, t).map(reason => '- ' + reason),
      '- ' + t.band(score.total, min, max, t.decisions[score.decision]), ''] : []),
    `## ${t.rationale}`, '',
    ...CRITERIA.flatMap(({ id }) => {
      const rating = r.criteria[id]
      const raw = score?.criteria.find(c => c.id === id)?.raw ?? rating.score
      return [
        `### ${t.criteria[id]} (${rawText(raw)}/5)`, '',
        ...(rating.rationale ? [rating.rationale, ''] : []),
        ...rating.evidence.flatMap(({ quote, page }) => [
          quote.split(/\r?\n/).map(line => `> ${line}`).join('\n'),
          ...(page ? [`> — p.${page}`] : []), '',
        ]),
      ]
    }),
    ...(score ? [`**${t.howScored}:** ${t.formula}`, ''] : []),
    `## ${t.summary}`, r.summary, '', `## ${t.strengths}`, list(r.strengths), '', `## ${t.weaknesses}`, list(r.weaknesses), '',
    ...(r.fatalFlaws.length ? [`## ${t.fatalFlaws}`, list(r.fatalFlaws), ''] : []),
    ...(r.pathToAcceptance?.length ? [`## ${t.pathToAcceptance}`, r.pathToAcceptance.map((s, i) => `${i + 1}. ${s}`).join('\n'), ''] : []),
    ...(r.comments?.length ? [`## ${t.comments}`, r.comments.map(c => `- **[${t.severity[c.severity]}]${c.page ? ` p.${c.page}` : ''}${c.section ? ` ${c.section}` : ''}**: ${c.comment}${c.suggestion ? `\n  - ${t.suggestion}: ${c.suggestion}` : ''}`).join('\n'), ''] : []),
    `## ${t.questions}`, list(r.questions),
  ].join('\n')
}

function Grounds({ score, t }: { score: ScoreBreakdown; t: CopyText }) {
  const { min, max } = bandOf(score)
  const present = score.structure.filter(s => s.present).length
  const f = score.confidenceFactors
  const widths = DECISION_BANDS.map((band, i) => (i ? DECISION_BANDS[i - 1]!.min : 100) - band.min).reverse()
  return <section class="grounds">
    <h2>{t.grounds}</h2>
    <p class="muted">{t.groundsLead}</p>
    <div class="table-wrap"><table>
      <thead><tr><th>{t.cols.criterion}</th><th>{t.cols.raw}</th><th>{t.cols.verified}</th><th>{t.cols.adjusted}</th><th>{t.cols.weight}</th><th>{t.cols.points}</th></tr></thead>
      <tbody>
        {score.criteria.map(c => <tr key={c.id}>
          <td>{t.criteria[c.id]}</td><td>{rawText(c.raw)}</td>
          <td class={c.quotes && c.verified === c.quotes ? 'ok' : 'ng'}>{c.verified}/{c.quotes}</td>
          <td>{fmt(c.adjusted)}</td><td>{pct(c.weight)}%</td><td>{fmt(c.points)}</td>
        </tr>)}
        <tr><td>{t.structureRow(present, score.structure.length)}</td><td /><td /><td /><td>10%</td><td>{fmt(score.structurePoints)}</td></tr>
      </tbody>
      <tfoot><tr><td>{t.subtotal}</td><td /><td /><td /><td /><td>{fmt(score.uncapped)}</td></tr></tfoot>
    </table></div>
    <ul class="ground-steps">
      {capReasons(score, t).map(reason => <li class="cap-reason">{reason}</li>)}
      <li><strong>{t.finalScore} {score.total}</strong> — {t.band(score.total, min, max, t.decisions[score.decision])}</li>
    </ul>
    <div class="scale" aria-hidden="true">
      {[...DECISION_BANDS].reverse().map((band, i) => <span key={band.decision} class={`d-${band.decision} ${band.decision === score.decision ? 'current' : ''}`} style={{ width: `${widths[i]}%` }} title={t.decisions[band.decision]} />)}
      <i style={{ left: `${score.total}%` }} />
    </div>
    <p class="muted small">{t.adjustNote}</p>
    <p class="muted small">{t.confidence} {pct(score.confidence)}% = {(score.method === 'decision' ? t.confidenceWhyDecision : t.confidenceWhy)(pct(f.self), pct(0.5 + 0.5 * f.verifiedRatio))}{f.truncated && ' × ' + t.truncatedNote}{f.mostlyOcr && ' × ' + t.ocrNote}</p>
  </section>
}

export function ReviewView({ paper, t, errorLabels, onSettings, onOcrRetry, onBack, onMode, onRerun, onRemove }: {
  paper: Paper; t: CopyText; errorLabels: ErrorCopy; onSettings: () => void; onOcrRetry: () => void
  onBack: () => void; onMode: (mode: Mode) => void; onRerun: () => void; onRemove: () => void
}) {
  const [text, setText] = useState<string | null>(null)
  const [url, setUrl] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [copied, setCopied] = useState(false)
  const [presenterError, setPresenterError] = useState(false)
  const [version, setVersion] = useState(0)
  const [pdfError, setPdfError] = useState<string>()
  const [pdfRevision, setPdfRevision] = useState(0)
  useEffect(() => {
    const onPdfChanged = (event: Event) => {
      if ((event as CustomEvent<{ id?: string }>).detail?.id === paper.id) setPdfRevision(value => value + 1)
    }
    window.addEventListener('tc-papers:pdf-changed', onPdfChanged)
    return () => window.removeEventListener('tc-papers:pdf-changed', onPdfChanged)
  }, [paper.id])
  useEffect(() => {
    let alive = true, objectUrl = ''
    setText(null); setUrl(''); setPdfError(undefined)
    void (async () => {
      const stored = await getPdf(paper.id)
      if (!alive) return
      if (!stored) { setPdfError('PDF_MISSING'); return }
      setText(stored.text)
      const task = await openDocument(stored.blob)
      try {
        const doc = await task.promise
        await doc.getPage(1)
      } finally {
        await task.destroy().catch(() => {})
      }
      if (!alive) return
      objectUrl = URL.createObjectURL(stored.blob)
      setUrl(objectUrl)
    })().catch(() => { if (alive) setPdfError('PDF_READ_FAILED') })
    return () => { alive = false; if (objectUrl) URL.revokeObjectURL(objectUrl) }
  }, [paper.id, paper.scan?.chars, pdfRevision])
  // A new review lands at index 0; go back to it.
  useEffect(() => setVersion(0), [paper.review?.createdAt])
  const reviews = useMemo(() => paper.review ? [paper.review, ...(paper.history || [])] : [], [paper.review, paper.history])
  const r = reviews[version] || reviews[0]
  const score = useMemo(() => r && text !== null ? scoreReview(r, text, paper.scan) : null, [r, text, paper.scan])
  const guideSoundness = paper.sample && Boolean(r?.criteria.soundness.evidence.length)
  const busy = ['queued', 'scanning', 'reviewing'].includes(paper.state)
  const error = pdfError || paper.error || (paper.state === 'error' ? 'UNKNOWN' : undefined)
  const kind = error && classifyAiError(error)
  const hasRetry = kind === 'network' || kind === 'rate-limit' || kind === 'bad-response'
  const unreviewed = paper.state === 'scanned' && !paper.review

  function openPresenter() {
    if (!r) return
    const title = paper.title.trim() || r.title.trim() || paper.name
    const sourceUrl = paperSourceUrl(paper.name, text ?? '')
    const markdown = [
      reviewToMarkdown(paper, r, score, t),
      ...(sourceUrl ? [`[${t.presenterSource}](${sourceUrl})`] : []),
      ...(text?.trim() ? [`## ${t.presenterPaperText}\n\n${text.trim()}`] : []),
    ].join('\n\n')
    const shared = shareReviewWithPresenter(title, markdown, r.createdAt, sourceUrl)
    setPresenterError(!shared)
    if (shared) window.open('/tc-presenter/', '_blank', 'noopener')
  }

  return <article class="review">
    <div class="review-top">
      <button class="ghost" onClick={onBack}><ArrowLeft size={16} />{t.back}</button>
      <ModeTabs mode="review" t={t} onMode={onMode} />
      <div class="actions">
        {url && <a class="ghost" href={url} target="_blank" rel="noopener noreferrer"><ExternalLink size={15} />{t.open}</a>}
        {r && <button class="ghost" onClick={() => { void navigator.clipboard.writeText(reviewToMarkdown(paper, r, score, t)).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) }) }}>{copied ? <Check size={15} /> : <Copy size={15} />}{copied ? t.copied : t.copyMd}</button>}
        {r && <button class="ghost" onClick={openPresenter}><Presentation size={15} />{t.makePresentation}</button>}
        {!paper.sample && !unreviewed && !hasRetry && !(busy && error) && <button class="ghost" disabled={busy} onClick={onRerun}><RotateCw size={15} />{paper.review ? t.rerun : t.startReview}</button>}
        <button class={`ghost danger ${confirming ? 'confirming' : ''}`} onClick={() => confirming ? onRemove() : setConfirming(true)} onBlur={() => setConfirming(false)}><Trash2 size={15} />{confirming ? t.confirmRemove : t.remove}</button>
      </div>
    </div>
    {presenterError && <p role="alert">{t.presenterShareError}</p>}
    <h1>{paper.sample && t.sample.label + ' · '}{paper.title}</h1>
    <p class="muted">{paper.name}{paper.scan && ' · ' + t.pages(paper.scan)}{r && !paper.sample && ' · ' + r.model}</p>

    {error ? <AiFailure key={error} error={error} t={t} labels={errorLabels} onSettings={onSettings} onRetry={onRerun} paperId={paper.id} />
      : !busy && paper.ocrError && <AiFailure key={paper.ocrError} error={paper.ocrError} t={t} labels={errorLabels} onSettings={onSettings} onRetry={onOcrRetry} />}
    {busy && !paper.error && <ProgressView paper={paper} t={t} />}
    {unreviewed && <section class="not-reviewed">
      <p class="muted">{t.notReviewed}</p>
      <button class="primary" onClick={onRerun}><RotateCw size={15} />{t.startReview}</button>
    </section>}

    {reviews.length > 1 && <label class="history">
      <span class="muted">{t.history}</span>
      <select value={version} onChange={e => setVersion(Number(e.currentTarget.value))}>
        {reviews.map((item, i) => {
          const s = text !== null ? scoreReview(item, text, paper.scan) : null
          return <option key={item.createdAt + i} value={i}>{i === 0 ? t.latest + ' · ' : ''}{new Date(item.createdAt).toLocaleString()} · {item.model}{s ? ` · ${s.total}` : ''}</option>
        })}
      </select>
    </label>}

    {r && <>
      {score && <section class="verdict">
        <ScoreBadge score={score} />
        <div>
          <strong>{t.decisions[score.decision]}</strong>
          <span class="muted">{t.confidence} {pct(score.confidence)}%</span>
          {score.caps.map(cap => <span class="cap">{t.caps[cap]}</span>)}
          <small class="muted scored-by">{scoredBy(score, r, t)}</small>
        </div>
      </section>}

      {r.overall && <section class="overall"><h2>{t.overall}</h2><p><MathText text={r.overall} /></p></section>}

      {score && <Grounds score={score} t={t} />}

      <section class="criteria">
        <h2>{t.rationale}</h2>
        {guideSoundness && <p class="muted small">{t.sample.reviewPrompt}</p>}
        {CRITERIA.map(criterion => {
          const rating = r.criteria[criterion.id]
          const c = score?.criteria.find(item => item.id === criterion.id)
          return <details key={criterion.id} open={!(guideSoundness && criterion.id === 'soundness')}>
            <summary>
              <span class="c-name">{t.criteria[criterion.id]} <small>{t.weight} {pct(criterion.weight)}%</small></span>
              {c && <span class="bar"><span style={{ width: `${(c.adjusted - 1) / 4 * 100}%` }} /></span>}
              <span class="c-score">{c ? <>{fmt(c.adjusted)}<small>{c.raw !== c.adjusted ? ` (${rawText(c.raw)})` : ''}</small></> : rating.score}</span>
            </summary>
            {rating.rationale && <p><MathText text={rating.rationale} /></p>}
            {rating.evidence.length > 0 && <ul class="evidence">{rating.evidence.map((e, i) => <li key={i} class={c ? c.checks[i] ? 'ok' : 'ng' : undefined} title={c ? c.checks[i] ? t.verified : t.unverified : undefined}>
              {c && (c.checks[i] ? <Check size={13} /> : <X size={13} />)}<q>{e.quote}</q>{e.page && <small> p.{e.page}</small>}
            </li>)}</ul>}
          </details>
        })}
        {score && <p class="formula muted"><strong>{t.howScored}:</strong> {t.formula}</p>}
      </section>

      {r.summary && <section><h2>{t.summary}</h2><p><MathText text={r.summary} /></p></section>}
      {r.fatalFlaws.length > 0 && <section class="fatal"><h2>{t.fatalFlaws}</h2><ul>{r.fatalFlaws.map(item => <li><MathText text={item} /></li>)}</ul></section>}
      <div class="two-col">
        {r.strengths.length > 0 && <section><h2>{t.strengths}</h2><ul>{r.strengths.map(item => <li><MathText text={item} /></li>)}</ul></section>}
        {r.weaknesses.length > 0 && <section><h2>{t.weaknesses}</h2><ul>{r.weaknesses.map(item => <li><MathText text={item} /></li>)}</ul></section>}
      </div>
      {r.pathToAcceptance && r.pathToAcceptance.length > 0 && <section class="path"><h2>{t.pathToAcceptance}</h2><ol>{r.pathToAcceptance.map(item => <li><MathText text={item} /></li>)}</ol></section>}
      {r.comments && r.comments.length > 0 && <section><h2>{t.comments}</h2><ul class="comments">
        {r.comments.map((c, i) => <li key={i} class={c.severity}>
          <div class="c-head"><span class="sev">{t.severity[c.severity]}</span>{c.page && <span class="muted">p.{c.page}</span>}{c.section && <span class="muted">{c.section}</span>}</div>
          {c.comment && <p><MathText text={c.comment} /></p>}
          {c.suggestion && <p class="suggestion"><strong>{t.suggestion}:</strong> <MathText text={c.suggestion} /></p>}
        </li>)}
      </ul></section>}
      {r.questions.length > 0 && <section><h2>{t.questions}</h2><ul>{r.questions.map(item => <li><MathText text={item} /></li>)}</ul></section>}
      {score && <section><h2>{t.structure}</h2><ul class="checks">{score.structure.map(s => <li class={s.present ? 'ok' : 'ng'}>{s.present ? <Check size={13} /> : <X size={13} />}{t.structureLabels[s.id]}</li>)}</ul></section>}
      <p class="muted small saved">{t.savedNote} {t.historyNote}</p>
    </>}
  </article>
}
