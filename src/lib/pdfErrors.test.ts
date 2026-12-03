import { expect, it } from 'vitest'
import { classifyPdfError } from './pdfErrors'

it.each([
  [new Error('PDF_INVALID'), 'invalid'],
  [{ name: 'PasswordException', message: 'No password given', code: 1 }, 'password'],
  [{ name: 'InvalidPDFException', message: 'Invalid PDF structure' }, 'corrupt'],
  [{ name: 'MissingPDFException', message: 'Missing PDF' }, 'corrupt'],
  [new Error('NEEDS_OCR'), 'needsOcr'],
  [new Error('PDF_TOO_LARGE'), 'tooLarge'],
  [new TypeError('Worker failed'), 'unknown'],
  [null, 'unknown'],
])('maps %o to %s', (error, key) => {
  expect(classifyPdfError(error)).toBe(key)
})
