export type AiErrorKind = 'not-configured' | 'auth' | 'network' | 'rate-limit' | 'too-long' | 'no-vision' | 'bad-response' | 'unknown'

function fields(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {}
}

/** Keep the provider message alongside any structured code or status for display after reload. */
export function aiErrorDetails(error: unknown): string {
  const outer = fields(error)
  const body = fields(outer.error)
  const status = outer.status ?? fields(outer.details).status ?? body.status
  const parts = [status === undefined ? undefined : `HTTP ${status}`, outer.code, outer.name === 'SyntaxError' ? outer.name : undefined, body.code, body.type, outer.message, body.message]
  return parts.filter(part => typeof part === 'string' && part).join(' · ')
    || (typeof error === 'object' ? 'UNKNOWN' : String(error ?? 'UNKNOWN'))
}

export function classifyAiError(error: unknown): AiErrorKind {
  const text = typeof error === 'number' ? `HTTP ${error}` : aiErrorDetails(error)
  const status = /^(?:HTTP\s+)?(\d{3})$|\b(?:HTTP(?: status)?|status)\s*[:=]?\s*(\d{3})\b|returned an error \((\d{3})\)/i.exec(text)
  const code = Number(status?.[1] ?? status?.[2] ?? status?.[3])
  if (/AI_NOT_CONFIGURED|NEEDS_OCR|NO_ROOM_ID/i.test(text)) return 'not-configured'
  if (code === 401 || code === 403 || /invalid[_ ]api[_ ]key|incorrect api key|unauthorized|authentication[_ ]error|permission[_ ]denied|\bFORBIDDEN\b/i.test(text)) return 'auth'
  if (code === 429 || /rate[_ -]limit|usage_limit_exceeded|too many requests/i.test(text)) return 'rate-limit'
  if (code === 413 || /request_too_large|context[_ ](?:length|window|limit)|too many tokens|token[_ ]limit|input (?:is )?too long|(?:maximum|max) (?:number of |allowed )?tokens/i.test(text)) return 'too-long'
  if (/(?:image|vision|multimodal).{0,80}(?:not supported|unsupported|not enabled|not allowed|not available|only supported|text.only)|(?:does not support|doesn't support|cannot accept|only supports text|unsupported).{0,80}(?:image|vision|multimodal)/i.test(text)) return 'no-vision'
  if (/AI_INVALID_RESPONSE|UPSTREAM_BAD_RESPONSE|unexpected (?:response|format|token|end of JSON)|invalid JSON|SyntaxError/i.test(text) || error instanceof SyntaxError) return 'bad-response'
  if ((code >= 500 && code <= 599) || /UPSTREAM_REQUEST_FAILED|REQUEST_TIMEOUT|PROVIDER_(?:DISCONNECTED|NOT_FOUND)|JOIN_FAILED|failed to fetch|fetch failed|network\s?(?:error|request failed)|load failed|\bCORS\b|timed? ?out|TimeoutError|AbortError/i.test(text)) return 'network'
  return 'unknown'
}
