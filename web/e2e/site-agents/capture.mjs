import { mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { isAbsolute, relative, resolve } from 'node:path'
import { chromium } from 'playwright-core'

const directory = process.env.SITE_AGENTS_WEB_SCREENSHOTS
if (!directory) throw new Error('Set SITE_AGENTS_WEB_SCREENSHOTS outside the worktree.')
const root = resolve(import.meta.dirname, '..', '..', '..')
const inside = relative(root, resolve(directory))
if (!inside || (!inside.startsWith('..') && !isAbsolute(inside))) {
  throw new Error('Public page screenshots must live outside this disposable worktree.')
}
await mkdir(directory, { recursive: true })
const url = process.env.SITE_AGENTS_WEB_URL ?? 'http://127.0.0.1:5173/site-agents'
const browser = await chromium.launch({ headless: true,
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) })
try {
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: width === 390 })
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    const response = await page.goto(url)
    await page.getByRole('heading', { name: 'Give each product its own site agent' }).waitFor()
    await page.getByRole('heading', { name: 'Your signed-in team pays for AI usage', exact: true }).waitFor()
    await page.getByText('recurring installation fees and trials are not available yet.', { exact: false }).waitFor()
    await page.getByText('Nessie does not store a transcript or run history', { exact: false }).waitFor()
    await page.getByText('copy its installation script. Add that one script', { exact: false }).waitFor()
    const setup = page.getByRole('link', { name: 'Set up a site agent', exact: true })
    assert.equal(await setup.getAttribute('href'), 'https://app.nessie.works/admin/site-agents')
    const target = await setup.boundingBox()
    assert.ok(target && target.height >= 44 && target.width >= 44, 'setup doorway needs a 44px target')
    const rejectCookies = page.getByRole('button', { name: /reject non-essential/i })
    if (await rejectCookies.isVisible()) await rejectCookies.click()
    if (errors.length) throw new Error(errors.join('\n'))
    if (response?.status() !== 200) throw new Error(`Public page returned ${response?.status()}`)
    if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) {
      throw new Error(`Horizontal page overflow at ${width}`)
    }
    await page.screenshot({ path: resolve(directory, `site-agents-${width}.png`), fullPage: true, animations: 'disabled' })
    await page.close()
  }
  console.log(`Public screenshots verified: ${directory}`)
} finally { await browser.close() }
