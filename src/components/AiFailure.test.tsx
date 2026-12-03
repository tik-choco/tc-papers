import { render } from 'preact'
import { expect, it, vi } from 'vitest'
import { AI_ERROR_COPY, COPY } from '../copy'
import { AiFailure } from './AiFailure'

it.each(['Failed to fetch', 'HTTP 429', 'AI_INVALID_RESPONSE'])('retries after %s', error => {
  const host = document.createElement('div')
  const onRetry = vi.fn()
  const onSettings = vi.fn()
  const labels = AI_ERROR_COPY.en

  render(<AiFailure error={error} t={COPY.en} labels={labels} onRetry={onRetry} onSettings={onSettings} />, host)
  try {
    const button = host.querySelector('button')
    expect(button?.textContent).toBe(labels.retry)
    button!.click()
    expect(onRetry).toHaveBeenCalledOnce()
    expect(onSettings).not.toHaveBeenCalled()
  } finally {
    render(null, host)
  }
})
