import type { Plugin } from 'vite'
import { defineConfig } from 'vitest/config'
import preact from '@preact/preset-vite'

const base = process.env.VITE_BASE_PATH || '/'
// Link-preview scrapers need absolute URLs, so the share tags in index.html use
// __SITE_URL__, which becomes the site origin followed by the base path.
const siteOrigin = (process.env.VITE_SITE_ORIGIN || 'https://tik-choco.github.io').replace(/\/+$/, '')

function siteUrlPlugin(): Plugin {
  let siteUrl = `${siteOrigin}/`
  return {
    name: 'tc-papers-site-url',
    configResolved(config) {
      const path = config.base.startsWith('/') ? config.base : `/${config.base}`
      siteUrl = siteOrigin + (path.endsWith('/') ? path : `${path}/`)
    },
    transformIndexHtml(html) {
      return html.replaceAll('__SITE_URL__', siteUrl)
    },
  }
}

export default defineConfig({
  base,
  plugins: [preact(), siteUrlPlugin()],
  resolve: { dedupe: ['preact'] },
  optimizeDeps: { exclude: ['@tik-choco/mistlib', '@tik-choco/mistlib-web'] },
  test: {
    include: ['src/**/*.test.{ts,tsx}', 'tests/**/*.test.{ts,tsx}'],
    environment: 'happy-dom',
    execArgv: ['--no-experimental-webstorage'],
    exclude: ['**/node_modules/**', '**/dist/**', '**/.claude/**', '**/.git/**'],
  },
})
