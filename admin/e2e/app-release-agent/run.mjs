import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { homedir } from 'node:os'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

// Actual list/detail/access components over the existing private-agent fixture.
// This proves reachability and presentation, not live store or credential access.
const output = process.env.APP_RELEASE_EVIDENCE ?? resolve(homedir(), '.nessie/testing/app-release-agent-ui')
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  await mkdir(output, { recursive: true })
  const response = await fetch(`${ADMIN_URL}/e2e/personal-todos/index.html`)
  assert.equal(response.status, 200)
  const html = await response.text()
  assert.ok(html.includes('/@vite/client'))
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, hasTouch: width === 390 })
    const page = await context.newPage()
    page.setDefaultTimeout(30_000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    const diagnostics = []
    page.on('console', message => { if (message.type() === 'error') diagnostics.push(message.text()) })
    page.on('requestfailed', request => diagnostics.push(`${request.url()}: ${request.failure()?.errorText}`))
    await page.addInitScript(() => localStorage.setItem('nessie.language', 'en-GB'))
    await page.route('**/admin/agents**', route => route.request().resourceType() === 'document'
      ? route.fulfill({ body: html, contentType: 'text/html; charset=utf-8' }) : route.continue())
    try {
      await page.goto(`${ADMIN_URL}/admin/agents?scope=built-in&persona=app-release-agent`)
      const row = page.getByRole('row').filter({ hasText: 'App Release Agent' })
      await row.waitFor()
      assert.ok((await row.innerText()).includes('App release management'))
      await page.screenshot({ path: resolve(output, `agents-${width}.png`) })
      await row.click()
      await page.getByTestId('agent-tab-about').waitFor()
      await page.screenshot({ path: resolve(output, `about-${width}.png`) })
      await page.getByRole('tab', { name: 'Advanced', exact: true }).click()
      await page.getByTestId('agent-advanced-access').click()
      await page.getByRole('heading', { name: 'Cloud browser', exact: true }).waitFor()
      await page.getByRole('link', { name: 'Open Computers', exact: true }).waitFor()
      assert.ok(await page.getByRole('button', { name: 'Open conversation', exact: true }).count())
      const dimensions = await page.evaluate(() => ({
        width: innerWidth, scroll: document.documentElement.scrollWidth,
      }))
      assert.ok(dimensions.scroll <= dimensions.width + 1, 'no horizontal overflow')
      assert.deepEqual(errors, [])
      await page.screenshot({ path: resolve(output, `access-${width}.png`) })
      console.log(`App Release Agent list → Advanced → Access passed at ${width}px`)
    } catch (error) {
      console.error(errors, diagnostics, admin.output())
      console.error((await page.locator('body').innerText()).slice(0, 3000))
      throw error
    } finally { await context.close() }
  }
} finally {
  await browser.close()
  await stopProcess(admin)
}
