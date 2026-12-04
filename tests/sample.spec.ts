import { expect, test } from '@playwright/test'
import { COPY, type Locale } from '../src/copy'
import { pdfFixture } from './pdf-fixture'

test.use({ locale: 'en-US', serviceWorkers: 'block' })

test('a fresh visitor can open and remove the scored sample using only static assets', async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin
  const unexpected: string[] = []
  await page.route('**/*', route => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin === origin && request.method() === 'GET' && !/\/(models|completions|responses)\/?$/.test(url.pathname)) {
      return route.continue()
    }
    unexpected.push(request.url())
    return route.abort()
  })
  await page.routeWebSocket('**/*', ws => {
    // Vite's development-only hot reload uses the local server.
    if (new URL(ws.url()).host === new URL(origin).host) ws.connectToServer()
    else {
      unexpected.push(ws.url())
      void ws.close()
    }
  })

  await page.goto(baseURL!)
  const sample = page.getByRole('button', { name: 'Try a sample paper' })
  const guide = page.getByRole('dialog', { name: 'First-time setup' })
  await guide.getByRole('button', { name: 'Try a sample paper first' }).click()
  await expect(page.getByRole('dialog')).toBeHidden()
  await expect(page.getByRole('heading', { name: /^Sample · Reducing Repeat Shelf Searches/ })).toBeVisible()
  await expect(page.locator('.verdict .score-badge')).toHaveText('57')
  const criteria = page.locator('.criteria .c-name')
  await expect(criteria).toHaveCount(6)
  for (const name of ['Soundness', 'Evidence', 'Novelty', 'Significance', 'Clarity', 'Reproducibility']) {
    await expect(criteria.filter({ hasText: name })).toBeVisible()
  }

  await expect(page.locator('.criteria .evidence .ok')).toHaveCount(6)
  await page.getByRole('tab', { name: 'Understand' }).click()
  await expect(page.locator('.story-node').filter({ hasText: 'Recovering from a wrong turn' })).toBeVisible()
  await expect(page.getByText('Each scenario starts after the first incorrect shelf choice.')).toBeVisible()
  await page.evaluate(() => history.replaceState(null, '', location.pathname + location.search))
  await page.reload()
  const continueReading = page.getByRole('button', { name: /^Continue reading Reducing Repeat Shelf Searches/ })
  await expect(continueReading).toBeVisible()
  await continueReading.click()
  await expect(page.locator('.story-node').filter({ hasText: 'Recovering from a wrong turn' })).toBeVisible()
  await page.getByRole('tab', { name: 'Review', exact: true }).click()

  await page.reload()
  await expect(page.locator('.verdict .score-badge')).toHaveText('57')
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await page.getByRole('button', { name: 'Click again to delete' }).click()
  await expect(sample).toBeVisible()
  await expect(continueReading).toHaveCount(0)
  await sample.click()
  await expect(page.locator('.verdict .score-badge')).toHaveText('57')
  const dataTransfer = await page.evaluateHandle(bytes => {
    const data = new DataTransfer()
    data.items.add(new File([new Uint8Array(bytes)], 'visitor-paper.pdf', { type: 'application/pdf' }))
    return data
  }, [...pdfFixture()])
  await page.locator('.shell').dispatchEvent('drop', { dataTransfer })
  await expect(guide).toBeVisible()
  await guide.getByRole('button', { name: 'Get started' }).click()
  await expect(guide.getByRole('tab', { name: 'Connections', exact: true })).toBeVisible()
  expect(unexpected).toEqual([])
})

test.describe('sample on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('Review and Understanding fit the viewport', async ({ page }) => {
    const expectNoHorizontalOverflow = async (view: string) => {
      const { scrollWidth, clientWidth } = await page.evaluate(() => {
        const root = document.scrollingElement!
        return { scrollWidth: root.scrollWidth, clientWidth: root.clientWidth }
      })
      expect.soft(scrollWidth, view).toBeLessThanOrEqual(clientWidth)
    }

    await page.goto('/')
    await page.getByRole('dialog', { name: 'First-time setup' })
      .getByRole('button', { name: 'Try a sample paper first' }).click()
    await page.getByRole('tab', { name: 'Review', exact: true }).click()
    await expect(page.locator('.criteria .evidence .ok')).toHaveCount(6)
    await expectNoHorizontalOverflow('Review')

    await page.getByRole('tab', { name: 'Understand' }).click()
    await expect(page.locator('.story-node').filter({ hasText: 'Recovering from a wrong turn' })).toBeVisible()
    await expect(page.locator('.tree')).toContainText('Each scenario starts after the first incorrect shelf choice.')
    await page.locator('.pdf-page').first().scrollIntoViewIfNeeded()
    await expect(page.locator('.pdf-page .textLayer span').first()).toBeAttached()
    await expectNoHorizontalOverflow('Understanding')
  })
})

