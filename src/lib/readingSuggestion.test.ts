import { h, render } from 'preact'
import { act } from 'preact/test-utils'
import { ReadingSuggestion } from '../components/ReadingSuggestion'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { emptyLlmConfig, saveLlmConfig } from '@tik-choco/mistai/llm-config'
import type { StoryNode, Study } from '../types'
import { AI_PREFERENCES_KEY } from './aiPreferences'
import { suggestReading } from './readingSuggestion'

const mocks = vi.hoisted(() => ({ roomRequest: vi.fn() }))
vi.mock('./mist', () => ({ rooms: { requestRoomOpenAi: mocks.roomRequest } }))

const focus: StoryNode = { id: 'method', label: 'Method', kind: 'method', summary: 'How the sample was collected', pages: [2] }
const results: StoryNode = { id: 'results', label: 'Results', kind: 'result', summary: 'What the sample shows', pages: [5] }
const study: Study = {
  thesis: 'The effect depends on the sample', nodes: [focus, results],
  model: '', createdAt: '', edges: [], tree: {}, questions: [], followUps: [],
}
const fetchMock = vi.fn<typeof fetch>()
const response = { model: 'nimble', answers: { next: { type: 'choice', choice: 'section_1' } } }

function configure(baseUrl = 'http://localhost:6478/v1') {
  const config = emptyLlmConfig()
  config.providers = [{ id: 'decision', label: 'Decision', baseUrl, apiKey: 'test-key' }]
  localStorage.setItem(AI_PREFERENCES_KEY, JSON.stringify({
    v: 2, tasks: { decision: { ref: { providerId: 'decision', model: 'nimble' } } },
  }))
  saveLlmConfig(config)
}

