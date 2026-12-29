import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { checkRecipientSearch } from './recipient-search.mjs'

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
  await checkRecipientSearch(browser, fixtureUrl, screenshots)
  await page.goto(`${fixtureUrl}?path=%2Fchannels`, {
    timeout: 120_000,
    waitUntil: 'domcontentloaded',
  })

  // Existing conversation: the fake server commits the message, then drops the
  // response. The composer must retry the same key, so the server returns one
  // accepted message rather than adding a duplicate.
  await page.getByRole('button', { name: 'Existing chat' }).click()
  await page.getByRole('heading', { name: 'Existing chat' }).waitFor()
  const existingEditor = page.locator('form.admin-compose [contenteditable="true"]').last()
  const phoneFontSizes = await existingEditor.evaluate((editor) => {
    const root = document.documentElement
    const initialSize = root.style.fontSize
    try {
      return ['14px', '16px', '18px'].map((size) => {
        root.style.fontSize = size
        return getComputedStyle(editor).fontSize
      })
    } finally {
      root.style.fontSize = initialSize
    }
  })
  assert.deepEqual(phoneFontSizes, ['16px', '16px', '18px'],
    'the composer starts at Safari’s focus-zoom threshold and follows larger text settings')
  await existingEditor.tap()
  assert.equal(await existingEditor.evaluate((editor) => document.activeElement === editor), true)
  // A persisted attempt is only a recovery option once delivery has actually
  // lost its outcome. Hold a healthy response beyond draft.flush and record
  // every rendered uncertainty notice, including transient paints.
  await page.evaluate(() => {
    const state = window.__composerRecoveryFixture.readState()
    state.nextMessageIsDeferred = true
    localStorage.setItem('nessie.e2e.composer-send-recovery', JSON.stringify(state))
    window.__sendStateFlash = false
    window.__sendStateObserver = new MutationObserver(() => {
      if ([...document.querySelectorAll('[role="alert"]')].some((node) =>
        node.textContent?.includes('We could not confirm whether this message was sent'))) {
        window.__sendStateFlash = true
      }
    })
    window.__sendStateObserver.observe(document.body, { childList: true, subtree: true, characterData: true })
  })
  await page.evaluate(() => {
    window.__composerRecoveryFixture.holdHistory()
    window.__composerRecoveryFixture.refreshHistory('fixture-existing-thread')
  })
  await page.waitForFunction(() => window.__composerRecoveryFixture.pendingHistoryCount() === 1)
  await existingEditor.fill('A healthy message with a delayed acknowledgement')
  await existingEditor.press('Enter')
  await page.waitForFunction(() => window.__composerRecoveryFixture.readState().messageRequests.length === 1)
  const healthyBody = (await fixtureState()).messageRequests[0].body
  const persistedAttempt = await page.evaluate(() => Object.values(localStorage)
    .map((value) => { try { return JSON.parse(value) } catch { return null } })
    .find((value) => value?.sendAttempt?.clientMessageId))
  assert.equal(persistedAttempt?.sendAttempt?.clientMessageId, healthyBody.clientMessageId,
    'the exact attempt is stored before the request starts')
  assert.equal(await page.getByRole('alert').filter({
    hasText: 'We could not confirm whether this message was sent',
  }).count(), 0)
  assert.equal(await page.getByRole('button', { name: 'Retry sending this message' }).count(), 0)
  await page.screenshot({ path: join(screenshots, 'healthy-in-flight-phone.png'), fullPage: true })
  await page.setViewportSize({ height: 800, width: 1280 })
  await page.screenshot({ path: join(screenshots, 'healthy-in-flight-desktop.png'), fullPage: true })
  await page.setViewportSize({ height: 844, width: 390 })
  await page.evaluate(() => {
    const feed = document.getElementById('fixture-feed')
    window.__messageDisappeared = false
    window.__messageObserver = new MutationObserver(() => {
      if (!feed.textContent.includes('A healthy message with a delayed acknowledgement')) {
        window.__messageDisappeared = true
      }
    })
    window.__messageObserver.observe(feed, { childList: true, subtree: true, characterData: true })
  })
  await page.evaluate(() => window.__composerRecoveryFixture.resolvePendingMessage())
  await page.waitForFunction(() => !Object.values(localStorage).some((value) => {
    try { return Boolean(JSON.parse(value)?.sendAttempt?.clientMessageId) } catch { return false }
  }))
  assert.equal(await page.evaluate(() => window.__sendStateFlash), false,
    'normal delivery must never paint an uncertain-outcome warning')
  await page.evaluate(() => window.__sendStateObserver.disconnect())
  await page.waitForFunction(() => window.__composerRecoveryFixture.pendingHistoryCount() >= 2)
  assert.equal(await page.locator('#fixture-feed').getByText(
    'A healthy message with a delayed acknowledgement', { exact: true }).count(), 1,
  'the acknowledged message stays visible while history is still loading')
  assert.equal(await page.getByTestId('optimistic-message').count(), 0)
  await page.screenshot({ path: join(screenshots, 'healthy-delivered-phone.png'), fullPage: true })
  await page.setViewportSize({ height: 800, width: 1280 })
  await page.screenshot({ path: join(screenshots, 'healthy-delivered-desktop.png'), fullPage: true })
  await page.setViewportSize({ height: 844, width: 390 })
  await page.evaluate(() => window.__composerRecoveryFixture.releaseHistory())
  await page.waitForTimeout(150)
  assert.equal(await page.evaluate(() => window.__messageDisappeared), false,
    'no render may lose the message between optimistic, acknowledgement and history')
  await page.evaluate(() => window.__messageObserver.disconnect())

  // Sending the same text again is a new attempt, even though it is already
  // present in the persisted feed. Hold both delivery and history to prove it.
  await page.evaluate(() => {
    const state = window.__composerRecoveryFixture.readState()
    state.nextMessageIsDeferred = true
    localStorage.setItem('nessie.e2e.composer-send-recovery', JSON.stringify(state))
    window.__composerRecoveryFixture.holdHistory()
  })
  await existingEditor.fill('A healthy message with a delayed acknowledgement')
  await existingEditor.press('Enter')
  await page.waitForFunction(() => window.__composerRecoveryFixture.readState().messageRequests.length === 2)
  await page.waitForTimeout(100)
  assert.equal(await page.getByTestId('optimistic-message').count(), 1,
    'an older message with identical text must not retire the new send')
  await page.evaluate(() => window.__composerRecoveryFixture.resolvePendingMessage())
  // The pending bubble is also an article. Wait for both the real second row
  // and an unlocked composer before replacing the fixture's server state.
  await page.waitForFunction(() => {
    const editor = document.querySelector('form.admin-compose [contenteditable="true"]')
    return document.querySelectorAll('#fixture-feed article').length === 2
      && !document.querySelector('#fixture-feed [data-testid="optimistic-message"]')
      && editor?.closest('[inert]') === null && editor.textContent === ''
  })
  assert.equal(await page.locator('#fixture-feed').getByText(
    'A healthy message with a delayed acknowledgement', { exact: true }).count(), 2)
  await page.evaluate(() => window.__composerRecoveryFixture.releaseHistory())
  await page.evaluate(() => localStorage.setItem('nessie.e2e.composer-send-recovery', JSON.stringify({
    acceptedCount: 0, acceptedMessages: {}, channelCreates: [], channelsByRecipients: {}, messageRequests: [],
  })))

  await page.route('**/api/v1/knowledge/uploads', (route) => route.fulfill({ status: 201, json: { data: {
    id: '80000000-0000-4000-8000-000000000001',
    organizationId: '10000000-0000-4000-8000-000000000001', hasThumbnail: false, filename: 'notes.txt', kind: 'file', mime: 'text/plain',
    sizeBytes: '9', createdAt: '2026-10-05T08:00:00.000Z',
  } } }))
  await existingEditor.fill('@Goal')
  await page.getByRole('button').filter({ hasText: 'Goal helper' }).click()
  await existingEditor.press('End')
  await existingEditor.pressSequentially(' Retry this existing conversation message')
  await page.locator('input[type="file"]').last().setInputFiles({
    name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('synthetic'),
  })
  await page.getByText('notes.txt', { exact: true }).waitFor()
  assert.equal(await page.getByLabel('Run credit cap (optional)', { exact: true }).count(), 0)
  await page.screenshot({ path: join(screenshots, 'set-goal-phone.png'), fullPage: true })
  await page.getByTestId('set-goal').click()
  await page.getByRole('alert').filter({ hasText: 'Retry the same message to check safely' }).waitFor()
  assert.equal(await page.getByRole('alert').count(), 1,
    'unknown delivery must not also show a generic definitive send failure')
  await page.setViewportSize({ height: 800, width: 1280 })
  await page.screenshot({ path: join(screenshots, 'existing-chat-unresolved-desktop.png'), fullPage: true })
  await page.setViewportSize({ height: 844, width: 390 })
  const existingFirst = (await fixtureState()).messageRequests[0]
  assert.ok(existingFirst?.body.clientMessageId)
  assert.match(existingFirst.body.content, /^Set a goal and continue until it is finished:/)
  assert.deepEqual(existingFirst.body.agentMentions, [{
    type: 'agent',
    agentId: '30000000-0000-4000-8000-000000000007',
    principalUserId: '30000000-0000-4000-8000-000000000008',
  }])
  assert.equal(existingFirst.body.creditBudgetIntent, undefined)
  assert.deepEqual(existingFirst.body.attachmentIds, ['80000000-0000-4000-8000-000000000001'])
  await page.goto(`${fixtureUrl}?path=%2Fexisting`, { waitUntil: 'domcontentloaded' })
  await page.getByRole('alert').filter({ hasText: 'Retry the same message to check safely' }).waitFor()
  assert.equal(await page.getByRole('alert').count(), 1)
  await page.getByText('notes.txt', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Retry sending this message' }).click()
  await page.waitForFunction(() =>
    window.__composerRecoveryFixture.readState().messageRequests.length === 2)
  const existingState = await fixtureState()
  assert.equal(existingState.messageRequests.length, 2)
  assert.deepEqual(existingState.messageRequests[1]?.body, existingFirst.body)
  assert.equal(existingState.acceptedCount, 1)
  await page.screenshot({ path: join(screenshots, 'existing-chat-recovered-phone.png'), fullPage: true })

  // The oversized paste never entered the editor. Only the file is being posted.
  const retrySend = page.getByRole('button', { name: 'Retry sending this message' })
  await retrySend.waitFor({ state: 'hidden' })
  await page.route('**/api/v1/knowledge/uploads', (route) => route.fulfill({ status: 201, json: { data: {
    id: '80000000-0000-4000-8000-000000000002',
    organizationId: '10000000-0000-4000-8000-000000000001', hasThumbnail: false,
    filename: 'pasted-text.txt', kind: 'file', mime: 'text/plain',
    sizeBytes: '12000', createdAt: '2026-10-05T08:00:00.000Z',
  } } }), { times: 1 })
  const unsent = 'Finish writing this after sending the file'
  await existingEditor.fill(unsent)
  const pasteLongText = (value = 'paste '.repeat(2000)) => existingEditor.evaluate((editor, text) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', text)
    editor.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }))
  }, value)
  const sendFile = page.getByRole('button', { name: 'Send as file', exact: true })
  let finishUpload
  const delayedUpload = new Promise(resolve => { finishUpload = resolve })
  const cancelledFileId = '80000000-0000-4000-8000-000000000003'
  await page.route('**/api/v1/knowledge/uploads', async route => {
    await delayedUpload
    await route.fulfill({ status: 201, json: { data: {
      id: cancelledFileId, organizationId: '10000000-0000-4000-8000-000000000001', hasThumbnail: false,
      filename: 'pasted-text.txt', kind: 'file', mime: 'text/plain',
      sizeBytes: '12000', createdAt: '2026-10-05T08:00:00.000Z',
    } } })
  }, { times: 1 })
  await pasteLongText()
  const uploading = page.waitForRequest('**/api/v1/knowledge/uploads')
  await sendFile.click()
  await uploading
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await pasteLongText()
  await sendFile.waitFor()
  finishUpload()
  await page.waitForFunction(id => window.__composerRecoveryFixture.discarded.includes('/api/attachments/' + id),
    cancelledFileId)
  assert.equal((await fixtureState()).messageRequests.length, 2)
  assert.equal((await existingEditor.innerText()).trim(), unsent)
  await page.route('**/api/v1/knowledge/uploads', route => route.fulfill({ status: 503 }), { times: 1 })
  await sendFile.click()
  await page.getByRole('dialog').getByText('Upload failed', { exact: true }).waitFor()
  await sendFile.click()
  await retrySend.waitFor()
  await page.reload({ waitUntil: 'domcontentloaded' })
  await retrySend.click()
  await retrySend.waitFor({ state: 'hidden' })
  await existingEditor.waitFor()
  assert.equal((await existingEditor.innerText()).trim(), unsent)
  const afterFile = await fixtureState()
  assert.equal(afterFile.acceptedCount, 2)
  const filePost = afterFile.messageRequests[2].body
  assert.equal(filePost.content, 'Shared file: pasted-text.txt')
  assert.deepEqual(filePost.attachmentIds, ['80000000-0000-4000-8000-000000000002'])
  assert.deepEqual(afterFile.messageRequests[3].body, filePost)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await existingEditor.filter({ hasText: unsent }).waitFor()
  assert.equal(await retrySend.count(), 0, 'the unsent text survives without a pending file')

  // Four units of space leave room for "abc" but cannot split the emoji.
  const limit = await page.evaluate(() => window.__composerRecoveryFixture.messageLimit)
  const prefix = 'x'.repeat(limit - 4)
  const dialog = page.getByRole('dialog')
  await existingEditor.fill(prefix)
  await pasteLongText('abc🙂tail')
  await dialog.getByRole('button', { name: 'Insert first 3 characters', exact: true }).click()
  assert.equal(await existingEditor.innerText(), prefix + 'abc')
  const longDraft = 'y'.repeat(limit + 5)
  const insertFirst = dialog.getByRole('button', { name: /^Insert first / })
  await existingEditor.fill(longDraft)
  await existingEditor.press('Enter')
  await insertFirst.click()
  assert.equal(await existingEditor.innerText(), longDraft.slice(0, limit))
  await page.reload({ waitUntil: 'domcontentloaded' })
  await existingEditor.filter({ hasText: longDraft.slice(0, limit) }).waitFor()
  assert.equal(await existingEditor.innerText(), longDraft.slice(0, limit))
  assert.equal((await fixtureState()).messageRequests.length, 4)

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
  await page.goto(`${fixtureUrl}?path=%2Fchannels&failStart=1`, { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'New message' }).click()
  await page.getByRole('heading', { name: 'New message' }).waitFor()
  const recipient = page.getByRole('textbox', { name: 'To' })
  const composeEditor = page.locator('form.admin-compose [contenteditable="true"]').last()
  const missingRecipient = page.getByRole('alert').filter({ hasText: 'Choose at least one recipient.' })
  let unexpectedUploads = 0
  const blockUpload = route => {
    unexpectedUploads++
    return route.abort()
  }
  await page.route('**/api/v1/knowledge/uploads', blockUpload)
  await composeEditor.fill(longDraft)
  await composeEditor.press('Enter')
  await insertFirst.waitFor()
  assert.equal(await sendFile.count(), 0)
  assert.equal(await missingRecipient.count(), 0)
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  assert.equal(await composeEditor.innerText(), longDraft)
  await composeEditor.press('Enter')
  await insertFirst.click()
  assert.equal(await composeEditor.innerText(), longDraft.slice(0, limit))
  await composeEditor.press('Enter')
  await missingRecipient.waitFor()
  assert.equal(await composeEditor.innerText(), longDraft.slice(0, limit))
  assert.equal(unexpectedUploads, 0)
  await page.unroute('**/api/v1/knowledge/uploads', blockUpload)
  assert.equal((await fixtureState()).channelCreates.length, 0, 'trim before creating the conversation')
  assert.equal((await fixtureState()).messageRequests.length, 0)
  await composeEditor.fill('A first message that must not be duplicated')
  const removeTaylor = page.getByRole('button', { name: 'Remove Taylor Example', exact: true })
  for (const attempt of [1, 2]) {
    await composeEditor.press('Enter')
    await missingRecipient.waitFor()
    await recipient.fill('Taylor')
    await page.getByRole('button', { name: /Taylor Example/ }).click()
    await removeTaylor.waitFor()
    await missingRecipient.waitFor({ state: 'hidden' })
    assert.equal((await composeEditor.innerText()).trim(), 'A first message that must not be duplicated')
    assert.equal((await fixtureState()).channelCreates.length, 0)
    assert.equal((await fixtureState()).messageRequests.length, 0)
    if (attempt === 1) await removeTaylor.click()
  }
  await composeEditor.press('Enter')
  const startError = page.getByRole('alert').filter({ hasText: 'Could not start chat.' })
  await startError.waitFor()
  assert.equal((await fixtureState()).channelCreates.length, 1)
  assert.equal((await fixtureState()).messageRequests.length, 0)
  assert.equal(await removeTaylor.isEnabled(), true, 'a failed room lookup cannot lock the address')
  assert.equal(await page.getByRole('button', { name: 'Retry sending this message' }).count(), 0)
  await removeTaylor.click()
  await startError.waitFor({ state: 'detached' })
  await recipient.fill('Taylor')
  await page.getByRole('button', { name: /Taylor Example/ }).click()
  await removeTaylor.waitFor()
  await composeEditor.fill('Still editable')
  await composeEditor.fill('A first message that must not be duplicated')
  await page.getByRole('button', { name: 'Back to Channels' }).click()
  await page.getByRole('heading', { name: 'Channels' }).waitFor()
  await page.getByRole('button', { name: 'New message' }).click()
  await page.getByRole('heading', { name: 'New message' }).waitFor()
  await page.getByText('Taylor Example', { exact: true }).waitFor()
  const restoredEditor = page.locator('form.admin-compose [contenteditable="true"]').last()
  await restoredEditor.waitFor()
  assert.equal((await restoredEditor.innerText()).trim(), 'A first message that must not be duplicated')

  // A draft can outlive a recipient. Neither a failed read nor an inactive chip is a new address.
  await page.goto(`${fixtureUrl}?directory=inactive`)
  await page.getByText('Conversation unavailable', { exact: true }).waitFor()
  await restoredEditor.press('Enter')
  assert.equal((await fixtureState()).channelCreates.length, 1)
  for (const source of ['people', 'agents']) {
    await page.goto(`${fixtureUrl}?directory=${source}`)
    const label = source === 'people' ? 'People could not be loaded.' : 'Agents could not be loaded.'
    await page.getByText(label).waitFor()
    if (source === 'people') {
      await restoredEditor.press('Enter')
      assert.equal((await fixtureState()).channelCreates.length, 1)
    }
    await page.getByRole('button', { name: 'Retry', exact: true }).click()
    await page.getByText(label).waitFor({ state: 'hidden' })
    await removeTaylor.waitFor()
    assert.equal((await restoredEditor.innerText()).trim(), 'A first message that must not be duplicated')
    assert.equal((await fixtureState()).messageRequests.length, 0)
  }
  await page.evaluate(() => {
    const state = window.__composerRecoveryFixture.readState()
    state.nextMessageIsDeferred = true
    localStorage.setItem('nessie.e2e.composer-send-recovery', JSON.stringify(state))
  })
  await page.locator('input[type="file"]').last().setInputFiles({
    name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('synthetic'),
  })
  await page.getByText('notes.txt', { exact: true }).waitFor()
  assert.equal(await page.getByLabel('Run credit cap (optional)', { exact: true }).count(), 0)
  await restoredEditor.press('Enter')
  await page.waitForFunction(() => window.__composerRecoveryFixture.readState().messageRequests.length === 1)
  assert.equal(await removeTaylor.isDisabled(), true, 'the address is locked while sending')
  await page.getByRole('button', { name: 'Back to Channels' }).click()
  await page.getByRole('heading', { name: 'Channels' }).waitFor()
  await page.evaluate(() => window.__composerRecoveryFixture.resolvePendingMessage())
  await page.waitForTimeout(150)
  assert.equal(await page.getByRole('heading', { name: 'Channels' }).count(), 1,
    'an old acknowledgement must not navigate away from the page the person chose')

  await page.getByRole('button', { name: 'New message' }).click()
  await page.getByRole('heading', { name: 'New message' }).waitFor()
  await page.getByRole('alert').filter({ hasText: 'Retry the same message to check safely' }).waitFor()
  assert.equal(await page.getByRole('alert').count(), 1,
    'a restored new-message attempt has one truthful recovery notice')
  assert.equal(await removeTaylor.isDisabled(), true, 'a reopened retry keeps the original recipient')
  assert.equal(await recipient.isDisabled(), true, 'another recipient cannot be added to an unresolved send')
  await page.screenshot({ path: join(screenshots, 'new-chat-unresolved-phone.png'), fullPage: true })
  const newFirst = (await fixtureState()).messageRequests[0]
  assert.ok(newFirst?.body.clientMessageId)
  assert.equal(newFirst.body.creditBudgetIntent, undefined)
  assert.deepEqual(newFirst.body.attachmentIds, ['80000000-0000-4000-8000-000000000001'])
  await page.getByText('notes.txt', { exact: true }).waitFor()
  await page.evaluate(() => window.__composerRecoveryFixture.holdHistory())
  await page.getByRole('button', { name: 'Retry sending this message' }).click()
  await page.getByRole('heading', { name: 'Message delivered' }).waitFor()
  assert.equal(await page.locator('#fixture-feed').getByText(
    'A first message that must not be duplicated', { exact: true }).count(), 1,
  'new-conversation navigation arrives with the accepted message before history resolves')
  const newState = await fixtureState()
  assert.equal(newState.channelCreates.length, 2, 'one failed lookup, one success, no lookup on message retry')
  for (const address of newState.channelCreates) {
    assert.deepEqual(address, { agentIds: [], userIds: ['fixture-recipient'] })
  }
  assert.equal(newState.messageRequests.length, 2)
  assert.deepEqual(newState.messageRequests[1]?.body, newFirst.body)
  assert.equal(newState.messageRequests[0]?.path, newState.messageRequests[1]?.path)
  assert.equal(newState.acceptedCount, 1)
  assert.deepEqual(errors, [])

  await page.screenshot({ path: join(screenshots, 'new-chat-delivered-phone.png'), fullPage: true })
  await page.evaluate(() => window.__composerRecoveryFixture.releaseHistory())
  console.log(`Composer recovery browser checks passed. Screenshots: ${screenshots}`)
} catch (error) {
  await page?.screenshot({ path: join(screenshots, 'failure.png'), fullPage: true })
  console.error(await page?.locator('#fixture-feed').innerText().catch(() => 'no feed'))
  console.error('Composer recovery browser errors:', errors)
  console.error(admin.output())
  throw error
} finally {
  await browser?.close()
  await stopProcess(admin)
}
