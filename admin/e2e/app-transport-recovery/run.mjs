import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { verifyTransportRecovery } from './recovery.mjs'

const evidence = resolve(process.env.NESSIE_APP_TRANSPORT_EVIDENCE ?? 'e2e/screenshots/app-transport-recovery')
await mkdir(evidence, { recursive: true })
await assertFreshServersAvailable()
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(`${ADMIN_URL}/e2e/app-transport-recovery/index.html`)
  await page.getByRole('tab', { name: 'Manage' }).waitFor()
  await page.getByText('https://mcp.sentry.dev/mcp').waitFor()
  assert.equal(await page.getByRole('textbox', { name: 'Server address' }).count(), 0)
  assert.equal((await page.locator('body').innerText()).includes('Authorization'), false)
  const method = page.getByLabel('Connection method')
  assert.equal(await method.inputValue(), 'sse')
  await page.screenshot({ fullPage: true, path: resolve(evidence, 'saved-sse.png') })
  // Choosing the method saves it: there is no Save.
  assert.equal(await page.getByRole('button', { name: 'Save method' }).count(), 0)
  await method.selectOption('http')
  await page.waitForFunction(() => window.__appTransportFixture.saved() === 'http')
  await page.getByRole('status').filter({ hasText: 'Saved' }).waitFor()
  await page.screenshot({ fullPage: true, path: resolve(evidence, 'saved-http.png') })
  const patch = await page.evaluate(() => window.__appTransportFixture.calls.find((call) => call.path.endsWith('/transport')))
  assert.deepEqual(patch.body, { transport: 'http' })
  await page.reload()
  assert.equal(await page.getByLabel('Connection method').inputValue(), 'http')
  await page.screenshot({ fullPage: true, path: resolve(evidence, 'reopened-http.png') })
  await page.setViewportSize({ width: 390, height: 844 })
  assert.equal(await page.getByLabel('Connection method').inputValue(), 'http')
  await page.screenshot({ fullPage: true, path: resolve(evidence, 'reopened-http-phone.png') })
  for (const width of [390, 1280]) {
    const recovery = await context.newPage()
    recovery.on('pageerror', (error) => errors.push(error.message))
    await recovery.setViewportSize({ width, height: 844 })
    await verifyTransportRecovery(recovery, ADMIN_URL)
    await recovery.close()
  }
  assert.deepEqual(errors, [])
  await context.close()
  console.log(`Custom app transport visual proof passed: ${evidence}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
