export type PdfErrorKind = 'invalid' | 'password' | 'corrupt' | 'needsOcr' | 'tooLarge' | 'unknown'

export function classifyPdfError(error: unknown): PdfErrorKind {
  if (typeof error !== 'object' || error === null) return 'unknown'
  const { name, message } = error as { name?: unknown; message?: unknown }
  if (name === 'PasswordException') return 'password'
  if (name === 'InvalidPDFException' || name === 'MissingPDFException') return 'corrupt'
  if (message === 'PDF_INVALID') return 'invalid'
  if (message === 'PDF_TOO_LARGE') return 'tooLarge'
  if (message === 'NEEDS_OCR') return 'needsOcr'
  return 'unknown'
}
