import type { Paper } from '../types'
import { aiConfigured, ocrPage } from './ai'
import { aiErrorDetails, classifyAiError } from './aiErrors'
import { acceptPdf, deletePdf, saveScanCheckpoint, scanPdf, storePdf, type ScanOptions, type ScanPage } from './pdf'
import { loadPapers, mutatePapers } from './store'

/** Finish the first scan before the paper can appear in the library. */
export async function importPdf(file: File, onProgress: ScanOptions['onProgress'], confirmOcr: (id: string) => boolean): Promise<{ id: string; duplicate: boolean }> {
  const stored = await acceptPdf(file)
  const { id } = stored
  const exists = () => loadPapers().some(paper => paper.id === id)
  if (exists()) return { id, duplicate: true }

  const canOcr = aiConfigured('ocr')
  let ocrDeclined = false
  const pages: (ScanPage | null)[] = []
  let ocrError: unknown
  const { text, title, scan } = await scanPdf(stored.blob, {
    ocr: canOcr ? ocrPage : undefined,
    allowOcr: () => {
      ocrDeclined = !confirmOcr(id)
      return !ocrDeclined
    },
    onOcrError: error => { ocrError ??= error },
    onProgress,
    onPage: (page, result) => { pages[page - 1] = result },
  })
  // A reader who declines OCR can still open the PDF and retry OCR later.
  if (!ocrDeclined && !text.replace(/\[Page \d+\]|\s/g, '')) {
    if (!canOcr || classifyAiError(ocrError) === 'no-vision') throw new Error('NEEDS_OCR')
    throw ocrError ?? new Error('AI_NO_TEXT')
  }

  const commit = async () => {
    if (exists()) return { id, duplicate: true }
    const paper: Paper = {
      id, name: file.name.slice(0, 500), size: file.size,
      title: title || file.name.replace(/\.pdf$/i, '').slice(0, 500),
      addedAt: new Date().toISOString(), state: 'scanned', scanOnly: true, scan,
      ocrError: ocrError === undefined ? undefined : aiErrorDetails(ocrError),
    }
    await storePdf({ ...stored, text })
    try {
      if (scan.ocrFailed) await saveScanCheckpoint({ id, pages })
      if (exists()) return { id, duplicate: true }
      mutatePapers(current => [paper, ...current])
    } catch (error) {
      if (!exists()) await deletePdf(id).catch(() => {})
      throw error
    }
    return { id, duplicate: false }
  }
  return navigator.locks ? navigator.locks.request('tc-papers:import:' + id, commit) : commit()
}
