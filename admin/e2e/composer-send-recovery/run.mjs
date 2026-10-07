import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const evidenceRoot = process.env.NESSIE_COMPOSER_RECOVERY_ARTIFACTS_DIR
  ?? '/private/tmp/nessie-composer-send-recovery'
const screenshots = resolve(evidenceRoot, new Date().toISOString().replaceAll(':', '-'))
const fixtureUrl = `${ADMIN_URL}/e2e/composer-send-recovery/index.html`
const admin = await startAdmin({ reuseExisting: false })
let browser
let page
const errors = []

const fixtureState = async () => page.evaluate(() =>
  window.__composerRecoveryFixture.readState())

try {
  browser = await launchBrowser()
  page = await browser.newPage({
    deviceScaleFactor: 2,
    hasTouch: true,
    viewport: { height: 844, width: 390 },
  })
  page.on('pageerror', (error) => errors.push(String(error)))
  await mkdir(screenshots, { recursive: true })
  await page.goto(`${fixtureUrl}?path=%2Fchannels`, {
    timeout: 120_000,
    waitUntil: 'domcontentloaded',
  })

  // Existing conversation: the fake server commits the message, then drops the
  // response. The composer must retry the same key, so the server returns one
  // accepted message rather than adding a duplicate.
  await page.getByRole('button', { name: 'Existing chat' }).click()
  await page.getByRole('heading', { name: 'Existing chat' }).waitFor()
  await page.route('**/api/uploads', (route) => route.fulfill({ status: 201, json: { data: {
    id: 'fixture-upload', filename: 'notes.txt', kind: 'file', mime: 'text/plain',
    sizeBytes: '9', createdAt: '2026-10-05T08:00:00.000Z',
  } } }))
  const existingEditor = page.locator('form.admin-compose [contenteditable="true"]').last()
  await existingEditor.fill('@Goal')
  await page.getByRole('button').filter({ hasText: 'Goal helper' }).click()
  await existingEditor.press('End')
  await existingEditor.pressSequentially(' Retry this existing conversation message')
  await page.locator('input[type="file"]').last().setInputFiles({
    name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('synthetic'),
  })
  await page.getByText('notes.txt', { exact: true }).waitFor()
  await page.getByLabel('Run credit cap (optional)', { exact: true }).fill('25.125')
  await page.screenshot({ path: join(screenshots, 'set-goal-phone.png'), fullPage: true })
  await page.getByTestId('set-goal').click()
  await page.getByRole('alert').filter({ hasText: 'Retry the same message to check safely' }).waitFor()
  const existingFirst = (await fixtureState()).messageRequests[0]
  assert.ok(existingFirst?.body.clientMessageId)
  assert.match(existingFirst.body.content, /^Set a goal and continue until it is finished:/)
  assert.deepEqual(existingFirst.body.agentMentions, [{
    type: 'agent',
    agentId: '30000000-0000-4000-8000-000000000007',
    principalUserId: '30000000-0000-4000-8000-000000000008',
  }])
  assert.deepEqual(existingFirst.body.creditBudgetIntent, { limitCredits: '25.125' })
  assert.deepEqual(existingFirst.body.attachmentIds, ['fixture-upload'])
  await page.goto(`${fixtureUrl}?path=%2Fexisting`, { waitUntil: 'domcontentloaded' })
  await page.getByRole('alert').filter({ hasText: 'Retry the same message to check safely' }).waitFor()
  await page.getByText('notes.txt', { exact: true }).waitFor()
  assert.equal(await page.getByLabel('Run credit cap (optional)', { exact: true }).inputValue(), '25.125')
  assert.equal(await page.getByLabel('Run credit cap (optional)', { exact: true }).isDisabled(), true)
  await page.getByRole('button', { name: 'Retry sending this message' }).click()
  await page.waitForFunction(() =>
    window.__composerRecoveryFixture.readState().messageRequests.length === 2)
  const existingState = await fixtureState()
  assert.equal(existingState.messageRequests.length, 2)
  assert.deepEqual(existingState.messageRequests[1]?.body, existingFirst.body)
  assert.equal(existingState.acceptedCount, 1)
  await page.screenshot({ path: join(screenshots, 'existing-chat-recovered-phone.png'), fullPage: true })

  // New conversation: selected recipient and text survive leaving and
  // reopening the route. A later accepted-but-unanswered request remains
  // bound to that recipient set, channel and message key after navigation.
  await page.evaluate(() => localStorage.setItem('nessie.e2e.composer-send-recovery', JSON.stringify({
    acceptedCount: 0,
    acceptedMessages: {},
    channelCreates: [],
    channelsByRecipients: {},
    messageRequests: [],
  })))
  await page.goto(`${fixtureUrl}?path=%2Fchannels`, { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'New message' }).click()
  await page.getByRole('heading', { name: 'New message' }).waitFor()
  const recipient = page.getByRole('textbox', { name: 'To' })
  await recipient.fill('Taylor')
  await page.getByRole('button', { name: /Taylor Example/ }).click()
  const composeEditor = page.locator('form.admin-compose [contenteditable="true"]').last()
  await composeEditor.fill('A first message that must not be duplicated')
  await page.getByRole('button', { name: 'Back to Channels' }).click()
  await page.getByRole('heading', { name: 'Channels' }).waitFor()
  await page.getByRole('button', { name: 'New message' }).click()
  await page.getByRole('heading', { name: 'New message' }).waitFor()
  await page.getByText('Taylor Example', { exact: true }).waitFor()
  const restoredEditor = page.locator('form.admin-compose [contenteditable="true"]').last()
  await restoredEditor.waitFor()
  assert.equal((await restoredEditor.innerText()).trim(), 'A first message that must not be duplicated')

  await page.evaluate(() => {
    const state = window.__composerRecoveryFixture.readState()
    state.nextMessageIsDeferred = true
    localStorage.setItem('nessie.e2e.composer-send-recovery', JSON.stringify(state))
  })
  await page.getByLabel('Run credit cap (optional)', { exact: true }).fill('15.25')
  await page.locator('input[type="file"]').last().setInputFiles({
    name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('synthetic'),
  })
  await page.getByText('notes.txt', { exact: true }).waitFor()
  await restoredEditor.press('Enter')
  await page.waitForFunction(() => window.__composerRecoveryFixture.readState().messageRequests.length === 1)
  await page.getByRole('button', { name: 'Back to Channels' }).click()
  await page.getByRole('heading', { name: 'Channels' }).waitFor()
  await page.evaluate(() => window.__composerRecoveryFixture.resolvePendingMessage())
  await page.waitForTimeout(150)
  assert.equal(await page.getByRole('heading', { name: 'Channels' }).count(), 1,
    'an old acknowledgement must not navigate away from the page the person chose')

  await page.getByRole('button', { name: 'New message' }).click()
  await page.getByRole('heading', { name: 'New message' }).waitFor()
  await page.getByRole('alert').filter({ hasText: 'Retry the same message to check safely' }).waitFor()
  await page.screenshot({ path: join(screenshots, 'new-chat-unresolved-phone.png'), fullPage: true })
  const newFirst = (await fixtureState()).messageRequests[0]
  assert.ok(newFirst?.body.clientMessageId)
  assert.deepEqual(newFirst.body.creditBudgetIntent, { limitCredits: '15.25' })
  assert.deepEqual(newFirst.body.attachmentIds, ['fixture-upload'])
  await page.getByText('notes.txt', { exact: true }).waitFor()
  const restoredCap = page.getByLabel('Run credit cap (optional)', { exact: true })
  assert.equal(await restoredCap.inputValue(), '15.25')
  assert.equal(await restoredCap.isDisabled(), true)
  await page.getByRole('button', { name: 'Retry sending this message' }).click()
  await page.getByRole('heading', { name: 'Message delivered' }).waitFor()
  const newState = await fixtureState()
  assert.equal(newState.channelCreates.length, 1, 'the same recipient set must resolve to the saved channel')
  assert.deepEqual(newState.channelCreates[0], { agentIds: [], userIds: ['fixture-recipient'] })
  assert.equal(newState.messageRequests.length, 2)
  assert.deepEqual(newState.messageRequests[1]?.body, newFirst.body)
  assert.equal(newState.messageRequests[0]?.path, newState.messageRequests[1]?.path)
  assert.equal(newState.acceptedCount, 1)
  assert.deepEqual(errors, [])

  await page.screenshot({ path: join(screenshots, 'new-chat-delivered-phone.png'), fullPage: true })
  console.log(`Composer recovery browser checks passed. Screenshots: ${screenshots}`)
} catch (error) {
  console.error('Composer recovery browser errors:', errors)
  console.error(admin.output())
  throw error
} finally {
  await browser?.close()
  await stopProcess(admin)
}
