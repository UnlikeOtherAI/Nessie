import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'
import { adminUrl, startAdmin } from '../connected-mail/servers.mjs'
import { waitForStackSettled } from '../navigation/lib/freeze.mjs'
import { createTransferFixture } from './fixtures.mjs'

const artifacts = resolve(process.env.NESSIE_PRIVATE_MAILBOX_TRANSFER_ARTIFACTS_DIR
  || resolve(homedir(), '.cache/nessie-test-evidence/private-mailbox-transfer'),
  new Date().toISOString().replace(/[:.]/g, '-'))
await mkdir(artifacts, { recursive: true })
const server = await startAdmin()
const browser = withShellBoot(await chromium.launch({ headless: true,
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) }))
try {
  for (const width of [1280, 390]) {
    const fixture = createTransferFixture()
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    await context.addInitScript(() => {
      localStorage.setItem('nessie.admin.token', 'private-mailbox-transfer-e2e')
      class QuietWebSocket extends EventTarget {
        static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3
        readyState = 1
        close() { this.readyState = 3; this.dispatchEvent(new Event('close')) }
        send() {}
      }
      window.WebSocket = QuietWebSocket
    })
    await context.route('**/api/**', (route, request) => fixture.respond(route, request))
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(`${adminUrl}/settings/accounts/mailbox:${fixture.id}`, { timeout: 120000 })
    await page.getByRole('button', { name: 'Transfer mailbox', exact: true }).click({ timeout: 120000 })
    const dialog = page.getByRole('dialog', { name: 'Transfer jakub@example.test' })
    await dialog.getByPlaceholder('Search people').fill('external@example.test')
    assert.equal(await dialog.getByRole('button', { name: /Jakub Example/ }).count(), 0,
      'arbitrary email cannot select a roster person')
    assert.equal(await dialog.getByRole('button', { name: 'Transfer', exact: true }).isDisabled(), true)
    await dialog.getByPlaceholder('Search people').fill('Jakub')
    await dialog.getByRole('button', { name: /Jakub Example/ }).waitFor()
    await page.screenshot({ path: resolve(artifacts, `${width}-picker.png`), fullPage: true })
    await dialog.getByRole('button', { name: /Jakub Example/ }).click()
    await dialog.getByText(/Jakub Example will own this mailbox immediately/).waitFor()
    await page.screenshot({ path: resolve(artifacts, `${width}-selected.png`), fullPage: true })
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    assert.equal(fixture.requests.length, 0, 'cancel sends nothing')
    await page.getByRole('button', { name: 'Transfer mailbox', exact: true }).click()
    await dialog.getByPlaceholder('Search people').fill('Jakub')
    await dialog.getByRole('button', { name: /Jakub Example/ }).click()
    fixture.reject(true)
    await dialog.getByRole('button', { name: 'Transfer', exact: true }).click()
    await dialog.getByRole('alert').waitFor()
    await page.screenshot({ path: resolve(artifacts, `${width}-refused.png`), fullPage: true })
    fixture.reject(false)
    await dialog.getByRole('button', { name: 'Transfer', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
    await page.waitForURL((url) => url.pathname === '/settings/accounts'
      && (!url.searchParams.has('tab') || url.searchParams.get('tab') === 'mail'))
    if (width === 390) await waitForStackSettled(page)
    await page.getByRole('heading', { name: 'Connected accounts', exact: true }).waitFor()
    await page.screenshot({ path: resolve(artifacts, `${width}-transferred.png`), fullPage: true })
    assert.deepEqual(fixture.requests, [
      { recipientUserId: fixture.recipientId }, { recipientUserId: fixture.recipientId },
    ])
    assert.deepEqual(errors, [])
    await context.close()
    console.log(`PASS ${width}px transfer, cancel, refusal and direct recipient payload`)
  }
} finally { await browser.close(); await server.stop() }
console.log(`Artifacts: ${artifacts}`)
