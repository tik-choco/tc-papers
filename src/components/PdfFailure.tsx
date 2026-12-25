import type { AI_ERROR_COPY, Copy, PDF_ERROR_COPY } from '../copy'
import { classifyPdfError } from '../lib/pdfErrors'

export interface PdfImportFailure { name: string; error: unknown }

export function PdfFailure({ failure, labels, actions, errors, sample, loadingSample, onChoose, onSettings, onSample }: {
  failure: PdfImportFailure; labels: typeof PDF_ERROR_COPY.en; actions: typeof AI_ERROR_COPY.en; errors: Record<string, string>; sample: Copy['sample']
  loadingSample: boolean; onChoose: () => void; onSettings: () => void; onSample: () => void
}) {
  const kind = classifyPdfError(failure.error)
  // Storage and viewer-library failures already have their own wording.
  const code = failure.error instanceof Error ? failure.error.message : ''
  const cause = failure.error instanceof Error ? failure.error.cause : undefined
  const message = kind === 'unknown' && code !== 'UNKNOWN' && errors[code] || labels.messages[kind]
  return <div class="ai-failure">
    <p class="error-text" role="alert">{failure.name} · {message}</p>
    {kind === 'needsOcr' || code === 'AI_NO_TEXT' ? <>
      <button type="button" class="ghost" onClick={onSettings}>{actions.settings}</button>
      <button type="button" class="ghost" disabled={loadingSample} onClick={onSample}>{loadingSample ? sample.loading : sample.try}</button>
    </> : <button type="button" class="ghost" onClick={onChoose}>{kind === 'password' ? labels.unlock : labels.choose}</button>}
    {kind === 'unknown' && code !== 'AI_NO_TEXT' && <details><summary>{actions.details}</summary><pre>{String(failure.error)}{cause === undefined ? '' : '\n' + String(cause)}</pre></details>}
  </div>
}
