import { Sparkles } from 'lucide-preact'
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { LlmSettings, useLlmConfig, useRoomProviders, type LlmLocalSettings } from '@tik-choco/mistai/preact'
import { vaultMessage } from '@tik-choco/mistvault'
import { VaultPanel } from '@tik-choco/mistvault/preact'
import { loadAiPreferences } from '../lib/ai'
import { saveAiPreferences, subscribeAiPreferences } from '../lib/aiPreferences'
import { testDecisionModel, type DecisionError } from '../lib/decision'
import { rooms } from '../lib/mist'
import { vault } from '../lib/vault'
import { AI_COPY, settingsLocale } from '../aiCopy'
import type { Locale } from '../copy'
import '@tik-choco/mistai/ui.css'
import '@tik-choco/mistvault/ui.css'

export function useAiNetwork(settingsOpen: boolean) {
  const { config } = useLlmConfig()
  const [preferences, setPreferences] = useState(loadAiPreferences)
  const [error, setError] = useState(false)
  useEffect(() => subscribeAiPreferences(() => setPreferences(loadAiPreferences())), [])
  useRoomProviders({
    config, roomProvide: preferences.roomProvide, consumers: rooms,
    taskRefs: Object.values(preferences.tasks).map(task => task.ref), settingsOpen,
  })
  const localSettings = useMemo(() => ({
    get: loadAiPreferences,
    set(next: LlmLocalSettings) {
      try { saveAiPreferences(next); setError(false) } catch { setError(true) }
    },
    subscribe: subscribeAiPreferences,
  }), [])
  return { config, preferences, localSettings, error }
}

export function AiSettings({ locale, network, openTasks, pendingVaultCode, onResolveVaultLink, onClose, onSetup }: {
  locale: Locale; network: ReturnType<typeof useAiNetwork>; pendingVaultCode: string | null; openTasks: boolean
  onResolveVaultLink: () => void; onClose: () => void; onSetup: () => void
}) {
  const lang = settingsLocale(locale), t = AI_COPY[lang]
  const vaultSection = useRef<HTMLDivElement>(null)
  const [linkError, setLinkError] = useState(false)
  useEffect(() => {
    if (pendingVaultCode) vaultSection.current?.scrollIntoView({ block: 'start' })
    setLinkError(false)
  }, [pendingVaultCode])
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('.model-picker-overlay:not([inert])')) onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])
  return <LlmSettings locale={lang} title={t.title} onClose={onClose} initialTab={pendingVaultCode ? 'sharing' : openTasks ? 'tasks' : undefined}
    localSettings={network.localSettings}
    voice={{ tts: {} }}
    headerSection={<><p class="muted">{t.note}</p>{network.error && <p role="alert" class="error-text">{t.storageError}</p>}</>}
    extraSections={tab => <>
      {tab === 'sharing' && <div class="vault-section" ref={vaultSection}>
        {pendingVaultCode && <div class="mv-panel mv-confirm vault-link-confirm" role="group" aria-label={vaultMessage(lang, 'confirm')}>
          <p>{vaultMessage(lang, 'confirmation')}</p>
          <div class="mv-row"><button type="button" onClick={() => {
            if (vault.importCode(pendingVaultCode)) onResolveVaultLink()
            else setLinkError(true)
          }}>{vaultMessage(lang, 'confirm')}</button>
          <button type="button" onClick={onResolveVaultLink}>{vaultMessage(lang, 'cancel')}</button></div>
          {linkError && <p role="alert">{vaultMessage(lang, 'invalid')}</p>}
        </div>}
        <VaultPanel controller={vault} locale={lang} appName="TC Papers" />
      </div>}
      {tab === 'tasks' && <DecisionTest t={t} />}
      <div class="modal-foot"><button class="ghost" onClick={onSetup}><Sparkles size={15} />{t.reopen}</button></div>
    </>}
    tasks={(['review', 'study', 'ocr', 'decision'] as const).map(id => id === 'decision'
      ? { id, label: t.decision, tip: t.decisionTip, reasoning: false }
      : { id, label: t[id], reasoning: true })} />
}

const TEST_MESSAGES = {
  configure: 'decisionConfigure', connection: 'decisionConnection', timeout: 'decisionTimeout', model: 'decisionModel',
  access: 'decisionAccess', invalid: 'decisionUnavailable', unavailable: 'decisionUnavailable',
} as const satisfies Record<DecisionError, keyof typeof AI_COPY.en>

/** Checks that the chosen decision model answers, with a message the reader can act on. */
export function DecisionTest({ t }: { t: typeof AI_COPY.en }) {
  const [state, setState] = useState<'idle' | 'testing' | { model: string } | { error: DecisionError }>('idle')
  const result = typeof state === 'object' ? state : null
  return <div class="decision-test">
    <button type="button" class="ghost" disabled={state === 'testing'} onClick={() => {
      setState('testing')
      void testDecisionModel().then(setState)
    }}>{state === 'testing' ? t.decisionTesting : t.decisionTest}</button>
    {result && ('model' in result
      ? <p role="status" class="ok">{t.decisionOk.replace('{model}', result.model)}</p>
      : <p role="alert" class="error-text">{t[TEST_MESSAGES[result.error]]}</p>)}
  </div>
}
