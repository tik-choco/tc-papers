import { expect, it } from 'vitest'
import { AI_COPY } from '../src/aiCopy'
import { READING_SUGGESTION_COPY } from '../src/components/ReadingSuggestion'
import { AI_ERROR_COPY, COPY, PDF_ERROR_COPY } from '../src/copy'

function checkCopy(reference: unknown, translation: unknown, path: string): void {
  if (reference !== null && typeof reference === 'object') {
    expect(translation, path).toBeTypeOf('object')
    expect(translation, path).not.toBeNull()
    const entries = translation as Record<string, unknown>
    expect(Object.keys(entries).sort(), path).toEqual(Object.keys(reference).sort())
    for (const [key, value] of Object.entries(reference)) {
      checkCopy(value, entries[key], `${path}.${key}`)
    }
    return
  }
  if (typeof reference === 'function') {
    expect(translation, path).toBeTypeOf('function')
    // Formatters take a scan summary or scalar values. Exercise their rendered copy.
    const args = path.endsWith('.pages')
      ? [{ pages: 4, scannedPages: 2, ocrPages: 1, truncated: true }]
      : [2, 4, 6, 'Example']
    translation = (translation as (...args: unknown[]) => unknown)(...args)
  }
  expect(translation, path).toEqual(expect.stringMatching(/\S/))
}

it.each(Object.entries({ COPY, AI_ERROR_COPY, PDF_ERROR_COPY, AI_COPY, READING_SUGGESTION_COPY }))(
  '%s has matching keys and nonblank copy in every locale',
  (name, catalog) => {
    const translations: Record<string, unknown> = catalog
    const locales = 'zh-CN' in catalog ? ['en', 'ja', 'zh-CN', 'zh-TW'] : ['en', 'ja', 'zh']
    for (const locale of locales) {
      checkCopy(catalog.en, translations[locale], `${name}.${locale}`)
    }
  },
)

it.each(Object.entries(COPY))('the %s welcome guide uses the local mode label', (locale, copy) => {
  const label = locale === 'en' ? `"${copy.study.tab}"` : `「${copy.study.tab}」`
  expect(copy.onboarding.intro).toContain(label)
  expect(copy.onboarding.intro).toContain(copy.onboarding.features.study.name)
})
