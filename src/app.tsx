import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { FileUp, Library, Moon, Settings2, Sun, X } from 'lucide-preact'
import type { Paper } from './types'
import { AiFailure, failureMessage } from './components/AiFailure'
import { AI_ERROR_COPY, COPY, PDF_ERROR_COPY, detectLocale } from './copy'
import { loadPapers, mutatePapers, patchPaper, subscribePapers } from './lib/store'
import { deletePdf, getPdf, storePdf } from './lib/pdf'
import { PdfFailure, type PdfImportFailure } from './components/PdfFailure'
import { importPdf } from './lib/importPdf'
import { aiConfigured } from './lib/ai'
import { isPending, processPaper } from './lib/queue'
import { writeAppManifest } from '@tik-choco/mistseed/manifest'
import { AiSettings, useAiNetwork } from './components/AiSettings'
import { ReviewView } from './components/ReviewView'
import { StudyView, type Mode } from './components/StudyView'
import { ViewerPicker } from './components/ViewerPicker'
import { PDF_VIEWER_INDEX_KEY } from './lib/pdfViewerLibrary'
import { progressText } from './components/ProgressView'
import { useTheme } from './hooks/useTheme'
import { Onboarding } from './components/Onboarding'
import { markOnboardingDone, shouldShowOnboarding } from './lib/onboarding'
import { takeVaultLink } from './lib/vault/link'
import { openSamplePaper, SAMPLE_ID } from './lib/sample'
import { clearMissingLastOpened, restoreLastOpened, saveLastOpened } from './lib/lastOpened'

const hashParams = () => new URLSearchParams(location.hash.slice(1))
const SAMPLE_ROUTE = 'sample'
const readHash = () => hashParams().get('paper') || ''
const readMode = (): Mode => hashParams().get('mode') === 'study' ? 'study' : 'review'

