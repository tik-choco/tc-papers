import { Blob as NodeBlob } from 'node:buffer'
import { createHash, webcrypto } from 'node:crypto'
import { IDBFactory } from 'fake-indexeddb'
import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import results from '../../public/sample/result.json'
import { pdfFixture } from '../../tests/pdf-fixture'
import { App } from '../app'
import { COPY } from '../copy'
import { getPdf, storePdf } from '../lib/pdf'
import { STORAGE_KEY } from '../lib/store'

vi.mock('pdfjs-dist', async () => {
  // @ts-expect-error PDF.js ships the worker without TypeScript declarations.
  vi.stubGlobal('pdfjsWorker', await import('pdfjs-dist/legacy/build/pdf.worker.mjs'))
  return import('pdfjs-dist/legacy/build/pdf.mjs')
})

// Loading PDF.js and reopening a real document can exceed the default one-second wait in parallel runs.
const wait = { timeout: 10_000 }

let host: HTMLDivElement
afterEach(() => {
  act(() => render(null, host))
  host.remove()
  vi.unstubAllGlobals()
})

it.each(['missing', 'unreadable'])('restores the %s PDF and keeps saved results after reopening', async unavailable => {
  vi.stubGlobal('Blob', NodeBlob)
  vi.stubGlobal('crypto', webcrypto)
  vi.stubGlobal('indexedDB', new IDBFactory())
  vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  const fetch = vi.fn(() => Promise.reject(new Error('Network disabled')))
  vi.stubGlobal('fetch', fetch)
  localStorage.clear()
  history.replaceState(null, '', '/')

  const bytes = pdfFixture()
  const id = createHash('sha256').update(bytes).digest('hex')
  const paper = { id, name: 'fixture.pdf', title: 'Saved fixture paper', size: bytes.length, addedAt: '2026-01-01', state: 'done', ...results }
  const saved = JSON.stringify([paper])
  localStorage.setItem('tc-papers:onboarding-done', '1')
  localStorage.setItem(STORAGE_KEY, saved)
  if (unavailable === 'unreadable') {
    await storePdf({ id, blob: new Blob(['damaged'], { type: 'application/pdf' }), text: '' })
  }

  host = document.createElement('div')
  document.body.append(host)
  const button = (label: string) => Array.from(host.querySelectorAll('button')).find(el => el.textContent?.includes(label))
  const choose = async (file?: File) => {
    const input = host.querySelector<HTMLInputElement>('input[aria-label="Replace PDF"]')!
    const click = vi.spyOn(input, 'click')
    await act(async () => button('Replace PDF')!.click())
    expect(click).toHaveBeenCalled()
    click.mockRestore()
    Object.defineProperty(input, 'files', { configurable: true, value: file ? [file] : [] })
    await act(() => { input.dispatchEvent(new Event(file ? 'change' : 'cancel', { bubbles: true })) })
  }

  await act(async () => render(<App />, host))
  await act(async () => button(paper.title)!.click())
  const unavailableMessage = COPY.en.errors[unavailable === 'missing' ? 'PDF_MISSING' : 'PDF_READ_FAILED']
  await vi.waitFor(() => {
    expect(host.textContent).toContain(unavailableMessage)
    expect(button('Replace PDF')).toBeDefined()
  }, wait)
  expect(host.textContent).toContain(results.review.summary)
  if (unavailable === 'unreadable') {
    await act(async () => button('Understand')!.click())
    await vi.waitFor(() => {
      expect(host.textContent).toContain(unavailableMessage)
      expect(button('Replace PDF')).toBeDefined()
    }, wait)
  }
  await choose()
  expect(localStorage.getItem(STORAGE_KEY)).toBe(saved)
  await choose(new File(['invalid'], paper.name, { type: 'application/pdf' }))
  await vi.waitFor(() => expect(host.textContent).toContain(COPY.en.errors.PDF_INVALID), wait)
  await choose(new File([pdfFixture('Different PDF')], paper.name, { type: 'application/pdf' }))
  await vi.waitFor(() => expect(host.textContent).toContain(COPY.en.errors.PDF_MISMATCH), wait)
  expect((await getPdf(id))?.blob.size).toBe(unavailable === 'missing' ? undefined : 'damaged'.length)
  expect(localStorage.getItem(STORAGE_KEY)).toBe(saved)

  await choose(new File([bytes], paper.name, { type: 'application/pdf' }))
  if (unavailable === 'missing') {
    await vi.waitFor(() => expect(host.querySelector('a[href^="blob:"]')).toBeTruthy(), wait)
    await act(async () => button('Understand')!.click())
  }
  await vi.waitFor(() => expect(host.querySelector('.pdf-page canvas')).toBeTruthy(), wait)
  expect(location.hash).toContain(`paper=${id}`)
  await act(async () => render(null, host))
  await act(async () => render(<App />, host))
  await vi.waitFor(() => expect(host.querySelector('.pdf-page canvas')).toBeTruthy(), wait)
  expect(host.textContent).toContain(results.study.thesis)
  await act(async () => button('Review')!.click())
  expect(host.textContent).toContain(results.review.summary)
  expect(localStorage.getItem(STORAGE_KEY)).toBe(saved)
  expect(fetch).not.toHaveBeenCalled()
}, 30_000)
