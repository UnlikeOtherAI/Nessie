import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { chromium } from 'playwright-core'

const base = process.env.UI_CATALOG_BASE_URL
const directory = process.env.UI_CATALOG_SCREENSHOTS
assert(base, 'Set UI_CATALOG_BASE_URL to the running admin dev server')
assert(directory && path.isAbsolute(directory), 'Set UI_CATALOG_SCREENSHOTS to an external absolute directory')
const checkout = path.resolve(import.meta.dirname, '../../..')
assert(!path.resolve(directory).startsWith(checkout + path.sep), 'Screenshots must survive worktree removal')
await mkdir(directory, { recursive: true })
const browser = await chromium.launch({ headless: true,
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) })
const errors = []
try {
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } })
    page.on('pageerror', (error) => errors.push(error.message))
    for (const family of ['controls', 'selection', 'status', 'identity', 'containers', 'lists', 'feedback', 'navigation', 'overlays']) {
      await page.goto(`${base}/e2e/ui-catalog/index.html?family=${family}`)
      await page.locator(`[data-family="${family}"]`).waitFor()
      await page.screenshot({ path: path.join(directory, `new-${family}-${width}.png`), fullPage: true })
      if (family === 'controls') {
        const invalid = page.getByLabel('Invalid name')
        assert.equal(await invalid.getAttribute('aria-invalid'), 'true')
        assert(await invalid.getAttribute('aria-describedby'))
      }
      if (family === 'selection') {
        await page.getByLabel('default checkbox').check()
        assert(await page.getByLabel('default checkbox').isChecked())
      }
      if (family === 'overlays') {
        await page.getByRole('button', { name: 'Open dialog', exact: true }).click()
        await page.getByRole('dialog').waitFor()
        await page.screenshot({ path: path.join(directory, `new-dialog-open-${width}.png`), fullPage: true })
        await page.keyboard.press('Escape')
        await page.getByRole('dialog').waitFor({ state: 'hidden' })
        await page.getByRole('button', { name: 'Open menu', exact: true }).click()
        await page.getByRole('menu').waitFor()
        await page.screenshot({ path: path.join(directory, `new-menu-open-${width}.png`), fullPage: true })
        await page.keyboard.press('Escape')
      }
    }
    await page.close()
  }
  assert.deepEqual(errors, [], 'Catalog should render without page errors')
} finally {
  await browser.close()
}
console.log('UI catalog: desktop/mobile families, validation, selection and overlays passed')