export function App({ initialVaultCode = null }: { initialVaultCode?: string | null }) {
  const [locale] = useState(detectLocale)
  const t = COPY[locale]
  const errorLabels = AI_ERROR_COPY[locale]
  const openSettings = () => { setOcrSettings(false); setSettings(true) }
  const openOcrSettings = () => { setOcrSettings(true); setSettings(true) }
  const [papers, setPapers] = useState(loadPapers)
  const [selectedId, setSelectedId] = useState(readHash)
  const [mode, setMode] = useState(readMode)
  const [picker, setPicker] = useState(false)
  const [toolbarSlot, setToolbarSlot] = useState<HTMLElement | null>(null)
  const [settings, setSettings] = useState(Boolean(initialVaultCode))
  const [ocrSettings, setOcrSettings] = useState(false)
  const [pendingVaultCode, setPendingVaultCode] = useState(initialVaultCode)
  const [linkSettings, setLinkSettings] = useState(Boolean(initialVaultCode))
  const [settingsVersion, setSettingsVersion] = useState(0)
  // First-run wizard: shown once on a fresh install, re-openable from settings. Closing it (any path) marks it done.
  const [onboarding, setOnboarding] = useState(shouldShowOnboarding)
  const [dragging, setDragging] = useState(false)
  const [loadingSample, setLoadingSample] = useState(false)
  const [notice, setNotice] = useState('')
  const [importFailures, setImportFailures] = useState<PdfImportFailure[]>([])
  const [importProgress, setImportProgress] = useState('')
  const importing = useRef(false)
  const disclosures = useRef(new Set<string>())
  const [tick, setTick] = useState(0)
  const running = useRef(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const openingSampleLink = selectedId === SAMPLE_ROUTE
  const showGuide = onboarding && !openingSampleLink && !(settings && linkSettings)
  const network = useAiNetwork(settings || showGuide)
  const { theme, toggleTheme } = useTheme()

  useEffect(() => { document.documentElement.lang = locale }, [locale])
  useEffect(() => subscribePapers(() => setPapers(loadPapers())), [])
  useEffect(() => {
    const onHash = () => {
      const code = takeVaultLink()
      if (code) { setPendingVaultCode(code); setLinkSettings(true); setSettingsVersion(n => n + 1); setSettings(true) }
      setSelectedId(readHash()); setMode(readMode())
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])
  useEffect(() => {
    if (!openingSampleLink) return
    let cancelled = false
    void openSamplePaper().then(id => {
      if (cancelled || readHash() !== SAMPLE_ROUTE) return
      closeOnboarding()
      setImportFailures([])
      setSelectedId(id)
    }).catch(() => {
      if (cancelled || readHash() !== SAMPLE_ROUTE) return
      setSelectedId('')
      setNotice(t.sample.error)
    })
    return () => { cancelled = true }
  }, [openingSampleLink])
  useEffect(() => { writeAppManifest({ app: 'tc-papers', version: '0.1.0', publishes: ['papers-backup'], consumes: [], reads: ['tc-shared-llm-config-v1', PDF_VIEWER_INDEX_KEY] }) }, [])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 4000)
    return () => clearTimeout(timer)
  }, [notice])

  // One paper at a time; re-evaluated whenever the list, the AI config or the previous job changes.
  useEffect(() => {
    if (running.current) return
    const next = papers.find(isPending)
    if (!next) return
    running.current = true
    void processPaper(next, locale).finally(() => { running.current = false; setTick(n => n + 1) })
  }, [papers, network.config, network.preferences, tick])

  function confirmSharing(id: string, task: 'ocr' | 'review' | 'study') {
    const key = task + ':' + id
    if (disclosures.current.has(key)) return true
    if (!window.confirm(task === 'ocr' ? t.confirmOcr : t.confirmTextAnalysis)) return false
    disclosures.current.add(key)
    return true
  }

  function closeOnboarding() { markOnboardingDone(); setOnboarding(false) }

  function select(id: string, nextMode: Mode = 'review') {
    setSelectedId(id); setMode(nextMode)
    const url = new URL(location.href)
    const paper = id === SAMPLE_ID && readHash() === SAMPLE_ROUTE ? SAMPLE_ROUTE : id
    url.hash = id ? new URLSearchParams({ paper, ...(nextMode === 'study' ? { mode: 'study' } : {}) }).toString() : ''
    history.replaceState(null, '', url)
  }

  async function trySample() {
    if (loadingSample) return
    setLoadingSample(true)
    try {
      const id = await openSamplePaper()
      closeOnboarding()
      setImportFailures([])
      select(id)
    } catch {
      setNotice(t.sample.error)
    } finally {
      setLoadingSample(false)
    }
  }

  function showImportFailures(failures: PdfImportFailure[]) {
    setImportFailures(failures)
    if (onboarding) closeOnboarding()
    setPicker(false)
    select('')
  }

  async function addFiles(files: File[], fromViewer = false) {
    if (!files.length || importing.current) return
    importing.current = true
    setImportFailures([])
    setNotice('')
    select('')
    if (onboarding) closeOnboarding()
    if (fromViewer) setPicker(false)
    const failures: PdfImportFailure[] = []
    let firstId = ''
    try {
      for (const file of files) {
        setImportProgress(t.states.scanning)
        try {
          const { id, duplicate } = await importPdf(file, (done, total, ocr) => {
            setImportProgress(ocr ? t.progress.ocr(done + 1, total) : t.progress.scan(done, total))
          }, id => confirmSharing(id, 'ocr'))
          if (duplicate && !fromViewer) setNotice(`${file.name}: ${t.duplicate}`)
          else firstId ||= id
        } catch (error) {
          failures.push({ name: file.name, error })
        }
      }
      if (failures.length) showImportFailures(failures)
      else if (files.length === 1 && firstId) {
        const paper = loadPapers().find(p => p.id === firstId)
        const deferredOcr = paper?.scan?.ocrFailed && !paper.ocrError
        select(firstId, fromViewer || deferredOcr || !aiConfigured('review') ? 'study' : 'review')
      }
      const needsOcr = failures.some(({ error }) => error instanceof Error && error.message === 'NEEDS_OCR')
      if (needsOcr && !aiConfigured('ocr')) setOnboarding(true)
    } finally {
      importing.current = false
      setImportProgress('')
    }
  }

  /** Starts the first review, or reviews again. */
  async function rerun(paper: Paper, ocrOnly = false) {
    const rescan = Boolean(paper.scan?.ocrFailed && (ocrOnly || paper.state === 'error' || !paper.ocrError))
    if (!ocrOnly && !paper.review && !confirmSharing(paper.id, 'review')) return
    if ((ocrOnly || rescan) && !confirmSharing(paper.id, 'ocr')) return
    if (!aiConfigured(ocrOnly ? 'ocr' : 'review')) setOnboarding(true)
    // Retry resumes where it failed: a finished scan is kept and only the review runs again.
    // Pages whose OCR failed are rescanned; the others come from the scan checkpoint.
    if (rescan) {
      const stored = await getPdf(paper.id).catch(() => undefined)
      if (stored) await storePdf({ ...stored, text: '' })
      patchPaper(paper.id, { state: 'queued', error: undefined, scan: undefined, ocrError: undefined, scanOnly: ocrOnly || undefined })
    } else patchPaper(paper.id, { state: 'queued', error: undefined, scanOnly: undefined })
  }

  function remove(paper: Paper) {
    mutatePapers(current => current.filter(p => p.id !== paper.id))
    void deletePdf(paper.id).catch(() => {})
    select('')
  }

  const selected = papers.find(p => p.id === selectedId)
  const studying = Boolean(selected) && mode === 'study'
  const lastOpened = !location.hash ? restoreLastOpened(papers) : undefined
  const openedId = selected?.id
  const showLibraryPdfHint = papers.length === 0 && !showGuide

  useLayoutEffect(() => {
    if (openedId) saveLastOpened(openedId, mode)
  }, [openedId, mode])
  useEffect(() => { clearMissingLastOpened(papers) }, [papers])

  return <div class={`shell ${dragging ? 'dragging' : ''} ${studying ? 'full' : ''}`}
    onDragOver={e => { e.preventDefault(); setDragging(true) }}
    onDragLeave={e => { if (!e.relatedTarget) setDragging(false) }}
    onDrop={e => { e.preventDefault(); setDragging(false); if (e.dataTransfer?.files.length) void addFiles(Array.from(e.dataTransfer.files)) }}>
    <header class="topbar">
      <a class="brand" href="#" onClick={e => { e.preventDefault(); select('') }}>TC Papers</a>
      {/* Understanding mode renders its toolbar here, so the whole header is one slim row. */}
      {studying && <div class="topbar-slot" ref={setToolbarSlot} />}
      <div class="top-actions">
        {selected?.sample && <button class="ghost" onClick={() => fileRef.current?.click()}>{t.sample.openPdf}</button>}
        <button class="icon" aria-label={theme === 'light' ? t.toDark : t.toLight} title={theme === 'light' ? t.toDark : t.toLight} onClick={toggleTheme}>{theme === 'light' ? <Moon size={18} /> : <Sun size={18} />}</button>
        <button class="icon" aria-label={t.settings} title={t.settings} onClick={openSettings}><Settings2 size={18} /></button>
      </div>
    </header>

    <main class={studying ? 'wide' : ''}>
      {selected && studying && selected.state === 'scanned' && !!selected.scan?.ocrFailed && !selected.ocrError &&
        <button class="ghost" onClick={() => void rerun(selected, true)}>{t.startOcr}</button>}
      {selected && studying && !['queued', 'scanning', 'reviewing'].includes(selected.state) && (selected.ocrError || selected.error === 'NEEDS_OCR') &&
        <AiFailure error={selected.ocrError || 'NEEDS_OCR'} t={t} labels={errorLabels} onSettings={openOcrSettings}
          onRetry={() => void rerun(selected, true)} />}
      {selected && studying ? <StudyView key={selected.id} paper={selected} errorLabels={errorLabels} onSettings={openSettings} onSetup={() => setOnboarding(true)} confirmAnalysis={() => confirmSharing(selected.id, 'study')} t={t} locale={locale} toolbarSlot={toolbarSlot} onBack={() => select('')} onMode={m => select(selected.id, m)} />
        : selected ? <ReviewView key={selected.id} paper={selected} t={t} errorLabels={errorLabels} onSettings={openSettings} onOcrRetry={() => void rerun(selected, true)} onBack={() => select('')} onMode={m => select(selected.id, m)} onRerun={() => void rerun(selected, Boolean(selected.scanOnly && selected.ocrError && selected.state === 'error'))} onRemove={() => remove(selected)} /> : <>
        {lastOpened && <ul class="papers">
          <li><button onClick={() => select(lastOpened.paper.id, lastOpened.mode)}>
            {t.continueReading(lastOpened.paper.title)}
          </button></li>
        </ul>}
        <button class={papers.length === 0 ? 'dropzone empty' : 'dropzone'} aria-describedby={showLibraryPdfHint ? 'library-pdf-open-hint' : undefined} disabled={Boolean(importProgress)} onClick={() => fileRef.current?.click()}>
          <FileUp size={28} strokeWidth={1.5} />
          <strong class="dropzone-instruction">{t.drop}</strong>
          <strong class="dropzone-picker">{t.choosePdf}</strong>
          <span class="muted"><span class="dropzone-instruction">{t.choose} · </span>{t.limit}</span>
        </button>
        {showLibraryPdfHint && <div id="library-pdf-open-hint" class="pdf-open-hint muted">
          <div>{t.pdfOpenHint}</div>
          <div>{t.pdfStorageHint}</div>
        </div>}
        {importProgress && <p role="status">{importProgress}</p>}
        {importFailures.map((failure, i) => <PdfFailure key={i} failure={failure}
          labels={PDF_ERROR_COPY[locale]} actions={errorLabels} errors={t.errors} sample={t.sample} loadingSample={loadingSample}
          onChoose={() => fileRef.current?.click()} onSettings={openOcrSettings} onSample={() => void trySample()} />)}
        <button class="ghost from-viewer" aria-describedby="viewer-pick-hint" disabled={Boolean(importProgress)} onClick={() => setPicker(true)}><Library size={15} />{t.viewer.pick}</button>
        <p id="viewer-pick-hint" class="muted small viewer-pick-hint">{t.viewer.hint}</p>
        {papers.length === 0 && !onboarding && !importFailures.length && !importProgress && <button class="ghost from-viewer" disabled={loadingSample} onClick={() => void trySample()}>{loadingSample ? t.sample.loading : t.sample.try}</button>}
        {papers.length > 0 && <ul class="papers">
          {papers.map(paper => <li key={paper.id}>
            <button onClick={() => select(paper.id)}>
              {paper.state === 'done' && paper.score ? <span class={`score-badge d-${paper.score.decision}`}>{paper.score.total}</span>
                : paper.state === 'scanned' && !paper.ocrError ? <span class="score-badge pending">–</span>
                : <span class={`score-badge pending ${paper.state === 'error' || paper.error || paper.ocrError ? 'failed' : ''}`}>{paper.state === 'error' || paper.error || paper.ocrError ? '!' : <span class="spinner" />}</span>}
              <span class="p-main">
                <span class="p-title">{paper.sample && t.sample.label + ' · '}{paper.title}</span>
                <span class="muted">{paper.state === 'done' && paper.score && !paper.ocrError ? t.decisions[paper.score.decision as keyof typeof t.decisions]
                  : (paper.error || paper.ocrError) ? failureMessage((paper.error || paper.ocrError)!, t, errorLabels) : progressText(paper, t)}</span>
              </span>
            </button>
          </li>)}
        </ul>}
      </>}
    </main>

    <input ref={fileRef} type="file" accept=".pdf,application/pdf" multiple hidden onChange={e => { const files = Array.from(e.currentTarget.files || []); if (files.length) setPicker(false); void addFiles(files); e.currentTarget.value = '' }} />
    {dragging && <div class="drop-overlay"><FileUp size={40} strokeWidth={1.5} /><strong>{t.drop}</strong></div>}
    {notice && <div class="toast" role="alert"><span>{notice}</span><button class="icon" aria-label={t.close} onClick={() => setNotice('')}><X size={15} /></button></div>}
    {picker && <ViewerPicker t={t} onChoose={() => fileRef.current?.click()} onPick={file => addFiles([file], true)} onError={(name, error) => showImportFailures([{ name, error }])} onClose={() => setPicker(false)} />}
    {settings && <AiSettings key={settingsVersion} locale={locale} network={network} openTasks={ocrSettings} pendingVaultCode={pendingVaultCode}
      onResolveVaultLink={() => setPendingVaultCode(null)}
      onClose={() => { setSettings(false); setLinkSettings(false) }}
      onSetup={() => { setSettings(false); setLinkSettings(false); setOnboarding(true) }} />}
    {showGuide && <Onboarding t={t} locale={locale} onClose={closeOnboarding} loadingSample={loadingSample} onSample={() => void trySample()} onOpenPdf={() => fileRef.current?.click()} />}
  </div>
}
