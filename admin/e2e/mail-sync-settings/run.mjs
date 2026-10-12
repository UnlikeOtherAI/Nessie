import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { createEmailAddressFixtures } from '../email-addresses/fixtures.mjs'
import { adminUrl, FIRST_PAGE_TIMEOUT_MS, startAdmin } from '../connected-mail/servers.mjs'

const screenshots = resolve('..', 'e2e', 'screenshots', 'mail-sync-settings')
await mkdir(screenshots, { recursive: true })
const admin = await startAdmin()
const browser = await chromium.launch({ headless: true,
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) })
try {
  for (const width of [1280, 390]) {
    const fixture = createEmailAddressFixtures()
    let minutes = null
    let canManage = true
    let failWrite = false
    const writes = []
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    await context.addInitScript(() => {
      localStorage.setItem('nessie.admin.token', 'mail-sync-e2e')
      class QuietWebSocket extends EventTarget {
        static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3
        readyState = QuietWebSocket.OPEN
        close() { this.readyState = QuietWebSocket.CLOSED; this.dispatchEvent(new Event('close')) }
        send() {}
      }
      window.WebSocket = QuietWebSocket
    })
    await context.route('**/api/**', async (route, request) => {
      if (decodeURIComponent(new URL(request.url()).pathname).endsWith('/mail-sync')) {
        if (request.method() === 'PUT') {
          if (failWrite) return route.fulfill({ status: 500, contentType: 'application/json',
            body: JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: 'Controlled save failure' } }) })
          minutes = request.postDataJSON().pollIntervalMinutes; writes.push(minutes)
        }
        return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data: {
          canManage, defaultPollIntervalMinutes: 10, pollIntervalMinutes: minutes,
        } }) })
      }
      return fixture.respond(route, request)
    })
    const page = await context.newPage()
    const url = `${adminUrl}/admin/email-addresses/mailbox:${fixture.ids.mailbox}`
    await page.goto(url, { timeout: FIRST_PAGE_TIMEOUT_MS, waitUntil: 'domcontentloaded' })
    await page.getByRole('heading', { name: 'Mail updates', exact: true }).waitFor({ timeout: FIRST_PAGE_TIMEOUT_MS })
    const input = page.getByLabel('Check interval (minutes, optional)')
    await input.fill('3')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByText('Saved.', { exact: true }).waitFor()
    assert.deepEqual(writes, [3])
    await page.reload()
    await input.waitFor()
    assert.equal(await input.inputValue(), '3')
    await input.fill('')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByText('Saved.', { exact: true }).waitFor()
    assert.deepEqual(writes, [3, null])
    assert.ok((await input.boundingBox()).height >= 44)
    assert.ok((await page.getByRole('button', { name: 'Save', exact: true }).boundingBox()).height >= 44)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
    await page.screenshot({ path: resolve(screenshots, `${width}-account.png`), fullPage: true })
    failWrite = true
    await input.fill('5')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByText('Could not save. Try again.', { exact: true }).waitFor()
    assert.deepEqual(writes, [3, null], 'a failed save preserves the previous interval')
    await page.screenshot({ path: resolve(screenshots, `${width}-failed-save.png`), fullPage: true })
    canManage = false
    await page.reload()
    await page.getByText('Check every 10 minutes.', { exact: true }).waitFor()
    assert.equal(await input.count(), 0)
    await context.close()
  }
  process.stdout.write(`mail-sync-settings: desktop and phone save/reload/reset/failure passed; ${screenshots}\n`)
} finally { await browser.close(); await admin.stop() }
