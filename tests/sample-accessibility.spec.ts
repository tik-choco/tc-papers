import { expect, test, type Page } from '@playwright/test'
import axe from 'axe-core'

test.use({ locale: 'en-US', serviceWorkers: 'block' })

async function expectAccessible(page: Page, view: string, selector?: string) {
  const violations = await page.evaluate(async selector => {
    const { axe } = window as Window & { axe?: typeof import('axe-core') }
    if (!axe) throw new Error('axe did not load')
    const { violations } = await axe.run(selector ?? document)
    return violations
      .filter(({ impact }) => impact === 'serious' || impact === 'critical')
      .map(({ id, nodes }) => ({
        id,
        nodes: nodes.map(({ target, failureSummary }) => ({ target, failureSummary })),
      }))
  }, selector)
  expect.soft(violations, view).toEqual([])
}

for (const theme of ['light', 'dark']) {
  test(`sample Review, Understanding and library accessibility in ${theme}`, async ({ page }) => {
    await page.addInitScript(theme => localStorage.setItem('tc-papers:theme', theme), theme)
    await page.route('**/*', route => {
      const url = new URL(route.request().url())
      return url.origin === 'http://127.0.0.1:5126' ? route.continue() : route.abort()
    })
    await page.goto('/')
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)

    const guide = page.getByRole('dialog', { name: 'First-time setup' })
    await guide.getByRole('button', { name: 'Try a sample paper first' }).click()
    await expect(guide).toBeHidden()
    await expect(page.locator('.verdict .score-badge')).toHaveText('57')
    await expect(page.locator('.criteria .evidence .ok')).toHaveCount(6)
    await expect(page.getByRole('link', { name: 'Open PDF' })).toBeVisible()
    await page.evaluate(axe.source)
    await expectAccessible(page, 'Review')

    await page.getByRole('tab', { name: 'Understand' }).click()
    await expect(page).toHaveURL(/[#&]mode=study(?:&|$)/)
    await expect(page.locator('.story-node').filter({ hasText: 'Recovering from a wrong turn' })).toBeVisible()
    await expect(page.locator('.tree')).toContainText('Each scenario starts after the first incorrect shelf choice.')
    await expect(page.locator('.pdf-page .textLayer span').first()).toBeAttached()
    await expectAccessible(page, 'Understanding')

    await page.getByRole('link', { name: 'TC Papers' }).click()
    await page.setViewportSize({ width: 390, height: 844 })
    const library = page.locator('.paper-list')
    await expect(library.getByRole('button', { name: /Score 57 out of 100.*Reviewed.*Last opened/ })).toBeVisible()
    await expectAccessible(page, 'Library', '.paper-list')
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    expect(await library.evaluate(list => list.scrollWidth)).toBeLessThanOrEqual(await library.evaluate(list => list.clientWidth))
  })
}
