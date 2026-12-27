import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const base = ADMIN_URL
const directory = process.env.UI_CATALOG_SCREENSHOTS
assert(directory && path.isAbsolute(directory), 'Set UI_CATALOG_SCREENSHOTS to an external absolute directory')
const checkout = path.resolve(import.meta.dirname, '../../..')
assert(!path.resolve(directory).startsWith(checkout + path.sep), 'Screenshots must survive worktree removal')
await mkdir(directory, { recursive: true })
assert(process.env.NAV_E2E_HEADED !== '1', 'Catalog verification runs headless')
const server = await startAdmin({ reuseExisting: false, env: { NESSIE_UI_CATALOG_E2E_FIXTURE: '1' } })
let browser
const errors = []
try {
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 900 },
      hasTouch: width === 390, reducedMotion: 'reduce', colorScheme: 'light' })
    page.setDefaultNavigationTimeout(120_000)
    page.on('pageerror', (error) => errors.push(error.message))
    for (const family of ['directory', 'calendar', 'pagination', 'diff', 'controls', 'selection', 'status', 'identity', 'containers', 'lists', 'feedback', 'navigation', 'overlays']) {
      await page.goto(`${base}/e2e/ui-catalog/index.html?family=${family}`)
      await page.locator(`[data-family="${family}"]`).waitFor()
      await page.evaluate(() => { document.documentElement.dataset.theme = 'nebula' })
      await page.screenshot({ path: path.join(directory, `new-${family}-${width}.png`), fullPage: true, animations: 'disabled' })
      if (family === 'directory') {
        const search = page.getByRole('searchbox')
        await search.fill('PaginationFooter')
        assert.equal(await page.getByRole('link', { name: 'PaginationFooter', exact: true }).count(), 1)
        await search.fill('no-such-nessie-component')
        await page.getByText('0 component definitions').waitFor()
      }
      if (family === 'calendar') {
        await page.getByText('Choir practice').waitFor()
        assert.equal(await page.locator('.fam-hours-day').count(), width === 390 ? 1 : 7)
        const days = page.locator('.fam-day')
        assert.equal(await days.count(), width === 390 ? 7 : 0)
        if (width === 390) {
          await days.nth(1).tap()
          await page.getByTestId('fcal-day-empty').waitFor()
          assert.equal(await days.nth(1).getAttribute('aria-current'), 'date')
          await page.getByTestId('fcal-back-today').tap()
          await page.getByText('Choir practice').waitFor()
        }
      }
      if (family === 'pagination') {
        await page.getByRole('button', { name: 'Next page' }).click()
        await page.getByText('26–50 of 64').waitFor()
        await page.getByRole('combobox').selectOption('100')
        assert(await page.getByRole('button', { name: 'Previous page' }).isDisabled())
        assert(await page.getByRole('button', { name: 'Next page' }).isDisabled())
      }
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
        await page.screenshot({ path: path.join(directory, `new-dialog-open-${width}.png`), fullPage: true, animations: 'disabled' })
        await page.keyboard.press('Escape')
        await page.getByRole('dialog').waitFor({ state: 'hidden' })
        await page.getByRole('button', { name: 'Open menu', exact: true }).click()
        await page.getByRole('menu').waitFor()
        await page.screenshot({ path: path.join(directory, `new-menu-open-${width}.png`), fullPage: true, animations: 'disabled' })
        await page.keyboard.press('Escape')
      }
    }
    await page.close()
  }
  assert.deepEqual(errors, [], 'Catalog should render without page errors')
} finally {
  await browser?.close()
  await stopProcess(server)
}
console.log('UI catalog: desktop/mobile families, validation, selection and overlays passed')
