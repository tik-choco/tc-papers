import { acceptPdf, scanPdf, storeRestoredPdf } from './pdf'
import { SAMPLE_ID, SAMPLE_PDF_HASH } from './sample'
import { loadPapers, patchPaper } from './store'

export function canReplacePdf(error: string | undefined): boolean {
  return error === 'PDF_MISSING' || error === 'PDF_READ_FAILED'
}

export async function replacePdf(id: string, file: File): Promise<void> {
  const pdf = await acceptPdf(file)
  if (pdf.id !== (id === SAMPLE_ID ? SAMPLE_PDF_HASH : id)) throw new Error('PDF_MISMATCH')
  const { text, scan } = await scanPdf(pdf.blob)
  const paper = loadPapers().find(p => p.id === id)
  if (!paper) return

  await storeRestoredPdf({ ...pdf, id, text })
  const current = loadPapers().find(p => p.id === id)
  if (current && canReplacePdf(current.error)) {
    patchPaper(id, { state: current.review ? 'done' : 'scanned', error: undefined, progress: undefined, scan: current.scan ?? scan })
  }
  window.dispatchEvent(new CustomEvent('tc-papers:pdf-changed', { detail: { id } }))
}
