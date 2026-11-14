import { test, expect } from '@playwright/test'

test.use({ locale: 'en-US' })

const code = 'tcv1-aaaaaaaaaaaaaaaaaaaaaaaaaa'

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('tc-papers:onboarding-done', '1'))
})

test('a device link preserves the paper route and imports only after confirmation', async ({ page }) => {
  await page.goto('/#paper=example&mode=study&tc-vault=' + code)
  const confirmation = page.getByRole('group', { name: 'Confirm import' })
  await expect(confirmation).toBeVisible()
  await expect.poll(() => new URL(page.url()).hash).toBe('#paper=example&mode=study')
  expect(await page.evaluate(() => localStorage.getItem('tc-vault:settings-v1'))).toBeNull()
  expect(await page.locator('body').textContent()).not.toContain(code)

  await confirmation.getByRole('button', { name: 'Confirm import' }).click()
  await expect(confirmation).toBeHidden()
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('tc-vault:settings-v1') || 'null')?.code)).toBe(code)
  expect(new URL(page.url()).hash).toBe('#paper=example&mode=study')
})

test('a device link received while settings are open can be canceled', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await expect(page.getByRole('tab', { name: 'Connections' })).toHaveAttribute('aria-selected', 'true')
  await page.evaluate(value => { location.hash = 'paper=example&mode=study&tc-vault=' + value }, code)
  const confirmation = page.getByRole('group', { name: 'Confirm import' })
  await expect(confirmation).toBeVisible()
  await expect.poll(() => new URL(page.url()).hash).toBe('#paper=example&mode=study')
  await confirmation.getByRole('button', { name: 'Cancel' }).click()
  await expect(confirmation).toBeHidden()
  expect(await page.evaluate(() => localStorage.getItem('tc-vault:settings-v1'))).toBeNull()
})

test('enabling the vault creates the shared code and room', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('tab', { name: 'Sharing' }).click()
  const enable = page.getByRole('button', { name: 'Turn on the distributed vault' })
  await expect(enable).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('tc-vault:settings-v1'))).toBeNull()
  await expect(page.getByRole('button', { name: 'Save now' })).toHaveCount(0)
  await enable.click()
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('tc-vault:settings-v1') || 'null')?.code)).toMatch(/^tcv1-[a-z2-7]{26}$/)
  await expect(page.getByLabel('mistl room')).toHaveValue(/^tce-[a-f0-9]{24}$/)
  await expect(page.getByRole('button', { name: 'Save now' })).toBeEnabled()
  await page.getByText('Advanced', { exact: true }).click()
  await page.getByRole('combobox', { name: /^Mode/ }).selectOption('off')
  await page.getByRole('button', { name: 'Apply', exact: true }).click()
  await expect(enable).toBeVisible()
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('tc-vault:settings-v1')!).mode)).toBe('off')
})

for (const [locale, title] of [
  ['en-US', 'Distributed vault'],
  ['ja-JP', '\u5206\u6563\u4fdd\u7ba1\u5eab'],
  ['zh-CN', '\u5206\u5e03\u5f0f\u4fdd\u7ba1\u5e93'],
  ['zh-TW', '\u5206\u6563\u5f0f\u4fdd\u7ba1\u5eab'],
]) {
  test(`shows the vault in ${locale}`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ locale, viewport: { width: 360, height: 780 } })
    try {
      await context.addInitScript(() => localStorage.setItem('tc-papers:onboarding-done', '1'))
      const page = await context.newPage()
      await page.goto(baseURL!)
      await page.locator('.top-actions button').last().click()
      await page.getByRole('tab').nth(2).click()
      const panel = page.locator('.vault-section .mv-panel')
      await expect(panel.getByRole('heading', { name: title, exact: true })).toBeVisible()
      expect(await panel.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
    } finally { await context.close() }
  })
}
