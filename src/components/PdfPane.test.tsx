import { Blob as NodeBlob } from 'node:buffer'
import { webcrypto } from 'node:crypto'
import { IDBFactory } from 'fake-indexeddb'
import { h, render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import { COPY } from '../copy'
import { PdfPane } from './PdfPane'
import { createVaultAdapter } from '../lib/vault/adapter'
import { openDocument } from '../lib/pdf'
import { savePapers } from '../lib/store'

vi.mock('../lib/pdf', async importOriginal => ({
  ...await importOriginal<typeof import('../lib/pdf')>(),
  openDocument: vi.fn(async () => ({
    promise: Promise.resolve({ numPages: 0, getPage: async () => ({ getViewport: () => ({ width: 600, height: 800 }) }) }),
    destroy: vi.fn(),
  })),
}))

let container: HTMLDivElement | undefined
afterEach(() => {
  if (container) { render(null, container); container.remove() }
  vi.restoreAllMocks(); vi.unstubAllGlobals()
})

it('reloads an open PDF pane when the missing vault part arrives', async () => {
  localStorage.clear()
  vi.stubGlobal('Blob', NodeBlob)
  vi.stubGlobal('crypto', webcrypto)
  vi.stubGlobal('indexedDB', new IDBFactory())
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  const adapter = createVaultAdapter(), bytes = new TextEncoder().encode('%PDF-1.4\ncontent\n%%EOF')
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(n => n.toString(16).padStart(2, '0')).join('')
  savePapers([{ id: hash, name: 'paper.pdf', title: 'Paper', size: bytes.length, addedAt: '2026-01-01T00:00:00Z', state: 'error', error: 'PDF_MISSING' }])
  container = document.createElement('div'); document.body.append(container)
  const pane = () => h(PdfPane, { paperId: hash, target: null, onSelect: () => {}, t: COPY.en })
  await act(async () => { render(pane(), container!) })
  await vi.waitFor(() => expect(container!.textContent).toContain(COPY.en.errors.PDF_MISSING))
  await act(async () => {
    await adapter.parts!.write(`f:${hash}`, bytes)
    render(pane(), container!) // The parent also rerenders after the store's change event.
  })
  await vi.waitFor(() => expect(openDocument).toHaveBeenCalledOnce(), { timeout: 500 })
})
