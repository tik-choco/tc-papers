import { ReplacePdf } from './ReplacePdf'
import { canReplacePdf } from '../lib/replacePdf'
import type { AI_ERROR_COPY, Copy } from '../copy'
import { classifyAiError } from '../lib/aiErrors'

export type ErrorCopy = typeof AI_ERROR_COPY.en

const documentErrors = new Set(['PDF_MISSING', 'PDF_READ_FAILED', 'PDF_INVALID', 'PDF_TOO_LARGE', 'PDF_STORAGE', 'AI_NO_TEXT'])

export function failureMessage(error: string, t: Copy, labels: ErrorCopy) {
  return documentErrors.has(error) ? t.errors[error] : labels.kinds[classifyAiError(error)][0]
}

export function AiFailure({ error, t, labels, onSettings, onRetry, paperId }: {
  error: string; t: Copy; labels: ErrorCopy; onSettings: () => void; onRetry: () => void; paperId?: string
}) {
  if (documentErrors.has(error)) return <>
    <p class="error-text" role="alert">{t.errors[error]}</p>
    {error === 'AI_NO_TEXT' && <button type="button" class="ghost" onClick={onSettings}>{labels.settings}</button>}
    {paperId && canReplacePdf(error) && <ReplacePdf paperId={paperId} t={t} />}
  </>
  const kind = classifyAiError(error)
  const [message, hint] = labels.kinds[kind]
  const settings = kind === 'not-configured' || kind === 'auth' || kind === 'no-vision'
  const retry = kind === 'network' || kind === 'rate-limit' || kind === 'bad-response'
  return <div class="ai-failure">
    <p class="error-text" role="alert">{message} {hint}</p>
    {settings ? <button type="button" class="ghost" onClick={onSettings}>{labels.settings}</button>
      : retry && <button type="button" class="ghost" onClick={onRetry}>{labels.retry}</button>}
    <details><summary>{labels.details}</summary><pre>{error}</pre></details>
  </div>
}
