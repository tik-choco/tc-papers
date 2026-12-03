import { expect, test } from '@playwright/test'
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
