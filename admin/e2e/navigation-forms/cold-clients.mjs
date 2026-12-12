// Real cold route: even an unavailable CRM record keeps its declared parent doorway.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'
import { createCommsFixtures } from '../comms/fixtures.mjs'
import { createCommsPage } from '../comms/browser-context.mjs'

const admin = await startAdmin()
const browser = await launchBrowser()
const artifacts = process.env.NESSIE_FORMS_ARTIFACTS_DIR ?? resolve('e2e/screenshots/navigation-forms')
await mkdir(artifacts, { recursive: true })
try {
  await warmAdmin(browser, '/comms')
  for (const width of [390, 820, 1440]) {
    const fixture = createCommsFixtures()
    const { context, page } = await createCommsPage(browser, fixture, width, 1000)
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    await context.route('**/api/v1/comms/crm-records/**', (route) => route.fulfill({
      status: 403, contentType: 'application/json', body: JSON.stringify({ error: {
        code: 'ACCESS_DENIED', message: 'The fixture deliberately denies this provider record.',
      } }),
    }))
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const route = `/comms/records/hubspot/${fixture.ids.team}/deals/deal-1`
    await page.goto(`${adminUrl}${route}`)
    const back = page.locator('#admin-shell-main').getByRole('button', { name: 'Back to Records', exact: true })
    await page.waitForTimeout(1000)
    await page.screenshot({ path: resolve(artifacts, `cold-clients-before-${width}.png`), fullPage: true })
    await back.waitFor()
    await back.click()
    await page.waitForURL(`${adminUrl}/comms/objects/hubspot/${fixture.ids.team}/deals`)
    await page.locator('#admin-shell-main').getByRole('button', { name: 'Back to Businesses', exact: true }).waitFor()
    assert.deepEqual(errors, [])
    await page.screenshot({ path: resolve(artifacts, `cold-clients-${width}.png`), fullPage: true })
    await context.close()
  }
  console.log('Cold Clients fallback journeys passed at phone, tablet and desktop widths')
} finally { await browser.close(); await admin.stop() }
