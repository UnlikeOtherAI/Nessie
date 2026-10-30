import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { waitForStackSettled } from '../navigation/lib/freeze.mjs'
import { createDashboardFixture, ids } from './fixtures.mjs'

const evidenceDir = process.env.NESSIE_FILES_EVIDENCE_DIR
assert.ok(evidenceDir && isAbsolute(evidenceDir), 'NESSIE_FILES_EVIDENCE_DIR must be an absolute external path')
const output = resolve(evidenceDir)
const fromCheckout = relative(REPO_ROOT, output)
assert.ok(fromCheckout === '..' || fromCheckout.startsWith(`..${sep}`) || isAbsolute(fromCheckout),
  'Screenshot evidence must live outside the checkout')
const server = await startAdmin({ reuseExisting: false })
let browser
try {
  assert.ok((await fetch(ADMIN_URL).then((response) => response.text())).includes('@vite/client'))
  await mkdir(output, { recursive: true })
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    for (const personalAssistant of [false, true]) {
      const fixture = createDashboardFixture({ workspaceChannel: true, personalAssistant })
      const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width === 390, locale: 'en-GB' })
      await context.addInitScript(() => {
        localStorage.setItem('nessie.admin.token', 'dashboard-eval')
        localStorage.setItem('nessie.theme.choice', 'nebula')
        localStorage.setItem('nessie.theme.applied', 'nebula')
      })
      await context.route('**/api/**', fixture.respond)
      await context.routeWebSocket('**/api/activity*', fixture.connect)
      const page = await context.newPage()
      page.setDefaultTimeout(120_000)
      const errors = []
      page.on('pageerror', (error) => errors.push(String(error)))
      await page.goto(`${ADMIN_URL}/channels/${ids.channel}?tab=files`, { waitUntil: 'domcontentloaded' })
      const before = process.env.NESSIE_FILES_MODE === 'before'
      const panel = before
        ? page.locator('aside').filter({ hasText: 'Scope' }).last()
        : page.getByRole('heading', { name: 'File browsing isn’t available yet' })
      await panel.waitFor()
      await waitForStackSettled(page)
      await page.evaluate(() => document.fonts.ready)
      await page.screenshot({ animations: 'disabled', caret: 'hide',
        path: resolve(output, `${width}-${personalAssistant ? 'private-assistant' : 'channel'}-files.png`) })
      if (!before) {
        assert.equal(await page.getByText('Upload backend next', { exact: true }).count(), 0)
        assert.equal(await page.getByText('Scope', { exact: true }).count(), 0)
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
        const action = page.getByRole('button', { name: 'View messages', exact: true })
        if (width === 390) {
          const bounds = await action.boundingBox()
          assert.ok(bounds && bounds.height >= 44 && bounds.width >= 44)
        }
        await action.focus()
        await action.press('Enter')
        await page.waitForURL((url) => url.searchParams.get('tab') !== 'files')
        assert.equal(await page.getByRole('heading', { name: 'File browsing isn’t available yet' }).count(), 0)
      }
      assert.deepEqual(errors, [])
      await context.close()
    }
  }
} finally {
  await browser?.close()
  await stopProcess(server)
}
