// Check the real site's SSR markup and CSS before browser styles are injected.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'

const root = resolve(import.meta.dirname, '..')
const origin = 'http://finance.test'
const vite = await createServer({ root, server: { middlewareMode: true, hmr: false }, appType: 'custom' })
let browser
try {
  const { render } = await vite.ssrLoadModule('/src/entry-server.tsx')
  const styles = (await Promise.all(['styles.css', 'pages/team-finance.css']
    .map(file => readFile(resolve(root, 'src', file), 'utf8')))).join('\n')
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })

  for (const locale of ['en-gb', 'ar']) {
    const [article, guide, contact] = await Promise.all(['/team-finance', '/docs/clients', '/contact']
      .map(path => render(locale, path)))
    const pages = new Map([article, guide, contact].map(page => [page.path, page]))
    for (const width of [390, 1280]) {
      const context = await browser.newContext({ viewport: { width, height: 900 }, javaScriptEnabled: false })
      try {
        await context.route('**/*', async route => {
          const url = new URL(route.request().url())
          const page = url.origin === origin && pages.get(decodeURIComponent(url.pathname))
          if (!page) return route.abort()
          await route.fulfill({ contentType: 'text/html; charset=utf-8',
            body: `<!doctype html><html dir="${page.dir}" lang="${page.lang}"><head><meta charset="utf-8">`
              + `<meta name="viewport" content="width=device-width"><style>${styles}</style></head>`
              + `<body><div id="root">${page.html}</div></body></html>` })
        })
        const page = await context.newPage()
        await page.goto(origin + article.path)
        const content = page.locator('article.n-prose')
        const widthLabel = `${locale} at ${width}px`
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, widthLabel)
        assert.ok(await content.evaluate(node => {
          const { left, right } = node.getBoundingClientRect()
          return node.scrollWidth <= node.clientWidth && left >= 0 && right <= innerWidth
        }), widthLabel)
        const footerLink = page.locator('.n-footer-feature')
        const icon = await footerLink.locator('svg').evaluate(node => {
          const { width, height } = node.getBoundingClientRect()
          return { width, height }
        })
        assert.deepEqual(icon, { width: 15, height: 12 }, widthLabel)

        const guideLink = content.locator('a[href$="#team-finance"]')
        const cta = content.locator('a.n-btn')
        assert.equal(await guideLink.getAttribute('href'), guide.path + '#team-finance', widthLabel)
        assert.equal(await cta.getAttribute('href'), contact.path, widthLabel)
        await guideLink.focus()
        await page.keyboard.press('Tab')
        assert.ok(await cta.evaluate(node => node === document.activeElement && node.matches(':focus-visible')), widthLabel)
        await footerLink.focus()
        assert.ok(await footerLink.evaluate(node => node.matches(':focus-visible')), widthLabel)
        await page.goto(origin + guide.path + '#team-finance')
        assert.equal(await page.locator('#team-finance').count(), 1, widthLabel)
      } finally { await context.close() }
    }
  }
  console.log('Team Finance SSR layout, links and keyboard focus passed at 390 and 1280 px in English and Arabic.')
} finally {
  await browser?.close()
  await vite.close()
}
