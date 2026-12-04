import { AI_ERROR_COPY, COPY, type Locale } from '../copy'
import { readPaperOpenedAt } from '../lib/lastOpened'
import type { Paper } from '../types'
import { failureMessage } from './AiFailure'
import { progressText } from './ProgressView'

function relativeTime(format: Intl.RelativeTimeFormat, elapsed: number) {
  const minutes = Math.max(0, Math.floor(elapsed / 60_000))
  if (minutes >= 1440) return format.format(-Math.floor(minutes / 1440), 'day')
  if (minutes >= 60) return format.format(-Math.floor(minutes / 60), 'hour')
  if (minutes > 0) return format.format(-minutes, 'minute')
  return format.format(0, 'second')
}

export function PaperList({ papers, locale, onSelect }: {
  papers: Paper[]
  locale: Locale
  onSelect: (id: string) => void
}) {
  const t = COPY[locale]
  const language = locale === 'zh' ? 'zh-CN' : locale
  const timeFormat = new Intl.RelativeTimeFormat(language, { numeric: 'auto' })
  const numberFormat = new Intl.NumberFormat(language)
  const now = Date.now()
  const rows = papers.map(paper => ({ paper, openedAt: readPaperOpenedAt(paper.id) }))
    .sort((a, b) => (b.openedAt ?? -Infinity) - (a.openedAt ?? -Infinity))

  return <ul class="papers paper-list" role="list">
    {rows.map(({ paper, openedAt }) => {
      const score = paper.score
      const reviewed = Boolean(paper.review || score)
      const error = paper.error || paper.ocrError || (paper.state === 'error' ? 'UNKNOWN' : undefined)
      const detail = error ? failureMessage(error, t, AI_ERROR_COPY[locale])
        : paper.state === 'done' && score ? t.decisions[score.decision as keyof typeof t.decisions]
        : paper.state !== 'scanned' && paper.state !== 'done' ? progressText(paper, t) : undefined

      return <li key={paper.id}>
        <button onClick={() => onSelect(paper.id)}>
          {score ? <span class={`score-badge d-${score.decision}`} role="img" aria-label={t.library.score(numberFormat.format(score.total))}>{numberFormat.format(score.total)}</span>
            : <span class={`score-badge pending${error ? ' failed' : ''}`} aria-hidden="true">
              {error ? '!' : paper.state === 'scanned' || paper.state === 'done' ? '–' : <span class="spinner" />}
            </span>}
          <span class="p-main">
            <span class="p-title">{paper.sample && t.sample.label + ' · '}{paper.title}</span>
            <span class="muted">{reviewed ? t.library.reviewed : t.library.notReviewed}{detail && ` · ${detail}`}</span>
            {openedAt !== undefined && <time class="muted" dateTime={new Date(openedAt).toISOString()}>
              {t.library.lastOpened(relativeTime(timeFormat, now - openedAt))}
            </time>}
          </span>
        </button>
      </li>
    })}
  </ul>
}
