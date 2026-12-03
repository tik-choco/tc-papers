import { useState } from 'preact/hooks'
import { settingsLocale } from '../aiCopy'
import type { Locale } from '../copy'
import { suggestReading, type SuggestionError } from '../lib/readingSuggestion'
import type { StoryNode, Study } from '../types'
import { MathText } from './MathText'

export const READING_SUGGESTION_COPY = {
  en: {
    ask: 'Suggest what to read next', loading: 'Finding the next section…', open: 'Read next',
    configure: 'Choose a System One model in settings.',
    connection: 'Check that the decision service or room provider is running and reachable.',
    model: 'Check that the decision endpoint is enabled and the selected System One model is available.',
    access: 'Check the decision service credentials or room permissions.',
    invalid: 'The service did not return a section from this outline.',
    unavailable: 'The decision service could not provide a suggestion. Try again.',
  },
  ja: {
    ask: '次に読む箇所を提案', loading: '次に読む箇所を探しています…', open: '次に読む',
    configure: '設定で System One 対応モデルを選んでください。',
    connection: '判定サービスやルームの提供元が起動していて、接続できるか確認してください。',
    model: '判定用エンドポイントが有効で、選んだ System One モデルが利用できるか確認してください。',
    access: '判定サービスの認証情報やルームのアクセス権を確認してください。',
    invalid: '論文の構成に含まれる箇所を取得できませんでした。',
    unavailable: '提案を取得できませんでした。もう一度お試しください。',
  },
  'zh-CN': {
    ask: '推荐下一处阅读内容', loading: '正在查找下一处阅读内容…', open: '接着读',
    configure: '请在设置中选择支持 System One 的模型。',
    connection: '请确认决策服务或房间提供方已启动且可连接。',
    model: '请确认决策端点已启用，且所选的 System One 模型可用。',
    access: '请检查决策服务的凭据或房间权限。',
    invalid: '服务未返回提纲中的任何章节。',
    unavailable: '决策服务暂时无法提供建议，请重试。',
  },
  'zh-TW': {
    ask: '推薦下一處閱讀內容', loading: '正在尋找下一處閱讀內容…', open: '接著讀',
    configure: '請在設定中選擇支援 System One 的模型。',
    connection: '請確認決策服務或房間提供方已啟動且可連線。',
    model: '請確認決策端點已啟用，且所選的 System One 模型可用。',
    access: '請檢查決策服務的憑證或房間權限。',
    invalid: '服務未回傳大綱中的任何章節。',
    unavailable: '決策服務暫時無法提供建議，請重試。',
  },
} satisfies Record<ReturnType<typeof settingsLocale>, Record<SuggestionError | 'ask' | 'loading' | 'open', string>>

export function ReadingSuggestion({ study, focus, locale, onSelect }: {
  study: Study; focus: StoryNode; locale: Locale; onSelect: (id: string) => void
}) {
  const lang = settingsLocale(locale)
  const t = READING_SUGGESTION_COPY[lang]
  const [loading, setLoading] = useState(false)
  const [result, setResult] = useState<Awaited<ReturnType<typeof suggestReading>> | null>(null)
  const suggested = result && 'node' in result ? study.nodes.find(node => node.id === result.node.id) : undefined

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
      {loading ? t.loading : result && 'error' in result ? t[result.error] : null}
      {suggested && <button type="button" class="ghost" onClick={() => onSelect(suggested.id)}>
        {t.open} · <MathText text={suggested.label} />
      </button>}
    </div>
  </div>
}
