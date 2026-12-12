import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const evidence = resolve(process.env.NESSIE_REMINDER_EVIDENCE ?? 'e2e/screenshots/reminder-control')
await mkdir(evidence, { recursive: true })
await assertFreshServersAvailable()
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const response = await page.goto(`${ADMIN_URL}/e2e/reminder-control/index.html`)
  try {
    await page.getByRole('button', { name: 'Follow-up reminders' }).waitFor()
  } catch (error) {
    console.error('Reminder fixture page errors:', errors)
    console.error('Reminder fixture response:', response?.status(), page.url())
    console.error('Reminder fixture HTML:', (await page.content()).slice(0, 1000))
    console.error('Reminder fixture Vite error:', await page.locator('vite-error-overlay').evaluate(
      (overlay) => overlay.shadowRoot?.textContent?.slice(0, 1500) ?? '',
    ))
    console.error('Reminder fixture body:', (await page.locator('body').innerText()).slice(0, 1000))
    throw error
  }
  await page.getByRole('button', { name: 'Follow-up reminders' }).click()
  await page.getByText('Check the report').waitFor()
  await page.screenshot({ fullPage: true, path: resolve(evidence, 'pending-desktop.png') })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByText('Check the report').waitFor()
  await page.screenshot({ fullPage: true, path: resolve(evidence, 'pending-phone.png') })
  await page.getByRole('button', { name: 'Cancel' }).click()
  await page.getByRole('alert').getByText('This reminder could not be cancelled. It may have already started.').waitFor()
  assert.equal(await page.getByText('Check the report').count(), 1)
  await page.screenshot({ fullPage: true, path: resolve(evidence, 'cancel-failed-phone.png') })
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.screenshot({ fullPage: true, path: resolve(evidence, 'cancel-failed-desktop.png') })
  await page.getByRole('button', { name: 'Cancel' }).click()
  await page.getByRole('alert').waitFor({ state: 'detached' })
  await page.waitForFunction(() => window.__reminderFixture.pending() === false)
  await page.getByText('Check the report').waitFor({ state: 'detached' })
  await page.getByRole('button', { name: 'Follow-up reminders' }).waitFor({ state: 'detached' })
  const calls = await page.evaluate(() => window.__reminderFixture.calls)
  assert.ok(calls.includes('DELETE /api/v1/messaging/threads/11111111-1111-4111-8111-111111111111/reminders/22222222-2222-4222-8222-222222222222'))
  assert.deepEqual(errors, [])
  console.log(`Conversation reminder visual proof passed: ${evidence}`)
  await context.close()
} finally {
  await browser.close()
  await stopProcess(admin)
}
