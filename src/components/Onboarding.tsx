// First-run guide: welcome (sample, own PDF, or setup) -> shared AI settings (optional) -> feature tour.
import { useId, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { ArrowLeft, ArrowRight, Check, ClipboardCheck, Cloud, Cpu, FileUp, Library, ScanText, Sparkles, Waypoints, X } from 'lucide-preact'
import { LlmSettings } from '@tik-choco/mistai/preact'
import { loadAiPreferences } from '../lib/ai'
import { saveAiPreferences, subscribeAiPreferences } from '../lib/aiPreferences'
import { AI_COPY, settingsLocale } from '../aiCopy'
import type { Copy, Locale } from '../copy'

const STEP_COUNT = 3
const localSettings = { get: loadAiPreferences, set: saveAiPreferences, subscribe: subscribeAiPreferences }

export function Onboarding({ t: copy, locale, onClose, loadingSample, onSample, onOpenPdf }: { t: Copy; locale: Locale; onClose: () => void; loadingSample: boolean; onSample: () => void; onOpenPdf: () => void }) {
  const t = copy.onboarding
  const lang = settingsLocale(locale), ai = AI_COPY[lang]
  const [step, setStep] = useState(0)
  const progressId = useId()
  const sampleHintId = useId()
  const pdfOpenHintId = useId()
  const progress = t.stepProgress.replace('{n}', String(step + 1)).replace('{total}', String(STEP_COUNT))
  const heading = useRef<HTMLHeadingElement>(null)
  const previousStep = useRef(step)
  const dialog = useRef<HTMLDivElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const sampleButton = useRef<HTMLButtonElement>(null)

  useLayoutEffect(() => {
    const previousFocus = document.activeElement
    sampleButton.current?.focus()
    return () => {
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus()
    }
  }, [])

  useLayoutEffect(() => {
    if (step !== previousStep.current) {
      previousStep.current = step
      heading.current?.focus()
    } else if (!dialog.current?.contains(document.activeElement)) {
      closeButton.current?.focus()
    }
  }, [step, loadingSample])

  useLayoutEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented) return
      // Settings popups are rendered outside the guide by the shared settings UI.
      const popup = document.querySelector('.model-picker-overlay:not([inert])')
      if (event.key === 'Escape' && !popup) {
        event.preventDefault()
        onClose()
      }
      if (event.key !== 'Tab') return
      const scope = popup ?? dialog.current
      const controls = Array.from(scope?.querySelectorAll<HTMLElement>(
        'button, input, select, textarea, a[href], [tabindex]',
      ) ?? []).filter(element => element.tabIndex >= 0 && !element.matches(':disabled') &&
        !element.closest('[inert]') && element.getClientRects().length > 0 &&
        getComputedStyle(element).visibility === 'visible')
      const first = controls[0]
      const last = controls[controls.length - 1]
      const active = document.activeElement
      if (!scope?.contains(active) || active === (event.shiftKey ? first : last) || !first) {
        event.preventDefault()
        const next = event.shiftKey ? last : first
        next?.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const features = [
    { icon: FileUp, ...t.features.add },
    { icon: ClipboardCheck, ...t.features.review },
    { icon: Waypoints, ...t.features.study },
    { icon: ScanText, ...t.features.ocr },
    { icon: Library, ...t.features.viewer },
    { icon: Cloud, ...t.features.backup },
  ]
  return <div class="modal-backdrop">
    <div ref={dialog} class={`ob-card ${step === 1 ? 'ob-setup' : ''}`} role="dialog" aria-modal="true" aria-label={t.label}>
      <button ref={closeButton} class="icon ob-close" type="button" onClick={onClose} title={copy.close} aria-label={copy.close}><X size={18} /></button>
      {step === 0 && <div class="ob-body ob-welcome">
        <div class="ob-hero"><Sparkles size={34} /></div>
        <h2 ref={heading} class="ob-title" tabIndex={-1} aria-describedby={progressId}>{t.welcome}</h2>
        <div>
          <button ref={sampleButton} class="primary" type="button" aria-describedby={sampleHintId} disabled={loadingSample} onClick={onSample}>{loadingSample ? copy.sample.loading : copy.sample.first}</button>
          <p id={sampleHintId} class="muted" aria-hidden="true">{t.samplePreview}</p>
        </div>
        <div>
          <button class="ghost" type="button" aria-describedby={pdfOpenHintId} onClick={onOpenPdf}><FileUp size={15} />{copy.sample.openPdf}</button>
          <p id={pdfOpenHintId} class="pdf-open-hint muted" aria-hidden="true">{copy.pdfOpenHint}</p>
        </div>
        <p>{t.intro}</p>
      </div>}
      {step === 1 && <div class="ob-body">
        <div class="ob-step-head"><Cpu size={20} /><h2 ref={heading} class="ob-title" tabIndex={-1} aria-describedby={progressId}>{t.llmTitle}</h2></div>
        <p class="muted">{ai.note}</p>
        <LlmSettings locale={lang} localSettings={localSettings} voice={{ tts: {} }}
          tasks={(['review', 'study', 'ocr'] as const).map(id => ({ id, label: ai[id], reasoning: true }))} />
      </div>}
      {step === 2 && <div class="ob-body">
        <div class="ob-step-head"><Check size={20} /><h2 ref={heading} class="ob-title" tabIndex={-1} aria-describedby={progressId}>{t.doneTitle}</h2></div>
        <ul class="ob-features">{features.map(({ icon: Icon, name, text }) => <li key={name}><Icon size={16} /><span><strong>{name}</strong> - {text}</span></li>)}</ul>
        <p class="muted">{t.doneNote}</p>
      </div>}
      <footer class="ob-footer">
        <div id={progressId} class="ob-dots" role="group" aria-label={progress}>{Array.from({ length: STEP_COUNT }, (_, i) => <span key={i} class={i === step ? 'active' : ''} aria-current={i === step ? 'step' : undefined} />)}</div>
        <div class="ob-actions">
          {step > 0 && <button class="ghost" type="button" onClick={() => setStep(step - 1)}><ArrowLeft size={15} />{t.back}</button>}
          {step > 0 && <button class="ghost" type="button" disabled={loadingSample} onClick={onSample}>{loadingSample ? copy.sample.loading : copy.sample.first}</button>}
          {step === 0 && <button class="ghost" type="button" onClick={() => setStep(1)}>{t.start}<ArrowRight size={15} /></button>}
          {step === 1 && <button class="primary" type="button" onClick={() => setStep(2)}>{ai.continue}<ArrowRight size={15} /></button>}
          {step === 2 && <button class="primary" type="button" onClick={onClose}><Check size={15} />{t.finish}</button>}
        </div>
      </footer>
    </div>
  </div>
}
