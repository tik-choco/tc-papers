import { test, expect, type Page } from '@playwright/test'
import axe from 'axe-core'
import { COPY } from '../src/copy'
import { pdfFixture } from './pdf-fixture'

async function expectReadableContrast(page: Page, state: string) {
  const violations = await page.evaluate(async () => {
    const { axe } = window as Window & { axe?: typeof import('axe-core') }
    if (!axe) throw new Error('axe did not load')
    const { violations } = await axe.run({ runOnly: ['color-contrast'] })
    return violations.flatMap(({ nodes }) =>
      nodes.map(({ target, failureSummary }) => ({ target, failureSummary })),
    )
  })
  expect.soft(violations, state).toEqual([])
}

for (const theme of ['light', 'dark']) {
  for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
    test(`welcome guide and empty library contrast in ${theme} at ${viewport.width}×${viewport.height}`, async ({ page }) => {
      await page.setViewportSize(viewport)
      await page.addInitScript(theme => localStorage.setItem('tc-papers:theme', theme), theme)
      await page.goto('/')
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
      const guide = page.getByRole('dialog', { name: /はじめてのセットアップ|First-time setup/ })
      await expect(guide).toBeVisible()
      await page.evaluate(axe.source)
      await guide.evaluate(async element => {
        await Promise.all(element.getAnimations().map(animation => animation.finished))
      })
      await expectReadableContrast(page, 'Welcome guide')
      await guide.getByRole('button', { name: /閉じる|Close/ }).click()
      await expect(guide).toBeHidden()
      await expect(page.locator('.dropzone.empty')).toBeVisible()
      await expectReadableContrast(page, 'Empty library')
    })
  }
}

test('the first-run guide keeps keyboard focus inside and remembers Escape dismissal', async ({ page }) => {
  await page.goto('/')
  const dialog = page.getByRole('dialog')
  const first = dialog.getByRole('button').first()
  const last = dialog.getByRole('button').last()
  await expect(dialog).toBeVisible()
  await expect(first).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(last).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(first).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await page.reload()
  await expect(page.getByRole('button', { name: /^(設定|Settings)$/ })).toBeVisible()
  await expect(dialog).toBeHidden()
})

test('the guide announces progress when moving to the next step', async ({ page }) => {
  await page.goto('/')
  const guide = page.getByRole('dialog')
  const heading = guide.getByRole('heading', { level: 2 }).first()
  await expect(heading).toHaveAccessibleDescription(/Step 1 of 3|ステップ 1 \/ 3/)
  await guide.getByRole('button', { name: /はじめる|Get started/ }).click()
  await expect(heading).toBeFocused()
  await expect(heading).toHaveAccessibleDescription(/Step 2 of 3|ステップ 2 \/ 3/)
})

test('Escape closes a settings popup and leaves the guide open', async ({ page }) => {
  await page.goto('/')
  const guide = page.getByRole('dialog', { name: /はじめてのセットアップ|First-time setup/ })
  await guide.getByRole('button', { name: /はじめる|Get started/ }).click()
  const addConnection = guide.locator('.connection-add-button')
  await addConnection.click()
  const popup = page.locator('.connection-popup')
  await expect(popup.locator('.connection-name')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(popup).toBeHidden()
  await expect(guide).toBeVisible()
  await expect(addConnection).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(guide).toBeHidden()
})

test('first launch shows the setup guide, saves the AI connection and does not come back', async ({ page }) => {
  await page.route('http://127.0.0.1:12345/v1/models', route => route.fulfill({ json: { data: [{ id: 'fixture' }] } }))
  await page.goto('/')
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: /はじめる|Get started/ }).click()
  await dialog.locator('.connection-add-button').click()
  const popup = page.locator('.connection-popup')
  await popup.getByRole('tab', { name: 'HTTP', exact: true }).click()
  await popup.locator('.connection-name').fill('Test endpoint')
  await popup.locator('input').nth(1).fill('http://127.0.0.1:12345/v1')
  await popup.locator('button[type=submit]').click()
  await dialog.getByRole('tab', { name: /^(タスク|Tasks)$/ }).click()
  await dialog.locator('.provider-task-row').first().locator('.model-picker-trigger').click()
  await page.locator('.model-picker-option').filter({ hasText: 'fixture' }).click()
  await dialog.getByRole('button', { name: /^(次へ|Continue)$/ }).click()
  await dialog.getByRole('button', { name: /完了|Done/ }).click()
  await expect(dialog).toBeHidden()

  const config = await page.evaluate(() => JSON.parse(localStorage.getItem('tc-shared-llm-config-v1') || 'null'))
  expect(config.defaultModel.model).toBe('fixture')
  expect(config.providers.find((p: { id: string }) => p.id === config.defaultModel.providerId).baseUrl).toBe('http://127.0.0.1:12345/v1')

  await page.reload()
  await expect(page.getByRole('dialog')).toBeHidden()
})

