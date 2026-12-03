import { describe, expect, it } from 'vitest'
import { aiErrorDetails, classifyAiError, type AiErrorKind } from './aiErrors'

describe('classifyAiError', () => {
  it.each<[AiErrorKind, unknown]>([
    ['not-configured', new Error('AI_NOT_CONFIGURED')],
    ['not-configured', 'NEEDS_OCR'],
    ['auth', { details: { status: 401 }, message: 'Request rejected' }],
    ['auth', 403],
    ['auth', { error: { code: 'invalid_api_key', message: 'Incorrect API key provided' } }],
    ['network', new TypeError('Failed to fetch')],
    ['network', new Error('Cross-origin request blocked by CORS')],
    ['rate-limit', 429],
    ['too-long', { error: { code: 'context_length_exceeded', message: 'Please reduce the length' } }],
    ['no-vision', { status: 400, error: { message: 'This model does not support image input' } }],
    ['bad-response', new Error('AI_INVALID_RESPONSE')],
    ['bad-response', new SyntaxError('Invalid response')],
    ['unknown', new Error('Unexpected server state')],
  ])('classifies %s', (kind, error) => expect(classifyAiError(error)).toBe(kind))

  it('preserves status and provider text across a reload', () => {
    const details = aiErrorDetails({ details: { status: 401 }, message: 'Request rejected' })
    expect(details).toContain('Request rejected')
    expect(classifyAiError(details)).toBe('auth')
  })
})