beforeEach(() => {
  localStorage.clear()
  fetchMock.mockReset()
  mocks.roomRequest.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

it('sends a typed choice to the selected model and returns an existing section', async () => {
  configure()
  fetchMock.mockResolvedValue(Response.json(response))
  await expect(suggestReading(study, focus)).resolves.toEqual({ node: results })
  const [url, init] = fetchMock.mock.calls[0]!
  expect(url).toBe('http://localhost:6478/v1/systemone')
  expect(init).toMatchObject({ method: 'POST', headers: { Authorization: 'Bearer test-key' } })
  expect(JSON.parse(String(init?.body))).toMatchObject({
    model: 'nimble',
    state: { thesis: study.thesis, currentSection: expect.stringContaining(focus.label) },
    questions: { next: { type: 'choice', criteria: { section_1: expect.stringContaining(results.label) } } },
  })
})

it('uses the room decision endpoint for a room model', async () => {
  configure('mist-network://reading')
  mocks.roomRequest.mockResolvedValue({ status: 200, body: JSON.stringify(response) })
  await expect(suggestReading(study, focus)).resolves.toEqual({ node: results })
  expect(mocks.roomRequest).toHaveBeenCalledWith('reading', expect.objectContaining({ path: '/systemone', method: 'POST' }))
  expect(fetchMock).not.toHaveBeenCalled()
})

it('reports missing setup without calling a service', async () => {
  await expect(suggestReading(study, focus)).resolves.toEqual({ error: 'configure' })
  expect(fetchMock).not.toHaveBeenCalled()
  expect(mocks.roomRequest).not.toHaveBeenCalled()
})

it('reports an unreachable service', async () => {
  configure()
  fetchMock.mockRejectedValue(new TypeError('Connection refused'))
  await expect(suggestReading(study, focus)).resolves.toEqual({ error: 'connection' })
})

it('reports a missing route or model from mistl', async () => {
  configure()
  fetchMock.mockResolvedValue(Response.json({ error: { code: 'model_not_found' } }, { status: 404 }))
  await expect(suggestReading(study, focus)).resolves.toEqual({ error: 'model' })
})

it('rejects a section outside the choices', async () => {
  configure()
  fetchMock.mockResolvedValue(Response.json({ answers: { next: { type: 'choice', choice: 'section_99' } } }))
  await expect(suggestReading(study, focus)).resolves.toEqual({ error: 'invalid' })
})


it('shows a localized fallback and opens a suggested section after retrying', async () => {
  configure()
  fetchMock.mockRejectedValueOnce(new TypeError('Connection refused')).mockResolvedValueOnce(Response.json(response))
  vi.spyOn(navigator, 'language', 'get').mockReturnValue('zh-CN')
  const host = document.createElement('div')
  const onSelect = vi.fn()
  try {
    render(h(ReadingSuggestion, { study, focus, locale: 'zh', onSelect }), host)
    expect(host.querySelector('button')?.textContent).toBe('推荐下一处阅读内容')
    expect(fetchMock).not.toHaveBeenCalled()
    await act(async () => { host.querySelector('button')!.click() })
    await vi.waitFor(() => expect(host.querySelector('[role="status"]')?.textContent).toContain('已启动且可连接'))
    expect(onSelect).not.toHaveBeenCalled()
    await act(async () => { host.querySelector('button')!.click() })
    await vi.waitFor(() => expect(host.querySelector('[role="status"] button')?.textContent).toContain(results.label))
    const suggestion = host.querySelector<HTMLButtonElement>('[role="status"] button')
    suggestion!.click()
    expect(onSelect).toHaveBeenCalledWith(results.id)
  } finally {
    render(null, host)
    vi.restoreAllMocks()
  }
})

it.each([
  { locale: 'en', browser: 'zh-TW', suffix: '', settings: 'System One decision model', room: 'provider shares the selected System One model', timeout: 'timed out', retry: 'try again', guide: 'Reading suggestions guide' },
  { locale: 'ja', browser: 'zh-CN', suffix: '.ja', settings: 'System One 判定モデル', room: 'System One 対応モデルを共有', timeout: 'タイムアウト', retry: 'もう一度', guide: '次に読む箇所の提案ガイド' },
  { locale: 'zh', browser: 'zh-CN', suffix: '.zh', settings: 'System One 判定模型', room: '共享了所选的 System One 模型', timeout: '超时', retry: '重试', guide: '阅读建议指南' },
  { locale: 'zh', browser: 'zh-TW', suffix: '.zh', settings: 'System One 判定模型', room: '分享所選的 System One 模型', timeout: '逾時', retry: '重試', guide: '閱讀建議指南' },
] as const)('shows localized 404 and timeout help for $locale ($browser)', async ({ locale, browser, suffix, settings, room, timeout, retry, guide }) => {
  configure()
  const controller = new AbortController()
  vi.spyOn(AbortSignal, 'timeout').mockReturnValue(controller.signal)
  fetchMock.mockResolvedValueOnce(Response.json({}, { status: 404 })).mockImplementationOnce(async (_url, init) => {
    controller.abort(new DOMException('Request timed out', 'TimeoutError'))
    init?.signal?.throwIfAborted()
    throw new Error('Expected the decision request to have an abort signal')
  })
  vi.spyOn(navigator, 'language', 'get').mockReturnValue(browser)
  const host = document.createElement('div')
  const status = () => host.querySelector('[role="status"]')
  const expectGuide = () => {
    const link = status()?.querySelector('a')
    expect(link?.textContent).toBe(guide)
    expect(link?.getAttribute('href')).toBe(`https://github.com/tik-choco/tc-papers/blob/main/docs/reading-suggestions${suffix}.md`)
  }

  try {
    render(h(ReadingSuggestion, { study, focus, locale, onSelect: vi.fn() }), host)
    await act(async () => { host.querySelector('button')!.click() })
    await vi.waitFor(() => expect(status()?.textContent).toContain(settings))
    expect(status()?.textContent).toContain('/v1')
    expect(status()?.textContent).toContain(room)
    expectGuide()

    await act(async () => { host.querySelector('button')!.click() })
    await vi.waitFor(() => expect(status()?.textContent).toContain(timeout))
    expect(status()?.textContent).toContain(retry)
    expectGuide()
  } finally {
    render(null, host)
    vi.restoreAllMocks()
  }
})