test('the setup guide can be skipped and reopened from settings', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('dialog').getByRole('button', { name: /閉じる|Close/ }).click()
  await expect(page.getByRole('dialog')).toBeHidden()
  await page.getByRole('button', { name: /^(設定|Settings)$/ }).click()
  await page.getByRole('button', { name: /セットアップガイドを表示|Show the setup guide/ }).click()
  await expect(page.getByRole('dialog', { name: /はじめてのセットアップ|First-time setup/ })).toBeVisible()
})

test('opens an imported PDF before asking for a review connection', async ({ page, context, baseURL }) => {
  const { origin, host } = new URL(baseURL!)
  await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
  await context.routeWebSocket('**/*', ws => {
    if (new URL(ws.url()).host === host) ws.connectToServer()
    else void ws.close()
  })
  await page.goto('/')
  const guide = page.getByRole('dialog', { name: 'First-time setup' })
  const closeSetup = guide.getByRole('button', { name: 'Close', exact: true })
  await closeSetup.click()
  await expect(page.getByText(COPY.en.pdfStorageHint, { exact: true })).toBeInViewport()
  const chooser = page.waitForEvent('filechooser')
  await page.locator('.dropzone.empty').click()
  await (await chooser).setFiles({
    name: 'sparse.pdf', mimeType: 'application/pdf', buffer: pdfFixture(),
  })
  const firstPage = page.locator('.pdf-page[data-page="1"] .textLayer span').first()
  await expect(firstPage).toBeVisible({ timeout: 20_000 })
  await expect(guide).toHaveCount(0)
  const paperUrl = page.url()
  await page.getByRole('button', { name: 'All papers' }).click()
  await expect(page.locator('.papers li')).toHaveCount(1)

  await page.reload()
  await expect(page.locator('.papers li')).toHaveCount(1)
  await page.locator('.papers li button').click()
  await page.getByRole('tab', { name: 'Understand' }).click()
  await expect(page).toHaveURL(paperUrl)
  await expect(firstPage).toBeVisible()
  await page.getByRole('tab', { name: 'Review' }).click()
  page.once('dialog', dialog => void dialog.accept())
  await page.getByRole('button', { name: 'Start review' }).click()
  await expect(guide).toBeVisible()
  await closeSetup.click()
  await expect(guide).toHaveCount(0)
  await expect(page.getByRole('alert')).toContainText('No AI connection')
  await page.getByRole('tab', { name: 'Understand' }).click()
  await expect(page).toHaveURL(paperUrl)
  await expect(firstPage).toBeVisible()
  await page.getByRole('button', { name: 'All papers' }).click()
  await expect(page.locator('.papers li')).toHaveCount(1)
})

