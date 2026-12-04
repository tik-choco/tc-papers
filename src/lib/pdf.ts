import type { ScanInfo } from '../types'

export interface StoredPdf { id: string; blob: Blob; text: string }
/** One finished page of a scan. */
export interface ScanPage { text: string; ocr: boolean }
/** Pages finished so far, by index (page - 1). Holes are pages still to do (e.g. OCR failed or unavailable). */
export interface ScanCheckpoint { id: string; pages: (ScanPage | null)[] }
export const MAX_PDF_SIZE = 50 * 1024 * 1024
export const MAX_PAGES = 40
export const MAX_CHARS = 120_000
/** Pages with fewer visible characters than this are treated as images and sent to OCR. */
export const MIN_PAGE_CHARS = 40

async function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('tc-papers:pdfs-v1', 3)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains('pdfs')) db.createObjectStore('pdfs', { keyPath: 'id' })
      // Kept apart from the PDF blob so saving a page never rewrites the file.
      if (!db.objectStoreNames.contains('scans')) db.createObjectStore('scans', { keyPath: 'id' })
      if (!db.objectStoreNames.contains('vaultParts')) db.createObjectStore('vaultParts', { keyPath: 'id' })
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(new Error('PDF_STORAGE'))
  })
}
async function transaction<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>, name: 'pdfs' | 'scans' | 'vaultParts' = 'pdfs'): Promise<T> {
  let db: IDBDatabase
  try { db = await database() } catch { throw new Error('PDF_STORAGE') }
  return new Promise((resolve, reject) => {
    const tx = db.transaction(name, mode)
    const request = action(tx.objectStore(name))
    tx.oncomplete = () => { db.close(); resolve(request.result) }
    tx.onerror = tx.onabort = () => { db.close(); reject(new Error('PDF_STORAGE')) }
  })
}
export async function storePdf(pdf: StoredPdf): Promise<void> { await transaction('readwrite', store => store.put(pdf)) }
/** Preserve any cache written while an immutable PDF part was being fetched. */
export async function storeRestoredPdf(pdf: StoredPdf): Promise<void> {
  const db = await database()
  return new Promise((resolve, reject) => {
    const tx = db.transaction('pdfs', 'readwrite'), store = tx.objectStore('pdfs')
    const request = store.get(pdf.id)
    request.onsuccess = () => {
      const current = request.result as StoredPdf | undefined
      store.put({ ...pdf, text: current?.text || pdf.text })
    }
    tx.oncomplete = () => { db.close(); resolve() }
    tx.onerror = tx.onabort = () => { db.close(); reject(new Error('PDF_STORAGE')) }
  })
}
export function getPdf(id: string): Promise<StoredPdf | undefined> { return transaction('readonly', store => store.get(id)) }
export function getVaultPart(id: string): Promise<{ id: string; bytes: Uint8Array } | undefined> {
  return transaction('readonly', store => store.get(id), 'vaultParts')
}
export async function storeVaultPart(id: string, bytes: Uint8Array): Promise<void> {
  await transaction('readwrite', store => store.put({ id, bytes: bytes.slice() }), 'vaultParts')
}
export async function deletePdf(id: string): Promise<void> {
  await transaction('readwrite', store => store.delete(id))
  await deleteScanCheckpoint(id)
}
export function getScanCheckpoint(id: string): Promise<ScanCheckpoint | undefined> { return transaction('readonly', store => store.get(id), 'scans') }
export async function saveScanCheckpoint(checkpoint: ScanCheckpoint): Promise<void> { await transaction('readwrite', store => store.put(checkpoint), 'scans') }
export async function deleteScanCheckpoint(id: string): Promise<void> { await transaction('readwrite', store => store.delete(id), 'scans') }

/** Validates and hashes a file before parsing it. */
export async function acceptPdf(file: File): Promise<StoredPdf> {
  if (file.size > MAX_PDF_SIZE) throw new Error('PDF_TOO_LARGE')
  const pdfType = !file.type || file.type === 'application/pdf' || file.type === 'application/octet-stream'
  if (!file.size || !pdfType || !/\.pdf$/i.test(file.name)) throw new Error('PDF_INVALID')
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (!new TextDecoder().decode(bytes.subarray(0, 1024)).includes('%PDF-')) throw new Error('PDF_INVALID')
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  const id = [...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, '0')).join('')
  return { id, blob: new Blob([bytes], { type: 'application/pdf' }), text: '' }
}

