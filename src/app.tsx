import { useEffect, useRef, useState } from 'preact/hooks'
import { FileUp, Library, Moon, Settings2, Sun, X } from 'lucide-preact'
import type { Paper } from './types'
import { AiFailure, failureMessage } from './components/AiFailure'
import { AI_ERROR_COPY, COPY, detectLocale, ZH_SAMPLE_COPY } from './copy'
import { loadPapers, mutatePapers, patchPaper, subscribePapers } from './lib/store'
import { acceptPdf, deletePdf, getPdf, storePdf } from './lib/pdf'
import { isPending, processPaper } from './lib/queue'
import { writeAppManifest } from './lib/appManifest'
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
import { openSamplePaper } from './lib/sample'

const hashParams = () => new URLSearchParams(location.hash.slice(1))
const readHash = () => hashParams().get('paper') || ''
const readMode = (): Mode => hashParams().get('mode') === 'study' ? 'study' : 'review'

export function App({ initialVaultCode = null }: { initialVaultCode?: string | null }) {
  const [locale] = useState(detectLocale)
  const chinese = navigator.language.toLowerCase().startsWith('zh')
  const t = chinese ? { ...COPY.en, sample: ZH_SAMPLE_COPY } : COPY[locale]
  const errorLabels = AI_ERROR_COPY[chinese ? 'zh' : locale]
  const openSettings = () => setSettings(true)
  const [papers, setPapers] = useState(loadPapers)
  const [selectedId, setSelectedId] = useState(readHash)
  const [mode, setMode] = useState(readMode)
  const [picker, setPicker] = useState(false)
  const [toolbarSlot, setToolbarSlot] = useState<HTMLElement | null>(null)
  const [settings, setSettings] = useState(Boolean(initialVaultCode))
  const [pendingVaultCode, setPendingVaultCode] = useState(initialVaultCode)
  const [linkSettings, setLinkSettings] = useState(Boolean(initialVaultCode))
  const [settingsVersion, setSettingsVersion] = useState(0)
  // First-run wizard: shown once on a fresh install, re-openable from settings. Closing it (any path) marks it done.
  const [onboarding, setOnboarding] = useState(shouldShowOnboarding)
  const [dragging, setDragging] = useState(false)
  const [loadingSample, setLoadingSample] = useState(false)
  const [notice, setNotice] = useState('')
  const [tick, setTick] = useState(0)
  const running = useRef(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const network = useAiNetwork(settings || onboarding)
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

  function closeOnboarding() { markOnboardingDone(); setOnboarding(false) }

  function select(id: string, nextMode: Mode = 'review') {
    setSelectedId(id); setMode(nextMode)
    const url = new URL(location.href)
    url.hash = id ? new URLSearchParams({ paper: id, ...(nextMode === 'study' ? { mode: 'study' } : {}) }).toString() : ''
    history.replaceState(null, '', url)
  }

  async function trySample() {
    if (loadingSample) return
    setLoadingSample(true)
    try {
      const id = await openSamplePaper()
      closeOnboarding()
      select(id)
    } catch {
      setNotice(t.sample.error)
    } finally {
      setLoadingSample(false)
    }
  }

  async function addFiles(files: File[]) {
    const errors: string[] = []
    let firstId = ''
    for (const file of files) {
      try {
        const stored = await acceptPdf(file)
        if (loadPapers().some(p => p.id === stored.id)) { errors.push(`${file.name}: ${t.duplicate}`); continue }
        await storePdf(stored)
        const paper: Paper = { id: stored.id, name: file.name.slice(0, 500), size: file.size, title: file.name.replace(/\.pdf$/i, '').slice(0, 500), addedAt: new Date().toISOString(), state: 'queued', scanOnly: true }
        mutatePapers(current => [paper, ...current.filter(p => p.id !== paper.id)])
        firstId ||= paper.id
      } catch (error) {
        const code = error instanceof Error ? error.message : ''
        errors.push(`${file.name}: ${t.errors[code] || t.errors.UNKNOWN}`)
      }
    }
    if (errors.length) setNotice(errors.join(' / '))
    if (files.length === 1 && firstId) select(firstId)
  }

  /** A PDF picked in tc-pdf-viewer joins the list like a dropped file, then opens in understanding mode. */
  async function importFromViewer(file: File) {
    const { id } = await acceptPdf(file)
    if (!loadPapers().some(p => p.id === id)) await addFiles([file])
    if (!loadPapers().some(p => p.id === id)) return
    setPicker(false)
    select(id, 'study')
  }

  /** Starts the first review, or reviews again. */
  async function rerun(paper: Paper, ocrOnly = false) {
    // Retry resumes where it failed: a finished scan is kept and only the review runs again.
    // Pages whose OCR failed are rescanned; the others come from the scan checkpoint.
    if ((ocrOnly || paper.state === 'error') && paper.scan?.ocrFailed) {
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

  return <div class={`shell ${dragging ? 'dragging' : ''} ${studying ? 'full' : ''}`}
    onDragOver={e => { e.preventDefault(); setDragging(true) }}
    onDragLeave={e => { if (!e.relatedTarget) setDragging(false) }}
    onDrop={e => { e.preventDefault(); setDragging(false); if (e.dataTransfer?.files.length) void addFiles(Array.from(e.dataTransfer.files)) }}>
    <header class="topbar">
      <a class="brand" href="#" onClick={e => { e.preventDefault(); select('') }}>TC Papers</a>
      {/* Understanding mode renders its toolbar here, so the whole header is one slim row. */}
      {studying && <div class="topbar-slot" ref={setToolbarSlot} />}
      <div class="top-actions">
        <button class="icon" aria-label={theme === 'light' ? t.toDark : t.toLight} title={theme === 'light' ? t.toDark : t.toLight} onClick={toggleTheme}>{theme === 'light' ? <Moon size={18} /> : <Sun size={18} />}</button>
        <button class="icon" aria-label={t.settings} title={t.settings} onClick={() => setSettings(true)}><Settings2 size={18} /></button>
      </div>
    </header>

    <main class={studying ? 'wide' : ''}>
      {selected && studying && !['queued', 'scanning', 'reviewing'].includes(selected.state) && (selected.ocrError || selected.error === 'NEEDS_OCR') &&
        <AiFailure error={selected.ocrError || 'NEEDS_OCR'} t={t} labels={errorLabels} onSettings={openSettings}
          onRetry={() => void rerun(selected, true)} />}
      {selected && studying ? <StudyView key={selected.id} paper={selected} errorLabels={errorLabels} onSettings={openSettings} t={t} locale={locale} toolbarSlot={toolbarSlot} onBack={() => select('')} onMode={m => select(selected.id, m)} />
        : selected ? <ReviewView paper={selected} t={t} errorLabels={errorLabels} onSettings={openSettings} onOcrRetry={() => void rerun(selected, true)} onBack={() => select('')} onMode={m => select(selected.id, m)} onRerun={() => void rerun(selected, Boolean(selected.scanOnly && selected.ocrError && selected.state === 'error'))} onRemove={() => remove(selected)} /> : <>
        <button class="dropzone" onClick={() => fileRef.current?.click()}>
          <FileUp size={28} strokeWidth={1.5} />
          <strong>{t.drop}</strong>
          <span class="muted">{t.choose} · {t.limit}</span>
        </button>
        <button class="ghost from-viewer" onClick={() => setPicker(true)}><Library size={15} />{t.viewer.pick}</button>
        {papers.length === 0 && !onboarding && <button class="ghost from-viewer" disabled={loadingSample} onClick={() => void trySample()}>{loadingSample ? t.sample.loading : t.sample.try}</button>}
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

    <input ref={fileRef} type="file" accept=".pdf,application/pdf" multiple hidden onChange={e => { void addFiles(Array.from(e.currentTarget.files || [])); e.currentTarget.value = '' }} />
    {dragging && <div class="drop-overlay"><FileUp size={40} strokeWidth={1.5} /><strong>{t.drop}</strong></div>}
    {notice && <div class="toast" role="alert"><span>{notice}</span><button class="icon" aria-label={t.close} onClick={() => setNotice('')}><X size={15} /></button></div>}
    {picker && <ViewerPicker t={t} onPick={importFromViewer} onClose={() => setPicker(false)} />}
    {settings && <AiSettings key={settingsVersion} locale={locale} network={network} pendingVaultCode={pendingVaultCode}
      onResolveVaultLink={() => setPendingVaultCode(null)}
      onClose={() => { setSettings(false); setLinkSettings(false) }}
      onSetup={() => { setSettings(false); setLinkSettings(false); setOnboarding(true) }} />}
    {onboarding && !(settings && linkSettings) && <Onboarding t={t} locale={locale} onClose={closeOnboarding} loadingSample={loadingSample} onSample={() => void trySample()} />}
  </div>
}
