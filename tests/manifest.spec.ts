import { expect, test } from '@playwright/test'

test('the home screen manifest launches the library at the app base', async ({ request, baseURL }) => {
  const basePath = process.env.VITE_BASE_PATH || '/'
  const appUrl = new URL(basePath, baseURL)
  const page = await request.get(appUrl.href)
  expect(page.status()).toBe(200)

  const href = (await page.text()).match(/<link rel="manifest" href="([^"]+)"/)?.[1]
  expect(href).toBeTruthy()
  const manifestUrl = new URL(href!, appUrl)
  const response = await request.get(manifestUrl.href)
  expect(response.status()).toBe(200)

  const manifest = await response.json()
  expect(manifest.start_url).toBe('./')
  expect(new URL(manifest.start_url, manifestUrl).href).toBe(appUrl.href)
})
