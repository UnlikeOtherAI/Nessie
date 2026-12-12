import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { waitForStackSettled } from '../navigation/lib/freeze.mjs'
import { createDashboardFixture, dashboardPath, ids } from './fixtures.mjs'

const directory = process.env.NAV_CONSISTENCY_EVIDENCE_DIR
assert.ok(directory && isAbsolute(directory), 'Set an absolute external NAV_CONSISTENCY_EVIDENCE_DIR')
const inside = relative(REPO_ROOT, resolve(directory))
assert.ok(isAbsolute(inside) || inside === '..' || inside.startsWith(`..${sep}`),
  'Evidence must survive checkout removal')
const phase = process.env.NAV_CONSISTENCY_PHASE ?? 'after'
assert.ok(['before', 'after'].includes(phase))
const server = await startAdmin({ reuseExisting: false })
let browser
const results = []
try {
  browser = await launchBrowser()
  await mkdir(directory, { recursive: true })
  for (const width of [1280, 390]) {
    const fixture = createDashboardFixture()
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width === 390,
      locale: 'en-GB', reducedMotion: 'reduce' })
    await context.addInitScript(() => {
      localStorage.setItem('nessie.admin.token', 'dashboard-eval')
      localStorage.setItem('nessie.theme.choice', 'nebula')
      localStorage.setItem('nessie.theme.applied', 'nebula')
    })
    await context.route('**/api/**', fixture.respond)
    await context.routeWebSocket('**/api/v1/messaging/activity*', fixture.connect)
    const page = await context.newPage()
    page.setDefaultNavigationTimeout(120_000)
    page.setDefaultTimeout(30_000)
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    const shot = async state => {
      await waitForStackSettled(page)
      await page.evaluate(() => document.fonts.ready)
      await page.screenshot({ path: resolve(directory, `${phase}-dashboard-${width}-${state}.png`),
        animations: 'disabled', caret: 'hide' })
    }
    const overview = `/projects/${ids.project}`
    await page.goto(`${ADMIN_URL}${overview}`, { waitUntil: 'domcontentloaded' })
    const tile = page.locator('[data-dashboard="true"] button').first()
    await tile.waitFor()
    await shot('overview')
    const originalLength = await page.evaluate(() => history.length)
    await tile.click()
    await page.waitForURL(url => url.pathname === dashboardPath)
    await page.getByTestId('dashboard-detail').waitFor()
    await waitForStackSettled(page)
    const hasRectangle = () => page.evaluate(() => Boolean(history.state?.usr?.expandFrom))
    if (phase === 'after' || width === 1280) {
      await page.waitForFunction(() => !history.state?.usr?.expandFrom)
    } else {
      assert.equal(await hasRectangle(), true, 'base phone retains the tile rectangle in its history entry')
    }
    assert.equal(await page.evaluate(() => history.length), originalLength + 1,
      'spending a transition rectangle must replace rather than add another Back stop')
    await shot('opened')
    const detail = page.getByTestId('dashboard-detail')
    if (width === 390) await detail.locator('header .page-header-leading button:visible').first().click()
    else await page.getByRole('button', { name: 'Back', exact: true }).first().click()
    await page.waitForURL(url => url.pathname === overview || url.pathname === `${overview}/overview`)
    await shot('back-to-overview')
    await tile.click()
    await page.waitForURL(url => url.pathname === dashboardPath)
    await waitForStackSettled(page)
    if (phase === 'after' || width === 1280) await page.waitForFunction(() => !history.state?.usr?.expandFrom)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByTestId('dashboard-detail').waitFor()
    await shot('reloaded')
    if (width === 390) {
      assert.equal(await hasRectangle(), phase === 'before', 'phone reload must not retain spent tile animation state')
      await page.setViewportSize({ width: 1280, height: 900 })
      await waitForStackSettled(page)
      await page.waitForFunction(() => !history.state?.usr?.expandFrom)
      await page.reload({ waitUntil: 'domcontentloaded' })
      await page.getByTestId('dashboard-detail').waitFor()
      await page.waitForFunction(() => !history.state?.usr?.expandFrom)
      await shot('rotated-and-reloaded')
    }
    assert.deepEqual(errors, [], 'no uncaught browser errors')
    results.push({ width, phase, backToOverview: true, noExtraHistory: true,
      stalePhoneRectangle: phase === 'before' && width === 390 })
    await context.close()
  }
  await writeFile(resolve(directory, `${phase}-dashboard-results.json`), `${JSON.stringify(results, null, 2)}\n`)
  console.log(`Dashboard navigation ${phase}: tile doorway, Back origin, replacement and reload characterized.`)
} finally {
  await browser?.close()
  await stopProcess(server)
}
