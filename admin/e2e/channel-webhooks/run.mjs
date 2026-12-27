import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT, adminMode } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

// Drive a room's Details › Webhooks through the real panel
// (docs/standards/channel-webhooks.md): first time, making one and copying its
// address once, a returning room's list, rename, a new address, delete, a
// reader who may not change the room, and a phone. The fixture substitutes only
// the API; authority and the intake have their own API tests.
const screenshots = resolve(REPO_ROOT, 'e2e/screenshots/channel-webhooks')
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
const errors = []
const fixtureUrl = (query = '') => `${ADMIN_URL}/e2e/channel-webhooks/index.html${query}`
const writes = (page) => page.evaluate(() => window.__channelWebhooksFixture.writes)

try {
  const html = await (await fetch(ADMIN_URL)).text()
  if (adminMode() === 'dev') assert.ok(html.includes('@vite/client'), 'verification must use the worktree dev server')
  await mkdir(screenshots, { recursive: true })
  const page = await browser.newPage({ locale: 'en-GB', viewport: { width: 1280, height: 900 } })
  page.on('pageerror', (error) => errors.push(String(error)))

  // First time: the explanation and the one thing to do.
  await page.goto(fixtureUrl(), { timeout: 300_000, waitUntil: 'domcontentloaded' })
  await page.getByRole('heading', { name: 'Webhooks' }).waitFor({ timeout: 120_000 })
  assert.equal(await page.getByTestId('channel-webhook-row').count(), 0)
  const name = page.getByRole('textbox', { name: 'Name' })
  const create = page.getByRole('button', { name: 'Create webhook' })
  assert.equal(await create.isDisabled(), true, 'nothing to create without a name')
  await page.screenshot({ path: resolve(screenshots, 'desktop-first-time.png') })

  // Make one: the address is shown once, with a test command beside it.
  await name.fill('Sentry')
  await create.click()
  const revealed = page.getByTestId('channel-webhook-address')
  await revealed.getByText('Sentry is ready').waitFor()
  await revealed.getByText('Copy the address now. Nessie shows it only this once.', { exact: false }).waitFor()
  const shown = await revealed.locator('code').allTextContents()
  assert.match(shown[0], /^https:\/\/api\.nessie\.works\/api\/channel-webhooks\/nwh_/)
  assert.match(shown[1],
    /^curl -X POST -H 'Content-Type: application\/json' -d '\{"text":"Hello from my webhook"\}' https:/)
  assert.equal(await name.inputValue(), '', 'the name field is cleared for the next one')
  assert.deepEqual((await writes(page)).at(-1), {
    body: { name: 'Sentry' }, method: 'POST', path: '/api/v1/messaging/channels/11111111-1111-4111-8111-111111111111/webhooks',
  })
  const row = page.getByTestId('channel-webhook-row').filter({ hasText: 'Sentry' })
  await row.getByText('No messages yet', { exact: false }).waitFor()
  await page.screenshot({ path: resolve(screenshots, 'desktop-address-once.png') })

  // Renaming a webhook while the one-time address is visible keeps the same address.
  await row.getByRole('button', { name: 'Rename' }).click()
  const rename = page.getByTestId('channel-webhook-row').getByRole('textbox', { name: 'Name' })
  await rename.fill('Sentry production')
  await page.getByTestId('channel-webhook-row').getByRole('button', { name: 'Save' }).click()
  await page.getByTestId('channel-webhook-row').getByText('Sentry production', { exact: true }).waitFor()
  await revealed.getByText('Sentry production is ready').waitFor()
  assert.ok((await revealed.locator('code').first().textContent()) === shown[0], 'rename keeps the address')
  await revealed.getByRole('button', { name: 'Done' }).click()
  assert.equal(await revealed.count(), 0, 'Done puts the address away for good')

  // A new address asks first, then shows the new one.
  const renamed = page.getByTestId('channel-webhook-row').filter({ hasText: 'Sentry production' })
  await renamed.getByRole('button', { name: 'New address' }).click()
  // The Details sheet is itself a dialog, so the confirmation is found by its own parts.
  await page.getByText('Give this webhook a new address?').waitFor()
  await page.screenshot({ path: resolve(screenshots, 'desktop-new-address-confirm.png') })
  await page.getByTestId('confirm-dialog-confirm').click()
  await revealed.getByText('Sentry production is ready').waitFor()
  assert.match((await writes(page)).at(-1).path, /\/new-url$/)

  // Neither cancellation nor deleting a different webhook revokes the open address.
  await renamed.getByRole('button', { name: 'Delete' }).click()
  await page.getByTestId('confirm-dialog-cancel').click()
  await revealed.getByText('Sentry production is ready').waitFor()
  await name.fill('Build alerts')
  await create.click()
  await revealed.getByText('Build alerts is ready').waitFor()
  await renamed.getByRole('button', { name: 'Delete' }).click()
  await page.getByText('Delete this webhook?').waitFor()
  await page.getByTestId('confirm-dialog-confirm').click()
  await renamed.waitFor({ state: 'detached' })
  await revealed.getByText('Build alerts is ready').waitFor()

  // Confirmed deletion removes the row and both copy controls for the revoked address.
  await page.getByTestId('channel-webhook-row').getByRole('button', { name: 'Delete' }).click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await page.getByTestId('channel-webhook-row').waitFor({ state: 'detached' })
  await revealed.waitFor({ state: 'detached' })
  assert.equal((await writes(page)).at(-1).method, 'DELETE')

  // Returning: the list says when each last posted and who added it.
  await page.goto(fixtureUrl('?state=returning'), { waitUntil: 'domcontentloaded' })
  const grafana = page.getByTestId('channel-webhook-row').filter({ hasText: 'Grafana' })
  await grafana.getByText('Address ends in …q7Zx', { exact: false }).waitFor({ timeout: 120_000 })
  await grafana.getByText('Added by Ada Lovelace', { exact: false }).waitFor()
  await page.screenshot({ path: resolve(screenshots, 'desktop-returning.png') })

  // Somebody who may not change the room is told who can, and sees no list.
  await page.goto(fixtureUrl('?manage=0&state=returning'), { waitUntil: 'domcontentloaded' })
  await page.getByText('Only members of this channel, or an organisation owner or admin, can change it.')
    .waitFor({ timeout: 120_000 })
  assert.equal(await page.getByTestId('channel-webhook-row').count(), 0)
  assert.equal(await page.getByRole('button', { name: 'Create webhook' }).count(), 0)

  // A phone: the same flow fits, with nothing wider than the panel.
  const phone = await browser.newPage({ locale: 'en-GB', viewport: { width: 390, height: 844 } })
  phone.on('pageerror', (error) => errors.push(String(error)))
  await phone.goto(fixtureUrl('?state=returning'), { waitUntil: 'domcontentloaded' })
  await phone.getByTestId('channel-webhook-row').waitFor({ timeout: 120_000 })
  await phone.getByRole('textbox', { name: 'Name' }).fill('Deploys')
  await phone.getByRole('button', { name: 'Create webhook' }).click()
  await phone.getByTestId('channel-webhook-address').waitFor()
  assert.ok(await phone.getByTestId('conversation-details').evaluate(
    (panel) => panel.scrollWidth <= panel.clientWidth + 1,
  ), 'Details must not overflow horizontally on a phone')
  await phone.screenshot({ path: resolve(screenshots, 'phone-address-once.png') })
  await phone.getByTestId('channel-webhook-address').getByRole('button', { name: 'Done' }).click()
  await phone.screenshot({ path: resolve(screenshots, 'phone-returning.png'), fullPage: true })

  assert.deepEqual(errors, [], 'the webhooks flow must not throw browser errors')
  console.log(`Channel webhooks passed. Screenshots: ${screenshots}`)
} catch (error) {
  console.error('Channel webhooks browser errors:', errors)
  console.error(admin.output())
  throw error
} finally {
  await browser.close()
  await stopProcess(admin)
}
