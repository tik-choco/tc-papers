import { useState } from 'preact/hooks'
import { settingsLocale } from '../aiCopy'
import type { Locale } from '../copy'
import { suggestReading, type SuggestionError } from '../lib/readingSuggestion'
import type { StoryNode, Study } from '../types'
import { MathText } from './MathText'

export const READING_SUGGESTION_COPY = {
  en: {
    ask: 'Suggest what to read next', loading: 'Finding the next section…', open: 'Read next',
    configure: 'Choose a System One model under “System One decision model” in model settings.',
    connection: 'Check that the decision service or room provider is running and reachable.',
    model: 'The decision route or selected model may be unavailable. Check “System One decision model” in model settings. For HTTP, use the OpenAI-compatible base URL ending in /v1 and check that the decision route is enabled. For rooms, check that the provider shares the selected System One model.',
    access: 'Check the decision service credentials or room permissions.',
    invalid: 'The service did not return a section from this outline. Try again, or pick a section from the outline.',
    unavailable: 'The decision service could not provide a suggestion. Try again.',
    timeout: 'The request timed out or was interrupted. Check that your service or room provider is reachable, then try again.',
    nextInOutline: 'Open next section in outline',
    settings: 'Open AI settings', guide: 'Reading suggestions guide', guidePath: 'reading-suggestions.md',
  },
  ja: {
    ask: '次に読む箇所を提案', loading: '次に読む箇所を探しています…', open: '次に読む',
    configure: 'モデル設定の「System One 判定モデル」で System One 対応モデルを選んでください。',
    connection: '判定サービスやルームの提供元が起動していて、接続できるか確認してください。',
    model: '判定ルートまたは選択したモデルを利用できない可能性があります。モデル設定の「System One 判定モデル」を確認してください。HTTP 接続では /v1 で終わる OpenAI 互換のベース URL を使い、判定ルートが有効か確認してください。ルーム接続では、提供元が選択した System One 対応モデルを共有しているか確認してください。',
    access: '判定サービスの認証情報やルームのアクセス権を確認してください。',
    invalid: '論文の構成に含まれる箇所を取得できませんでした。もう一度試すか、構成から箇所を選んでください。',
    unavailable: '提案を取得できませんでした。もう一度お試しください。',
    timeout: 'リクエストがタイムアウトしたか、中断されました。サービスまたはルームの提供元に接続できることを確認してから、もう一度お試しください。',
    nextInOutline: '構成の次の項目を開く',
    settings: 'AI 設定を開く', guide: '次に読む箇所の提案ガイド', guidePath: 'reading-suggestions.ja.md',
  },
  'zh-CN': {
    ask: '推荐下一处阅读内容', loading: '正在查找下一处阅读内容…', open: '接着读',
    configure: '请在模型设置的「System One 判定模型」中选择支持 System One 的模型。',
    connection: '请确认决策服务或房间提供方已启动且可连接。',
    model: '决策路由或所选模型可能不可用。请检查模型设置中的「System One 判定模型」。通过 HTTP 连接时，请使用以 /v1 结尾的 OpenAI 兼容基础 URL，并确认决策路由已启用。通过房间连接时，请确认提供方共享了所选的 System One 模型。',
    access: '请检查决策服务的凭据或房间权限。',
    invalid: '服务未返回提纲中的任何章节。请重试，或从提纲中选择章节。',
    unavailable: '决策服务暂时无法提供建议，请重试。',
    timeout: '请求超时或中断。请确认服务或房间提供方可连接，然后重试。',
    nextInOutline: '打开提纲中的下一节',
    settings: '打开 AI 设置', guide: '阅读建议指南', guidePath: 'reading-suggestions.zh.md',
  },
  'zh-TW': {
    ask: '推薦下一處閱讀內容', loading: '正在尋找下一處閱讀內容…', open: '接著讀',
    configure: '請在模型設定的「System One 判定模型」中選擇支援 System One 的模型。',
    connection: '請確認決策服務或房間提供方已啟動且可連線。',
    model: '決策路由或所選模型可能無法使用。請檢查模型設定中的「System One 判定模型」。透過 HTTP 連線時，請使用以 /v1 結尾的 OpenAI 相容基礎 URL，並確認決策路由已啟用。透過房間連線時，請確認提供方已分享所選的 System One 模型。',
    access: '請檢查決策服務的憑證或房間權限。',
    invalid: '服務未回傳大綱中的任何章節。請重試，或從大綱中選擇章節。',
    unavailable: '決策服務暫時無法提供建議，請重試。',
    timeout: '請求逾時或中斷。請確認服務或房間提供方可連線，然後重試。',
    nextInOutline: '開啟大綱中的下一節',
    settings: '開啟 AI 設定', guide: '閱讀建議指南', guidePath: 'reading-suggestions.zh.md',
  },
} satisfies Record<ReturnType<typeof settingsLocale>, Record<SuggestionError | 'ask' | 'loading' | 'open' | 'nextInOutline' | 'settings' | 'guide' | 'guidePath', string>>

const SETTINGS_ERRORS = new Set<SuggestionError>(['configure', 'access', 'model'])

export function ReadingSuggestion({ study, focus, locale, onSelect, onSettings }: {
  study: Study; focus: StoryNode; locale: Locale; onSelect: (id: string) => void; onSettings?: () => void
}) {
  const lang = locale === 'zh' ? settingsLocale(locale) : locale
  const t = READING_SUGGESTION_COPY[lang]
  const [loading, setLoading] = useState(false)
  const [result, setResult] = useState<Awaited<ReturnType<typeof suggestReading>> | null>(null)
  const suggested = result && 'node' in result ? study.nodes.find(node => node.id === result.node.id) : undefined
  const focusIndex = study.nodes.findIndex(node => node.id === focus.id)
  const nextInOutline = focusIndex >= 0 ? study.nodes[focusIndex + 1] : undefined

  async function ask() {
    setLoading(true)
    setResult(null)
    try { setResult(await suggestReading(study, focus)) }
    catch { setResult({ error: 'unavailable' }) }
    finally { setLoading(false) }
  }

  return <div class="reading-suggestion" lang={lang}>
    <button type="button" class="ghost" disabled={loading} onClick={() => void ask()}>{t.ask}</button>
    <div role="status" class="muted small">
      {loading && t.loading}
      {result && 'error' in result && <>
        {t[result.error]}{' '}
        <a href={`https://github.com/tik-choco/tc-papers/blob/main/docs/${t.guidePath}`}
          target="_blank" rel="noopener noreferrer">{t.guide}</a>
        {onSettings && SETTINGS_ERRORS.has(result.error) && <>
          {' '}<button type="button" class="ghost" onClick={onSettings}>{t.settings}</button>
        </>}
        {nextInOutline && <>
          {' '}<button type="button" class="ghost" onClick={() => onSelect(nextInOutline.id)}>{t.nextInOutline}</button>
        </>}
      </>}
      {suggested && <button type="button" class="ghost" onClick={() => onSelect(suggested.id)}>
        {t.open} · <MathText text={suggested.label} />
      </button>}
    </div>
  </div>
}
