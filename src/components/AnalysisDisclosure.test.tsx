import { streamChatCompletion } from '@tik-choco/mistai'
import { Blob as NodeBlob } from 'node:buffer'
import { createHash, webcrypto } from 'node:crypto'
import { IDBFactory } from 'fake-indexeddb'
import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import { BODY, pdfFixture } from '../../tests/pdf-fixture'
import reviewResult from '../../public/sample/result.json'
import { App } from '../app'
import { getPdf } from '../lib/pdf'
import { loadPapers } from '../lib/store'

vi.mock('@tik-choco/mistai', async importOriginal => ({
  ...await importOriginal<typeof import('@tik-choco/mistai')>(),
  streamChatCompletion: vi.fn(),
}))

vi.mock('pdfjs-dist', async () => {
  // @ts-expect-error PDF.js ships the worker without TypeScript declarations.
  vi.stubGlobal('pdfjsWorker', await import('pdfjs-dist/legacy/build/pdf.worker.mjs'))
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs') as typeof import('pdfjs-dist')
  return {
    ...pdfjs,
    getDocument: (...args: Parameters<typeof pdfjs.getDocument>) => {
      const task = pdfjs.getDocument(...args)
      void task.promise.then(doc => {
        const getPage = doc.getPage.bind(doc)
        doc.getPage = async number => {
          const page = await getPage(number)
          // Keep real text extraction and replace the canvas renderer in this DOM environment.
          page.render = () => ({ promise: Promise.resolve(), cancel() {} }) as ReturnType<typeof page.render>
          return page
        }
      }, () => {})
      return task
    },
  }
})

const connection = 'http://127.0.0.1:12345/v1'
const cases = [
  ['en', 'Start review', 'Extract text with OCR', /extracted paper text.*selected AI connection/, /images of pages.*selected OCR connection/, /saved in this browser/],
  ['ja', 'レビューを開始', 'OCR で文字を読み取る', /抽出したテキスト.*選択した AI 接続先/, /ページの画像.*選択した OCR 用の AI 接続先/, /このブラウザーに保存/],
  ['zh-CN', '开始评审', '使用 OCR 提取文本', /提取的文本.*所选的 AI 连接/, /页面图像.*所选的 OCR 连接/, /保存在此浏览器/],
] as const

// Loading PDF.js and importing the first paper can take longer than vi.waitFor's 1s default when the full suite runs in parallel.
const wait = { timeout: 10_000 }

let host: HTMLDivElement
afterEach(() => {
  act(() => render(null, host))
  host.remove()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

it.each(cases)('discloses review text and OCR images before sending in %s', async (locale, review, ocr, textNotice, imageNotice, storageNotice) => {
  vi.stubGlobal('Blob', NodeBlob)
  vi.stubGlobal('crypto', webcrypto)
  vi.stubGlobal('indexedDB', new IDBFactory())
  vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('Network disabled'))))
  vi.spyOn(navigator, 'language', 'get').mockReturnValue(locale)
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ fillRect() {} } as unknown as CanvasRenderingContext2D)
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/jpeg;base64,fixture')
  localStorage.clear()
  history.replaceState(null, '', '/')
  localStorage.setItem('tc-papers:onboarding-done', '1')
  localStorage.setItem('tc-shared-llm-config-v1', JSON.stringify({
    v: 1, providers: [{ id: 'test', label: 'Test', baseUrl: connection, apiKey: 'test' }],
    presets: [{ id: 'model', label: 'Test model', providerId: 'test', model: 'fixture' }], defaultPresetId: 'model',
    network: { roomId: '' }, updatedAt: new Date().toISOString(),
  }))

  host = document.createElement('div')
  document.body.append(host)
  await act(async () => render(<App />, host))
  const input = host.querySelector<HTMLInputElement>('input[type=file]')!
  const button = (label: string) => Array.from(host.querySelectorAll('button')).find(el => el.textContent === label)
  const open = async (bytes: Buffer) => {
    Object.defineProperty(input, 'files', { configurable: true, value: [new File([new Uint8Array(bytes)], 'personal.pdf', { type: 'application/pdf' })] })
    await act(() => { input.dispatchEvent(new Event('change', { bubbles: true })) })
  }
  const confirm = vi.fn<(message?: string) => boolean>()
  vi.stubGlobal('confirm', confirm)
  for (const imageOnly of [false, true]) {
    const bytes = imageOnly ? pdfFixture('Personal scan', [[]]) : pdfFixture()
    const id = createHash('sha256').update(bytes).digest('hex')
    const label = imageOnly ? ocr : review
    const send = vi.mocked(streamChatCompletion)
    send.mockClear().mockResolvedValue(imageOnly ? BODY.join('\n') : JSON.stringify(reviewResult.review))
    const notice = imageOnly ? imageNotice : textNotice
    let accepted = false
    const seen: string[] = []
    confirm.mockImplementation(message => {
      expect(send).not.toHaveBeenCalled()
      seen.push(String(message))
      return accepted
    })
    await open(bytes)
    await vi.waitFor(() => expect(button(label)).toBeDefined(), wait)
    if (!imageOnly) await act(async () => button(label)!.click())
    expect(seen).toHaveLength(1)
    expect(seen[0]).toMatch(notice)
    expect(seen[0]).toMatch(storageNotice)
    expect(send).not.toHaveBeenCalled()
    expect((await getPdf(id))?.blob.size).toBe(bytes.length)
    expect(location.hash).toContain(id)

    accepted = true
    await act(async () => button(label)!.click())
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1), wait)
    expect(seen).toHaveLength(2)
    const [target, messages] = send.mock.calls[0]!
    expect(target.baseUrl).toBe(connection)
    if (imageOnly) expect(messages[0]?.content).toContainEqual(expect.objectContaining({
      image_url: expect.objectContaining({ url: 'data:image/jpeg;base64,fixture' }),
    }))
    else expect(messages[1]?.content).toContain(BODY[1])
    await vi.waitFor(() => expect(loadPapers().find(paper => paper.id === id)?.state).toBe(imageOnly ? 'scanned' : 'done'), wait)
  }
}, 30_000)