for (const [locale, copy] of [
  ['en-US', COPY.en],
  ['ja-JP', COPY.ja],
  ['zh-CN', COPY.zh],
] as const) {
  for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
    test.describe(`welcome choices at ${viewport.width}×${viewport.height} in ${locale}`, () => {
      test.use({ locale, viewport, serviceWorkers: 'block' })

      test('puts both reading choices before setup and describes PDF import once', async ({ page, baseURL }) => {
        const origin = new URL(baseURL!).origin
        await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
        await page.routeWebSocket('**/*', ws => {
          if (new URL(ws.url()).host === new URL(origin).host) ws.connectToServer()
          else void ws.close()
        })
        await page.goto('/')
        const guide = page.getByRole('dialog')
        const sample = guide.getByRole('button', { name: copy.sample.first, exact: true })
        const openPdf = guide.getByRole('button', { name: copy.sample.openPdf, exact: true })
        const start = guide.getByRole('button', { name: copy.onboarding.start, exact: true })
        const hint = page.getByText(copy.pdfOpenHint, { exact: true })
        await expect(guide).toBeVisible()
        await guide.evaluate(async element => {
          await Promise.all(element.getAnimations().map(animation => animation.finished))
        })
        await expect(hint).toHaveCount(1)
        await expect(hint).toBeVisible()
        await expect(hint).toHaveAttribute('aria-hidden', 'true')
        await expect(openPdf).toHaveAccessibleDescription(copy.pdfOpenHint)
        await expect(sample).toHaveAccessibleDescription(copy.onboarding.samplePreview)

        let previousBottom = 0
        for (const control of [sample, openPdf, guide.getByText(copy.onboarding.intro), start]) {
          const box = (await control.boundingBox())!
          expect(box.x).toBeGreaterThanOrEqual(0)
          expect(box.y).toBeGreaterThanOrEqual(previousBottom)
          expect(box.x + box.width).toBeLessThanOrEqual(viewport.width)
          previousBottom = box.y + box.height
          expect(previousBottom).toBeLessThanOrEqual(viewport.height)
        }
        expect(await page.evaluate(() => document.scrollingElement!.scrollHeight <= innerHeight)).toBe(true)
        expect(await guide.locator('.ob-body').evaluate(element => element.scrollHeight <= element.clientHeight)).toBe(true)

        for (const button of [sample, openPdf, start]) {
          await page.keyboard.press('Tab')
          await expect(button).toBeFocused()
        }
        await page.keyboard.press('Shift+Tab')
        const chooser = page.waitForEvent('filechooser')
        await page.keyboard.press('Enter')
        await chooser
        await page.keyboard.press('Escape')
        await expect(guide).toBeHidden()
        await expect(hint).toBeVisible()
        await expect(page.getByText(copy.pdfStorageHint, { exact: true })).toBeInViewport()
        await expect(page.locator('.dropzone.empty')).toHaveAccessibleDescription(`${copy.pdfOpenHint} ${copy.pdfStorageHint}`)
      })
    })
  }
}

for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
  test.describe(`opening your own PDF from the welcome step at ${viewport.width}×${viewport.height}`, () => {
    test.use({ locale: 'en-US', viewport })

    test('opens a text PDF in Understand mode without an AI connection', async ({ page, context, baseURL }) => {
      const origin = new URL(baseURL!).origin
      await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
      await page.goto('/')
      const guide = page.getByRole('dialog', { name: 'First-time setup' })
      const chooser = page.waitForEvent('filechooser')
      await guide.getByRole('button', { name: 'Open your own PDF', exact: true }).click()
      await (await chooser).setFiles({ name: 'sparse.pdf', mimeType: 'application/pdf', buffer: pdfFixture() })
      await expect(guide).toHaveCount(0)
      await expect(page.locator('.pdf-page[data-page="1"] .textLayer span').first()).toBeVisible({ timeout: 20_000 })
      await expect(page.getByRole('tab', { name: 'Understand' })).toHaveAttribute('aria-selected', 'true')
    })

    test('canceling the file picker keeps the guide and its other paths usable', async ({ page }) => {
      await page.goto('/')
      const guide = page.getByRole('dialog', { name: 'First-time setup' })
      const chooser = page.waitForEvent('filechooser')
      await guide.getByRole('button', { name: 'Open your own PDF', exact: true }).click()
      await chooser // Leaving the picker without choosing a file is the same as canceling it.
      await expect(guide).toBeVisible()
      await expect(guide.getByRole('button', { name: 'Try a sample paper first', exact: true })).toBeEnabled()
      await guide.getByRole('button', { name: 'Get started', exact: true }).click()
      await expect(guide.locator('.connection-add-button')).toBeVisible()
      await guide.getByRole('button', { name: 'Close', exact: true }).click()
      await expect(guide).toHaveCount(0)
      await expect(page.locator('.dropzone.empty')).toBeVisible()
    })
  })
}
