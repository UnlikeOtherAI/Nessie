import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { waitForStackSettled } from '../navigation/lib/freeze.mjs'
import { createDashboardFixture, dashboardPath } from './fixtures.mjs'

const capture = process.argv.includes('--capture')

const before = process.env.NESSIE_TABLE_LINKS_PHASE === 'before'
const output = resolve(process.env.NESSIE_TABLE_EVIDENCE_DIR ?? '')
assert.ok(process.env.NESSIE_TABLE_EVIDENCE_DIR && isAbsolute(process.env.NESSIE_TABLE_EVIDENCE_DIR))
const outside = relative(REPO_ROOT, output)
assert.ok(outside === '..' || outside.startsWith('..' + sep) || isAbsolute(outside))
if (capture) await mkdir(output, { recursive: true })
const server = await startAdmin({ reuseExisting: false })
let browser
try {
  assert.ok((await fetch(ADMIN_URL).then(response => response.text())).includes('@vite/client'))
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const fixture = createDashboardFixture({ tableState: 'populated', tableLinks: !before })
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    await context.addInitScript(() => {
      localStorage.setItem('nessie.admin.token', 'dashboard-eval')
      localStorage.setItem('nessie.theme.choice', 'nebula')
      localStorage.setItem('nessie.theme.applied', 'nebula')
    })
    await context.route('**/api/**', fixture.respond)
    await context.routeWebSocket('**/api/activity*', fixture.connect)
    const outgoing = []
    await context.route('https://unlikeotherai.sentry.io/**', route => {
      outgoing.push(route.request().headers())
      return route.fulfill({ contentType: 'text/html', body: '<title>Issue 123</title><p>Sentry issue fixture</p>' })
    })
    const page = await context.newPage()
    page.setDefaultTimeout(120_000)
    page.setDefaultNavigationTimeout(120_000)
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    await page.goto(ADMIN_URL + dashboardPath, { waitUntil: 'domcontentloaded' })
    const table = page.getByRole('table', { name: 'Delivery evidence', exact: true })
    await table.waitFor().catch(async error => {
      if (capture) await page.screenshot({ path: resolve(output, width + '-failure.png') })
      console.error(await page.locator('body').innerText(), fixture.requests)
      throw error
    })
    await waitForStackSettled(page)
    await page.evaluate(() => document.fonts.ready)
    assert.equal(await table.locator('tbody tr').count(), 8)
    assert.equal(await table.getByRole('link').count(), before ? 0 : 2)
    const inspect = async (scope, state) => {
      if (!before) {
        const links = scope.getByRole('link')
        assert.equal(await links.count(), 2)
        const link = links.first()
        assert.equal(await link.getAttribute('href'), 'https://unlikeotherai.sentry.io/issues/123/')
        assert.equal(await link.getAttribute('rel'), 'noopener noreferrer')
        if (width === 390) assert.ok((await link.boundingBox())?.height >= 44, 'phone links have a 44 px target')
        await link.focus()
        assert.equal(await link.evaluate(element => element === document.activeElement), true)
      }
      await scope.getByRole('columnheader', { name: 'Delivery', exact: true }).click()
      if (capture) await page.screenshot({ animations: 'disabled', caret: 'hide',
        path: resolve(output, width + '-' + state + '.png') })
    }
    await inspect(table, 'inline')
    if (!before) {
      const popupPromise = page.waitForEvent('popup')
      await table.getByRole('link').first().click()
      const popup = await popupPromise
      await popup.waitForLoadState('domcontentloaded')
      assert.equal(popup.url(), 'https://unlikeotherai.sentry.io/issues/123/')
      assert.equal(await popup.evaluate(() => window.opener), null)
      assert.equal(outgoing[0]?.referer, undefined)
      await popup.close()
      assert.equal(page.url(), ADMIN_URL + dashboardPath)
    }
    await page.getByRole('button', { name: 'Expand Delivery evidence', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Delivery evidence', exact: true })
    await dialog.waitFor()
    await dialog.evaluate(async element => {
      await Promise.all(element.getAnimations({ subtree: true })
        .map(animation => animation.finished.catch(() => undefined)))
    })
    await inspect(dialog.getByRole('table'), 'expanded')
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    assert.deepEqual(errors, [])
    await context.close()
  }
} finally {
  await browser?.close()
  await stopProcess(server)
}
