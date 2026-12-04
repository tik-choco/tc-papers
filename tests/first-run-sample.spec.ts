import { writeFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { LLM_CONFIG_KEY } from '@tik-choco/mistai/llm-config'
import { COPY } from '../src/copy'

declare global {
  interface Window {
    firstRunActions: { clicks: number; keyPresses: number }
  }
}

// The welcome sample opens Review directly, so closing the guide to use the
// library's sample button adds a click. The startup intro and welcome preview
// both mention that the sample needs no upload or setup, on successive screens.
// The startup error also repeats the Reload button's instruction on one screen.
for (const [locale, language] of [['en', 'en'], ['ja', 'ja'], ['zh-CN', 'zh']] as const) {
  test.describe(`first launch in ${locale}`, () => {
    test.use({ locale, storageState: { cookies: [], origins: [] }, serviceWorkers: 'block' })

    test('reaches the sample score with one Enter press and the Understanding graph by keyboard', async ({ page, context, baseURL }, testInfo) => {
      const { origin, host } = new URL(baseURL!)
      await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
      await context.routeWebSocket('**/*', ws => {
        if (new URL(ws.url()).host === host) ws.connectToServer() // Vite hot reload
        else void ws.close()
      })
      await page.addInitScript(() => {
        const actions = { clicks: 0, keyPresses: 0 }
        window.firstRunActions = actions
        window.addEventListener('click', event => {
          // Keyboard activation emits a click with detail 0. Count its key press only.
          if (event.isTrusted && event.detail > 0) actions.clicks++
        }, true)
        window.addEventListener('keydown', event => {
          if (event.isTrusted && !event.repeat) actions.keyPresses++
        }, true)
      })
      const measure = () => page.evaluate(() => {
        const { clicks, keyPresses } = window.firstRunActions
        // Browser elapsed time since the root navigation, observed at each milestone.
        return { clicks, keyPresses, actions: clicks + keyPresses, elapsedMs: Math.round(performance.now()) }
      })

      let openedFilePicker = false
      page.on('filechooser', () => { openedFilePicker = true })
      const copy = COPY[language]
      await page.goto('/', { waitUntil: 'commit' })
      expect(await page.evaluate(() => navigator.language)).toBe(locale)
      const guide = page.getByRole('dialog', { name: copy.onboarding.label, exact: true })
      await expect(guide.getByRole('button', { name: copy.sample.first, exact: true })).toBeFocused()
      await page.keyboard.press('Enter')

      const score = page.locator('.verdict .score-badge:visible')
      await expect(score).toHaveText('57')
      await expect(score).toBeInViewport()
      const review = await measure()
      await expect(guide).toBeHidden()
      await expect(page.getByRole('tab', { name: copy.study.reviewTab, exact: true, selected: true })).toBeVisible()

      const understandTab = page.getByRole('tab', { name: copy.study.tab, exact: true })
      for (let tabs = 0; tabs < 10 && !await understandTab.evaluate(tab => tab === document.activeElement); tabs++) {
        await page.keyboard.press('Tab')
      }
      await expect(understandTab).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(page.locator('.graph-panel .story-node.k-problem:visible')).toBeInViewport()
      const understanding = await measure()
      await expect(understandTab).toHaveAttribute('aria-selected', 'true')
      await expect(page.getByRole('dialog')).toHaveCount(0)
      expect(openedFilePicker).toBe(false)
      const providers = await page.evaluate(key => JSON.parse(localStorage.getItem(key) ?? '{}').providers ?? [], LLM_CONFIG_KEY)
      expect(providers).toEqual([])

      const screens = [copy.onboarding.welcome, copy.study.reviewTab, copy.study.tab]
      await writeFile(testInfo.outputPath('first-run-sample.json'), JSON.stringify({ locale, screens, review, understanding }, null, 2) + '\n')
      expect(review).toMatchObject({ clicks: 0, keyPresses: 1, actions: 1 })
    })
  })
}
