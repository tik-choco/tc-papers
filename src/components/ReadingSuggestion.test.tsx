import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import type { StoryNode, Study } from '../types'
import type { SuggestionError } from '../lib/readingSuggestion'
import { READING_SUGGESTION_COPY, ReadingSuggestion } from './ReadingSuggestion'

const mocks = vi.hoisted(() => ({ suggestReading: vi.fn() }))
vi.mock('../lib/readingSuggestion', () => ({ suggestReading: mocks.suggestReading }))

const focus: StoryNode = { id: 'method', label: 'Method', kind: 'method', summary: 'How', pages: [2] }
const study: Study = {
  thesis: '', nodes: [focus, { id: 'results', label: 'Results', kind: 'result', summary: 'What', pages: [5] }],
  model: '', createdAt: '', edges: [], tree: {}, questions: [], followUps: [],
}
const host = document.createElement('div')
afterEach(() => { render(null, host); mocks.suggestReading.mockReset() })

it.each([
  ['configure', true], ['access', true], ['model', true],
  ['timeout', false], ['connection', false], ['invalid', false], ['unavailable', false],
] as [SuggestionError, boolean][])('settings button for %s: %s', async (error, shown) => {
  mocks.suggestReading.mockResolvedValue({ error })
  const onSettings = vi.fn()
  render(<ReadingSuggestion study={study} focus={focus} locale="en" onSelect={vi.fn()} onSettings={onSettings} />, host)
  await act(async () => { host.querySelector('button')!.click() })
  const status = host.querySelector('[role="status"]')!
  await vi.waitFor(() => expect(status.textContent).toContain(READING_SUGGESTION_COPY.en[error]))
  const button = [...status.querySelectorAll('button')].find(button => button.textContent === 'Open AI settings')
  if (!shown) return expect(button).toBeUndefined()
  expect(button).toBeDefined()
  button!.click()
  expect(onSettings).toHaveBeenCalledOnce()
})
