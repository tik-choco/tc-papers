import type { LlmSettingsLocale } from '@tik-choco/mistai/preact'
import type { Locale } from './copy'

export const AI_COPY = {
  en: {
    title: 'AI settings', note: 'Choose models for Review, Understanding and OCR. OCR needs an image-capable model. PDF text is sent to the selected AI. Reading suggestions need a System One model and send the outline to the selected service.',
    decision: 'System One decision model', review: 'Review', study: 'Understanding mode', ocr: 'OCR (image-only pages)', storageError: 'Could not save settings in this browser.', continue: 'Continue', reopen: 'Show the setup guide',
    decisionTip: 'Optional. Suggests the next section to read. Once you pick a model here, it also rates each review criterion, which makes scores steadier; the beginning of the PDF text and the review summary are sent to it. Models shared in a room work too. Without one, scores come from the review model.',
    decisionTest: 'Test the decision model', decisionTesting: 'Testing…', decisionOk: 'The decision model answered: {model}',
    decisionConfigure: 'No decision model is picked. Choose one under “System One decision model” first. Until then, scores come from the review model.',
    decisionConnection: 'Could not reach the decision model. Check that the service or room provider is running.',
    decisionTimeout: 'The decision model did not answer in time.',
    decisionModel: 'The decision route or model is unavailable. For HTTP, use the OpenAI-compatible base URL ending in /v1 with the decision route enabled. For rooms, check that the provider shares this System One model.',
    decisionAccess: 'Access was refused. Check the API key or room permissions.',
    decisionUnavailable: 'The decision model could not answer. Try again.',
  },
  ja: {
    title: 'AI 設定', note: 'レビュー・理解モード・OCR に使うモデルを選べます。OCR には画像入力に対応したモデルが必要です。PDF 本文は選択した AI に送信されます。提案には System One 対応モデルが必要です。論文の構成を選択したサービスに送信します。',
    decision: 'System One 判定モデル', review: 'レビュー', study: '理解モード', ocr: 'OCR（画像のみのページ）', storageError: 'ブラウザーに設定を保存できませんでした。', continue: '次へ', reopen: 'セットアップガイドを表示',
    decisionTip: '任意です。次に読む箇所を提案します。ここでモデルを選ぶと、レビューの各観点もこのモデルが採点し、スコアが安定します。PDF 本文の先頭部分とレビューの要約を送信します。ルームで共有されたモデルも使えます。選ばない場合はレビューモデルの評価から採点します。',
    decisionTest: '判定モデルをテスト', decisionTesting: 'テスト中…', decisionOk: '判定モデルが応答しました: {model}',
    decisionConfigure: '判定モデルが選ばれていません。先に「System One 判定モデル」でモデルを選んでください。選ぶまではレビューモデルの評価から採点します。',
    decisionConnection: '判定モデルに接続できませんでした。サービスまたはルームの提供者が動いているか確認してください。',
    decisionTimeout: '判定モデルが時間内に応答しませんでした。',
    decisionModel: '判定ルートまたはモデルが使えません。HTTP の場合は /v1 で終わる OpenAI 互換のベース URL を使い、判定ルートが有効か確認してください。ルームの場合は、提供者がこの System One モデルを共有しているか確認してください。',
    decisionAccess: 'アクセスが拒否されました。API キーまたはルームの権限を確認してください。',
    decisionUnavailable: '判定モデルが応答できませんでした。もう一度お試しください。',
  },
  'zh-CN': {
    title: 'AI 设置', note: '选择用于评审、理解模式和 OCR 的模型。OCR 需要支持图像输入的模型。PDF 正文将发送给所选 AI。阅读建议需要支持 System One 的模型，并会将论文提纲发送至所选服务。',
    decision: 'System One 判定模型', review: '评审', study: '理解模式', ocr: 'OCR（仅含图像的页面）', storageError: '无法在此浏览器中保存设置。', continue: '继续', reopen: '显示设置指南',
    decisionTip: '可选。用于建议下一处阅读位置。在此选择模型后，它还会为评审的各项打分，使得分更稳定；PDF 正文的开头部分和评审摘要会发送给该模型。也可以使用房间中共享的模型。未选择时，得分来自评审模型的评分。',
    decisionTest: '测试判定模型', decisionTesting: '正在测试…', decisionOk: '判定模型已响应：{model}',
    decisionConfigure: '尚未选择判定模型。请先在“System One 判定模型”中选择模型。在此之前，得分来自评审模型的评分。',
    decisionConnection: '无法连接到判定模型。请检查服务或房间提供者是否正在运行。',
    decisionTimeout: '判定模型未能及时响应。',
    decisionModel: '判定路由或模型不可用。使用 HTTP 时，请使用以 /v1 结尾的 OpenAI 兼容基础 URL，并确认已启用判定路由。使用房间时，请确认提供者共享了此 System One 模型。',
    decisionAccess: '访问被拒绝。请检查 API 密钥或房间权限。',
    decisionUnavailable: '判定模型未能响应。请重试。',
  },
  'zh-TW': {
    title: 'AI 設定', note: '選擇用於審閱、理解模式和 OCR 的模型。OCR 需要支援圖像輸入的模型。PDF 內文將傳送給所選 AI。閱讀建議需要支援 System One 的模型，並會將論文大綱傳送至所選服務。',
    decision: 'System One 判定模型', review: '審閱', study: '理解模式', ocr: 'OCR（僅含圖像的頁面）', storageError: '無法在此瀏覽器中儲存設定。', continue: '繼續', reopen: '顯示設定指南',
    decisionTip: '可選。用於建議下一處閱讀位置。在此選擇模型後，它也會為審閱的各項評分，使分數更穩定；PDF 內文的開頭部分和審閱摘要會傳送給該模型。也可以使用房間中共享的模型。未選擇時，分數來自審閱模型的評分。',
    decisionTest: '測試判定模型', decisionTesting: '正在測試…', decisionOk: '判定模型已回應：{model}',
    decisionConfigure: '尚未選擇判定模型。請先在「System One 判定模型」中選擇模型。在此之前，分數來自審閱模型的評分。',
    decisionConnection: '無法連線到判定模型。請檢查服務或房間提供者是否正在執行。',
    decisionTimeout: '判定模型未能及時回應。',
    decisionModel: '判定路由或模型無法使用。使用 HTTP 時，請使用以 /v1 結尾的 OpenAI 相容基礎 URL，並確認已啟用判定路由。使用房間時，請確認提供者共享了此 System One 模型。',
    decisionAccess: '存取遭拒。請檢查 API 金鑰或房間權限。',
    decisionUnavailable: '判定模型未能回應。請再試一次。',
  },
} satisfies Record<LlmSettingsLocale, Record<string, string>>

export function settingsLocale(locale: Locale): LlmSettingsLocale {
  const lang = navigator.language.toLowerCase()
  return lang.startsWith('zh') ? /tw|hk|hant/.test(lang) ? 'zh-TW' : 'zh-CN' : locale === 'zh' ? 'zh-CN' : locale
}