export async function openDocument(blob: Blob) {
  const pdfjs = await import('pdfjs-dist')
  const { default: workerSrc } = await import('pdfjs-dist/build/pdf.worker.min.mjs?url')
  pdfjs.GlobalWorkerOptions.workerSrc = workerSrc
  const base = import.meta.env.BASE_URL
  return pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), isEvalSupported: false, useSystemFonts: true, cMapUrl: base + 'pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: base + 'pdfjs/standard_fonts/', wasmUrl: base + 'pdfjs/wasm/' })
}

export interface ScanOptions {
  /** OCR one rendered page (JPEG data URL). Omit when no OCR model is available. */
  ocr?: (dataUrl: string, page: number) => Promise<string>
  /** Ask once, when the first page that needs OCR is found. */
  allowOcr?: () => boolean
  onOcrError?: (error: unknown) => void
  onProgress?: (done: number, total: number, ocr: boolean) => void
  /** Pages finished by an earlier, interrupted scan; these are reused instead of read again. */
  done?: readonly (ScanPage | null)[]
  /** Called once a page is final (text layer found or OCR succeeded), before the next page starts. */
  onPage?: (page: number, result: ScanPage) => void | Promise<void>
}

/**
 * Text layer first; pages without one are rendered and OCR'd (same approach as tc-pdf-viewer,
 * but only for pages that need it). Output uses [Page N] markers so evidence can cite pages.
 */
export async function scanPdf(blob: Blob, { ocr, allowOcr, onOcrError, onProgress, done = [], onPage }: ScanOptions = {}): Promise<{ text: string; title: string; scan: ScanInfo }> {
  const task = await openDocument(blob)
  try {
    const doc = await task.promise
    const metadata = await doc.getMetadata().catch(() => null)
    const info = metadata?.info as { Title?: unknown } | undefined
    const rawTitle = typeof info?.Title === 'string' ? info.Title.trim().replace(/[\u0000-\u001f]/g, ' ') : ''
    const title = rawTitle && !/^(untitled|document|microsoft word\s*-?)/i.test(rawTitle) ? rawTitle.slice(0, 500) : ''
    const total = Math.min(doc.numPages, MAX_PAGES)
    let ocrAllowed: boolean | undefined
    let text = '', ocrPages = 0, ocrFailed = 0, scannedPages = 0
    for (let n = 1; n <= total && text.length < MAX_CHARS; n++) {
      const saved = done[n - 1]
      if (saved) {
        if (saved.ocr) ocrPages++
        text += '\n[Page ' + n + ']\n' + saved.text
        scannedPages = n
        onProgress?.(n, total, false)
        continue
      }
      const page = await doc.getPage(n)
      const content = await page.getTextContent()
      let pageText = content.items.map(item => 'str' in item ? item.str + (item.hasEOL ? '\n' : ' ') : '').join('')
      const needsOcr = pageText.replace(/\s/g, '').length < MIN_PAGE_CHARS
      let final = !needsOcr
      if (needsOcr && ocr && allowOcr) ocrAllowed ??= allowOcr()
      if (needsOcr && ocrAllowed === false) ocrFailed++
      if (needsOcr && ocr && ocrAllowed !== false) {
        onProgress?.(n - 1, total, true)
        const viewport = page.getViewport({ scale: 2 })
        const canvas = document.createElement('canvas')
        canvas.width = Math.floor(viewport.width); canvas.height = Math.floor(viewport.height)
        const context = canvas.getContext('2d', { alpha: false })!
        context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height)
        await page.render({ canvas, canvasContext: context, viewport }).promise
        try { pageText = await ocr(canvas.toDataURL('image/jpeg', 0.85), n); ocrPages++; final = true }
        catch (error) { onOcrError?.(error); if (++ocrFailed >= 2 && !ocrPages) ocr = undefined } // e.g. a text-only model: stop retrying
        canvas.width = canvas.height = 0
      }
      page.cleanup()
      // Pages still waiting for OCR are left out so a later scan retries only them.
      if (final) await onPage?.(n, { text: pageText, ocr: needsOcr })
      text += '\n[Page ' + n + ']\n' + pageText
      scannedPages = n
      onProgress?.(n, total, false)
    }
    const truncated = text.length > MAX_CHARS || doc.numPages > scannedPages
    text = text.slice(0, MAX_CHARS)
    return { text, title, scan: { pages: doc.numPages, scannedPages, ocrPages, ocrFailed, chars: text.length, truncated } }
  } finally { await task.destroy().catch(() => {}) }
}