for (const { width, locale, sample, understand, action } of [
  { width: 1440, locale: 'en-US', sample: 'Try a sample paper first', understand: 'Understand', action: 'Open your own PDF' },
  { width: 390, locale: 'en-US', sample: 'Try a sample paper first', understand: 'Understand', action: 'Open your own PDF' },
  { width: 390, locale: 'ja-JP', sample: '先にサンプル論文を試す', understand: '理解モード', action: '自分の PDF を開く' },
  { width: 390, locale: 'zh-CN', sample: '先试读示例论文', understand: '理解模式', action: '打开自己的 PDF' },
]) {
  test.describe(`sample import at ${width}px in ${locale}`, () => {
    test.use({ locale, viewport: { width, height: 844 } })

    test('the picker keeps the sample on cancel and opens a selected PDF in Understanding', async ({ page, baseURL }) => {
      const origin = new URL(baseURL!).origin
      const unexpected: string[] = []
      await page.route('**/*', route => {
        const request = route.request()
        const url = new URL(request.url())
        if (url.origin === origin && request.method() === 'GET' && !/\/(models|completions|responses)\/?$/.test(url.pathname)) return route.continue()
        unexpected.push(request.url())
        return route.abort()
      })
      await page.routeWebSocket('**/*', ws => {
        if (new URL(ws.url()).host === new URL(origin).host) ws.connectToServer()
        else {
          unexpected.push(ws.url())
          void ws.close()
        }
      })
      await page.goto('/')
      const dialog = page.getByRole('dialog')
      await dialog.getByRole('button', { name: sample, exact: true }).click()
      await expect(dialog).toBeHidden()

      const t = COPY[locale.slice(0, 2) as Locale]
      const reviewPrompt = page.locator('.criteria').getByText(t.sample.reviewPrompt, { exact: true })
      const studyPrompt = page.locator('.graph-panel').getByText(t.sample.studyPrompt, { exact: true })
      const criterion = page.locator('.criteria details').filter({ hasText: t.criteria.soundness })
      const quote = criterion.locator('.evidence .ok q')
      await expect(reviewPrompt).toBeVisible()
      await expect(quote).toBeHidden()
      await criterion.locator('summary').press('Enter')
      await expect(quote).toHaveText('Both label designs were evaluated on the same twelve lookup scenarios.')
      await expect(quote).toBeVisible()

      const openPdf = page.getByRole('button', { name: action, exact: true })
      const enterPicker = async () => {
        await expect(openPdf).toBeVisible()
        await page.getByRole('link', { name: 'TC Papers' }).focus()
        for (let tab = 0; tab < 20; tab++) {
          await page.keyboard.press('Tab')
          if (await openPdf.evaluate(button => button === document.activeElement)) break
        }
        await expect(openPdf).toBeFocused()
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
        const chooser = page.waitForEvent('filechooser')
        await page.keyboard.press('Enter')
        return chooser
      }

      for (const mode of ['review', 'study']) {
        if (mode === 'study') {
          await page.getByRole('tab', { name: understand, exact: true }).click()
          await expect(studyPrompt).toBeVisible()
          const method = page.locator('.story-node.k-method')
          await expect(method).toHaveAttribute('aria-pressed', 'false')
          await method.press('Enter')
          await expect(method).toHaveAttribute('aria-pressed', 'true')
          await expect(page.locator('.focus')).toContainText('Two search rules are evaluated on the same twelve scenarios.')
        }
        const sampleUrl = page.url()
        const sampleTitle = await page.getByRole('heading', { level: 1 }).innerText()
        const chooser = await enterPicker()
        // An empty selection simulates dismissing the native picker in headless Chromium.
        await chooser.setFiles([])
        await expect(page).toHaveURL(sampleUrl)
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(sampleTitle)
      }

      const chooser = await enterPicker()
      await chooser.setFiles({ name: 'visitor-paper.pdf', mimeType: 'application/pdf', buffer: pdfFixture() })
      await expect(page.getByRole('heading', { name: 'Evidence in practice', exact: true })).toBeVisible()
      await expect(page.getByRole('tab', { name: understand, exact: true })).toHaveAttribute('aria-selected', 'true')
      await expect(page.locator('.pdf-page .textLayer span').first()).toBeAttached()
      await expect(dialog).toBeHidden()
      await expect(openPdf).toHaveCount(0)
      await expect(studyPrompt).toHaveCount(0)
      await page.getByRole('tab', { name: t.study.reviewTab, exact: true }).click()
      await expect(reviewPrompt).toHaveCount(0)
      expect(unexpected).toEqual([])
    })
  })
}
