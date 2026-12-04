import { test, expect } from '@playwright/test'
import { fileURLToPath } from 'node:url'
import { pdfFixture } from './pdf-fixture'

test.describe('localized import errors', () => {
  test.use({ locale: 'zh-CN' })

  test('dropping a non-PDF shows a recovery action on the drop screen', async ({ page }) => {
    await page.goto('/')
    const transfer = await page.evaluateHandle(() => {
      const data = new DataTransfer()
      data.items.add(new File(['hello'], 'notes.txt', { type: 'text/plain' }))
      return data
    })
    await page.locator('.shell').dispatchEvent('drop', { dataTransfer: transfer })
    await expect(page.getByRole('alert')).toContainText('这不是有效的 PDF 文件。')
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByRole('button', { name: '选择其他文件' }).click(),
    ])
    expect(chooser.isMultiple()).toBe(true)
    await expect(page.locator('.dropzone')).toBeVisible()
    await expect(page.locator('.papers li')).toHaveCount(0)
  })
})

test('a password-protected PDF stays out of the library', async ({ page }) => {
  await page.goto('/')
  await page.locator('input[type=file]').setInputFiles(fileURLToPath(new URL('./fixtures/password.pdf', import.meta.url)))
  await expect(page.getByRole('alert')).toContainText('This PDF is password-protected.')
  await expect(page.getByRole('button', { name: 'Remove the password and try again' })).toBeVisible()
  await expect(page.locator('.dropzone')).toBeVisible()
  await page.reload()
  await expect(page.locator('.papers li')).toHaveCount(0)
})

test('a PDF without a text layer offers settings and a sample', async ({ page }) => {
  await page.goto('/')
  await page.locator('input[type=file]').setInputFiles({
    name: 'scan.pdf', mimeType: 'application/pdf', buffer: pdfFixture('Scanned', [[]]),
  })
  await page.getByRole('dialog', { name: 'First-time setup' }).getByRole('button', { name: 'Close', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('This PDF has no selectable text.')
  await expect(page.getByRole('button', { name: 'Try a sample paper' })).toBeVisible()
  await page.getByRole('button', { name: 'Open AI settings' }).click()
  await expect(page.getByRole('tab', { name: 'Tasks', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('.papers li')).toHaveCount(0)
})

test('a scan with no readable OCR output opens the OCR task settings', async ({ page }) => {
  const api = 'http://127.0.0.1:12345/v1'
  await page.addInitScript(baseUrl => {
    localStorage.setItem('tc-papers:onboarding-done', '1')
    localStorage.setItem('tc-shared-llm-config-v1', JSON.stringify({
      v: 1, providers: [{ id: 'test', label: 'Test', baseUrl, apiKey: 'test' }],
      presets: [{ id: 'model', label: 'Test model', providerId: 'test', model: 'fixture' }], defaultPresetId: 'model',
      network: { roomId: '' }, updatedAt: new Date().toISOString(),
    }))
  }, api)
  page.once('dialog', dialog => void dialog.accept())
  await page.route(api + '/chat/completions', route =>
    route.fulfill({ json: { choices: [{ message: { content: '[Page 1]' } }] } }),
  )
  await page.goto('/')
  await page.locator('input[type=file]').setInputFiles({
    name: 'scan.pdf', mimeType: 'application/pdf', buffer: pdfFixture('Scanned', [[]]),
  })
  await expect(page.getByRole('alert')).toContainText('No readable text was found.')
  const settings = page.getByRole('button', { name: 'Open AI settings' })
  await expect(settings).toBeVisible()
  await settings.click()
  await expect(page.getByRole('tab', { name: 'Tasks', exact: true })).toHaveAttribute('aria-selected', 'true')
})
