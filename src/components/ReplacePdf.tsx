import { useRef, useState } from 'preact/hooks'
import type { Copy } from '../copy'
import { replacePdf } from '../lib/replacePdf'

export function ReplacePdf({ paperId, t }: { paperId: string; t: Copy }) {
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function replace(file: File) {
    setBusy(true)
    setError('')
    try {
      await replacePdf(paperId, file)
    } catch (cause) {
      setError(t.errors[cause instanceof Error ? cause.message : ''] || t.errors.PDF_READ_FAILED)
    } finally {
      setBusy(false)
    }
  }

  return <>
    <button type="button" class="ghost" disabled={busy} onClick={() => input.current?.click()}>{t.replacePdf}</button>
    <input ref={input} type="file" accept=".pdf,application/pdf" aria-label={t.replacePdf} hidden onChange={e => {
      const file = e.currentTarget.files?.[0]
      e.currentTarget.value = ''
      if (file && !busy) void replace(file)
    }} />
    {error && <p class="error-text" role="alert">{error}</p>}
  </>
}
