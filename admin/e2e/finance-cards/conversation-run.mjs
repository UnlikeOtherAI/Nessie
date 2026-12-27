import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { verifyMentionAlerts } from './mention-alerts.mjs'

const screenshots = resolve(process.env.NESSIE_FINANCE_ARTIFACTS_DIR ?? resolve(REPO_ROOT, 'e2e/screenshots'), 'conversation-ui')
await mkdir(screenshots, { recursive: true })
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 },
      reducedMotion: width === 390 ? 'reduce' : 'no-preference' })
    const page = await context.newPage()
    page.setDefaultTimeout(30_000)
    const errors = []
    page.on('pageerror', (error) => { errors.push(String(error)); console.error(error.stack) })
    await page.goto(`${ADMIN_URL}/e2e/finance-cards/index.html?scenario=conversation-ui`, { waitUntil: 'domcontentloaded', timeout: 180_000 })
    if (process.argv.includes('--mentions-only')) {
      await page.getByTestId('mention-alerts').waitFor({ timeout: 180_000 })
      await verifyMentionAlerts(page, width, screenshots)
      assert.deepEqual(errors, [])
      await context.close()
      continue
    }
    const form = page.getByTestId('standalone-form')
    await form.getByRole('button', { name: 'Send', exact: true }).waitFor({ timeout: 180_000 })
    await form.getByRole('button', { name: 'Send', exact: true }).click()
    assert.equal(await page.evaluate(() => window.__conversationCalls.length), 0, 'empty required form never posts')
    const invalid = form.locator('[aria-invalid="true"]')
    assert.equal(await invalid.count(), 3)
    assert.equal(await form.getByLabel('Hotel name').evaluate((input) => input === document.activeElement), true)
    assert.equal(await form.getByLabel('Hotel name').getAttribute('aria-required'), 'true')
    for (const input of await invalid.all()) {
      const errorId = await input.getAttribute('aria-describedby')
      assert.equal(await page.locator(`[id="${errorId}"]`).innerText(), 'Required')
    }
    await page.screenshot({ path: resolve(screenshots, `required-${width}.png`) })
    await form.getByLabel('Hotel name').fill('Hotel test')
    await form.getByLabel('Room count').fill('0')
    await form.getByLabel('Laundry needs').fill('Daily laundry pickup')
    assert.equal(await invalid.count(), 0, 'edits clear their own field errors')
    await form.getByRole('button', { name: 'Send', exact: true }).click()
    await page.waitForFunction(() => window.__conversationCalls.length === 1)
    assert.deepEqual(await page.evaluate(() => window.__conversationCalls[0].body.values), {
      hotel: 'Hotel test', rooms: 0, needs: 'Daily laundry pickup',
    })
    await page.evaluate(() => window.__conversationDelay(true))
    await page.getByRole('button', { name: 'Open conversation', exact: true }).click()
    await page.getByText('Agent conversation home', { exact: true }).waitFor()
    assert.equal(await page.evaluate(() => window.__conversationCalls.at(-1).path), '/api/v1/messaging/channels/conversations')
    assert.deepEqual(await page.evaluate(() => window.__conversationCalls.at(-1).body), {
      agentIds: ['00000000-0000-4000-8000-000000000003'], userIds: [],
    })
    assert.equal(await page.evaluate(() => window.__conversationCalls.some((call) => call.path.includes('/agents/') && call.path.endsWith('/conversations'))), false)
    await page.getByRole('button', { name: 'Agent page', exact: true }).click()
    await page.evaluate(() => window.__conversationDenyDm(true))
    await page.getByRole('button', { name: 'Open conversation', exact: true }).click()
    await page.getByText('No conversation opened', { exact: true }).waitFor()
    await page.screenshot({ path: resolve(screenshots, `dm-refusal-${width}.png`) })
    await page.getByRole('button', { name: 'Laundry', exact: true }).click()
    const panel = page.locator('aside.thread-panel')
    await panel.getByText('Laundry requirements', { exact: true }).waitFor()
    await page.screenshot({ path: resolve(screenshots, `laundry-panel-${width}.png`) })
    // The phone panel covers the fixture's external navigation controls. This
    // structural route switch intentionally preserves the mounted hook, as a
    // same-agent navigation does; it makes no phone doorway usability claim.
    await page.getByRole('button', { name: 'Secret', exact: true }).evaluate((button) => button.click())
    await page.getByTestId('conversation-location').filter({ hasText: '000000000011' }).waitFor()
    assert.equal(await panel.getByText('Laundry requirements', { exact: true }).count(), 0, 'old root absent during slow new-root request')
    await panel.getByText('Save a service credential', { exact: true }).waitFor()
    assert.equal(await panel.getByLabel('Service API key').count(), 1)
    assert.equal(await panel.getByText('Laundry requirements', { exact: true }).count(), 0)
    await page.screenshot({ path: resolve(screenshots, `secret-panel-${width}.png`) })
    await page.getByRole('button', { name: 'Unavailable', exact: true }).evaluate((button) => button.click())
    await page.getByTestId('conversation-location').filter({ hasText: '000000000012' }).waitFor()
    assert.equal(await panel.getByText('Save a service credential', { exact: true }).count(), 0)
    await panel.getByRole('alert').filter({ hasText: 'This thread could not be loaded' }).waitFor()
    await panel.getByRole('button', { name: 'Back to channel', exact: true }).last().click()
    await page.getByText('Selected conversation', { exact: true }).waitFor()
    await verifyMentionAlerts(page, width, screenshots)
    assert.deepEqual(errors, [])
    console.log(`PASS conversation UI ${width}: required focus/labels, zero preserved, canonical DM/refusal, slow and refused root isolation`)
    await context.close()
  }
} finally {
  await browser.close()
  await stopProcess(admin)
}
