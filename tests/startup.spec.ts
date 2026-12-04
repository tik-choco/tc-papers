import { expect, test } from '@playwright/test'

const startupCopy = [
  {
    locale: 'ja-JP',
    loading: 'ライブラリを読み込み中…',
    failed: 'ライブラリを読み込めませんでした。接続を確認してページを再読み込みしてください。',
    reload: 'ページを再読み込み',
  },
  {
    locale: 'zh-CN',
    loading: '正在加载论文库…',
    failed: '无法加载论文库。请检查网络连接并重新加载页面。',
    reload: '重新加载页面',
  },
  {
    locale: 'en-US',
    loading: 'Loading the library…',
    failed: 'The library could not load. Check your connection and reload the page.',
    reload: 'Reload page',
  },
]

for (const { locale, loading, failed, reload } of startupCopy) {
  test.describe(locale, () => {
    test.use({ locale })

    test('localizes startup while the library loads and after a bundle failure', async ({ page }) => {
      const bundle = Promise.withResolvers<void>()
      await page.route('**/src/main.tsx', async (route) => {
        await bundle.promise
        await route.abort()
      })

      const status = page.locator('#startup').getByRole('status')
      try {
        await page.goto(process.env.VITE_BASE_PATH || '/', { waitUntil: 'commit' })
        await expect(status).toHaveText(loading)
        await expect(page.locator('#startup-reload')).toBeHidden()
      } finally {
        bundle.resolve()
      }

      await expect(status).toHaveText(failed)
      await expect(page.locator('#startup').getByRole('button', { name: reload, exact: true })).toBeVisible()
    })
  })
}
