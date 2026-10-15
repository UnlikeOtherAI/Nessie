import assert from 'node:assert/strict'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { CommsConversationDetailSchema, CommsMessageListResponseSchema,
  CommsMessageSchema, CommsSenderDetailSchema } from '@nessie/schemas'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const id = (suffix) => `83000000-0000-4000-8000-${String(suffix).padStart(12, '0')}`
const CONVERSATION = id(1), AUTHOR = id(2), OTHER = id(3), ENDPOINT = id(4), IDENTITY = id(5), STREAM = id(6)
const snapshots = (unavailable) => {
  const name = (userId) => unavailable ? null : userId === AUTHOR ? 'Žofie Černá 🍵' : '李明'
  const message = (suffix, at, body, patch = {}) => CommsMessageSchema.parse({
    id: id(suffix), streamId: STREAM, kind: 'outbound', body, occurredAt: `2026-10-15T${at}Z`,
    authorKind: 'person', authorUserId: AUTHOR, authorLabel: name(AUTHOR), deliveryState: 'sent',
    replyDisposition: null, ...patch,
  })
  const earlier = message(10, '09:00:00', 'Earlier human message.')
  const olderOther = message(18, '08:50:00', 'Earlier other human message.', {
    authorUserId: OTHER, authorLabel: name(OTHER) })
  const olderNote = message(19, '08:48:00', 'Earlier internal note.', { kind: 'note', deliveryState: null })
  const latest = [message(11, '09:04:00', 'First human reply.'), message(12, '09:04:30', 'Second human reply.'),
    message(13, '09:05:00', 'Another human reply.', { authorUserId: OTHER, authorLabel: name(OTHER) }),
    message(14, '09:06:00', 'Internal note words.', { kind: 'note', authorUserId: OTHER,
      authorLabel: name(OTHER), deliveryState: null }),
    message(15, '09:07:00', 'Customer words.', { kind: 'inbound', authorKind: 'customer',
      authorUserId: null, authorLabel: 'Customer name', deliveryState: null }),
    message(16, '09:08:00', 'Provider words.', { authorKind: 'provider', authorUserId: null,
      authorLabel: 'Provider-owned label' }),
    message(17, '09:09:00', 'Product agent words.', { authorKind: 'agent', authorUserId: null, authorLabel: 'Juno' })]
  const detail = CommsConversationDetailSchema.parse({ conversation: {
    id: CONVERSATION, topic: 'Message identity fixture', state: 'needs_reply', endpointId: ENDPOINT, provider: 'email',
    customerLabel: 'Customer name', contactId: null, customerSeed: 'customer', pictureUrl: null,
    latestMessage: null, assignedUserId: null, assignedUserLabel: null, latestMessageAt: null,
    oldestNeedsReplyAt: null, resolutionOutcome: null, revision: 7, sendFenceRevision: 1,
    permissions: { canRead: true, canNote: true, canClaim: true, canAssign: true, canUpdateState: true,
      canReply: true, canManage: true },
    streams: [{ id: STREAM, endpointId: ENDPOINT, subject: 'Message identity fixture',
      customerAddress: 'customer@example.test', identityId: IDENTITY, provider: 'email' }], contact: null,
  }, messages: latest, nextMessagesCursor: 'older' })
  const history = CommsMessageListResponseSchema.parse({ messages: [olderNote, olderOther, earlier] })
  const sender = CommsSenderDetailSchema.parse({ identityId: IDENTITY, emailCount: 1,
    sources: [detail.conversation], messages: latest.map((entry) => ({ ...entry,
      conversationId: CONVERSATION })), nextCursor: 'older-sender', replyTargets: [], activities: [] })
  const senderHistory = CommsSenderDetailSchema.parse({ ...sender, nextCursor: undefined,
    messages: history.messages.map((entry) => ({ ...entry, conversationId: CONVERSATION })) })
  return { detail, history, sender, senderHistory }
}
// Validate fixture DTOs before starting any process, so protocol errors fail immediately.
snapshots(false); snapshots(true)
const evidenceRoot = resolve(homedir(), '.nessie/testing/admin-audit-20261014/comms-message-people')
await mkdir(evidenceRoot, { recursive: true })
const output = await mkdtemp(resolve(evidenceRoot, 'run-'))
console.log(`Evidence: ${output}`)
const server = await startAdmin({ reuseExisting: false })
let browser
const results = []
try {
  browser = await launchBrowser()
  assert((await fetch(ADMIN_URL).then((response) => response.text())).includes('@vite/client'))
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB',
      timezoneId: 'UTC', reducedMotion: 'reduce' })
    let page
    try {
      page = await context.newPage()
      const errors = [], reads = [], avatars = [], writes = [], unexpected = []
      let unavailable = false
      const heldHistory = []
      let holdHistory = false
      page.on('pageerror', (error) => errors.push(error.message))
      await context.route('**/api/**', async (route) => {
        const request = route.request(), url = new URL(request.url()), path = url.pathname
        const data = snapshots(unavailable)
        if (request.method() !== 'GET') writes.push({ path, body: request.postData() })
        if (path === `/api/comms/conversations/${CONVERSATION}`) {
          reads.push({ kind: 'detail', unavailable }); return route.fulfill({ json: { data: data.detail } })
        }
        if (path === `/api/comms/conversations/${CONVERSATION}/messages`) {
          assert.equal(url.searchParams.get('before'), 'older')
          reads.push({ kind: 'history', unavailable })
          if (holdHistory) { heldHistory.push(route); return }
          return route.fulfill({ json: { data: data.history } })
        }
        if (path === `/api/comms/conversations/${CONVERSATION}/sender`) {
          assert.equal(url.searchParams.get('identityId'), IDENTITY)
          const older = url.searchParams.get('before') === 'older-sender'
          reads.push({ kind: older ? 'sender-history' : 'sender', unavailable })
          return route.fulfill({ json: { data: older ? data.senderHistory : data.sender } })
        }
        if (path === `/api/users/${AUTHOR}/avatar` || path === `/api/users/${OTHER}/avatar`) {
          avatars.push({ path, unavailable })
          return route.fulfill({ contentType: 'image/svg+xml',
            body: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="teal"/></svg>' })
        }
        unexpected.push(path)
        return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'Unexpected fixture request' } } })
      })
      await page.goto(`${ADMIN_URL}/e2e/audit-remediation/index.html?mode=comms-message-people`,
        { waitUntil: 'domcontentloaded', timeout: 180_000 })
      const timeline = page.getByRole('region', { name: 'Conversation timeline' })
      const sender = page.getByRole('region', { name: 'Sender messages' })
      await timeline.getByRole('button', { name: 'Earlier messages', exact: true }).click()
      await timeline.getByText('Earlier human message.', { exact: true }).waitFor()
      await page.waitForFunction(() => document.querySelectorAll('[data-author-kind="person"] img').length === 6)
      assert.equal(await timeline.locator('[data-author-kind="person"]').count(), 3)
      assert.equal(await sender.locator('[data-author-kind="person"]').count(), 3)
      const namedSenderIds = await sender.locator('[data-sender-message-id]').evaluateAll((nodes) =>
        nodes.map((node) => node.getAttribute('data-sender-message-id')))
      for (const [label, region] of [['timeline', timeline], ['sender', sender]]) {
        await region.screenshot({ path: resolve(output, `${width}-named-${label}.png`), animations: 'disabled' })
      }
      const namedAvatarCount = avatars.length
      unavailable = true
      holdHistory = true
      await page.getByRole('button', { name: 'Refresh older history', exact: true }).click()
      await page.getByRole('button', { name: 'Read current authors and sender history', exact: true }).click()
      await page.getByRole('status', { name: 'Completed current reads' }).getByText('1', { exact: true }).waitFor()
      assert.equal(heldHistory.length, 1)
      assert.equal(await page.getByRole('status', { name: 'Completed history refreshes' }).innerText(), '0')
      assert.equal(await page.getByRole('status', { name: 'Named raw history projections' }).innerText(), '3')
      assert.equal(await page.getByRole('status', { name: 'Named raw sender projections' }).innerText(), '4')
      assert.equal(await page.getByRole('status', { name: 'Null raw sender projections' }).innerText(), '3')
      for (const region of [timeline, sender]) {
        assert.equal(await region.locator('img').count(), 0)
        assert(!(await region.innerText()).includes('Žofie Černá 🍵'))
        assert(!(await region.innerText()).includes('李明'))
        assert((await region.innerText()).includes('Unknown sender'))
        for (const body of ['Earlier human message.', 'First human reply.', 'Second human reply.',
          'Another human reply.', 'Internal note words.', 'Earlier other human message.', 'Earlier internal note.',
          'Customer words.', 'Provider words.', 'Product agent words.']) {
          await region.getByText(body, { exact: true }).waitFor()
        }
        await region.getByText('Juno', { exact: true }).waitFor()
        await region.getByText(/Sent from/).waitFor()
      }
      assert.equal(await timeline.locator('[data-author-kind="person"]').count(), 3)
      assert.equal(await sender.locator('[data-author-kind="person"]').count(), 5)
      const mixedSenderIds = await sender.locator('[data-sender-message-id]').evaluateAll((nodes) =>
        nodes.map((node) => node.getAttribute('data-sender-message-id')))
      assert(namedSenderIds.every((messageId) => mixedSenderIds.includes(messageId)))
      assert.equal(avatars.length, namedAvatarCount)
      assert.equal(avatars.some((entry) => entry.unavailable), false)
      for (const kind of ['detail', 'history', 'sender-history']) {
        assert(reads.some((entry) => entry.kind === kind && entry.unavailable))
      }
      assert.deepEqual(writes, []); assert.deepEqual(unexpected, []); assert.deepEqual(errors, [])
      assert.equal(await page.getByRole('alert').count(), 0)
      for (const [label, region] of [['timeline', timeline], ['sender', sender]]) {
        await region.screenshot({ path: resolve(output, `${width}-mixed-null-${label}.png`), animations: 'disabled' })
      }
      const actionCount = await page.locator('button[aria-haspopup="menu"]').count()
      holdHistory = false
      await heldHistory.shift().fulfill({ json: { data: snapshots(true).history } })
      await page.getByRole('status', { name: 'Completed history refreshes' }).getByText('1', { exact: true }).waitFor()
      await page.getByRole('button', { name: 'Refresh admitted authors', exact: true }).click()
      await page.getByRole('status', { name: 'Completed refreshes' }).getByText('1', { exact: true }).waitFor()
      assert.equal(await page.locator('button[aria-haspopup="menu"]').count(), actionCount)
      assert.equal(avatars.length, namedAvatarCount)
      assert.deepEqual(await sender.locator('[data-sender-message-id]').evaluateAll((nodes) =>
        nodes.map((node) => node.getAttribute('data-sender-message-id'))), mixedSenderIds)
      for (const [label, region] of [['timeline', timeline], ['sender', sender]]) {
        assert.equal(await region.locator('img').count(), 0)
        await region.screenshot({ path: resolve(output, `${width}-null-${label}.png`), animations: 'disabled' })
      }
      results.push({ width, reads, avatars, messageIds: mixedSenderIds, actionCount })
      console.log(`PASS ${width} named-to-null detail/history/sender`)
    } catch (error) {
      await page?.screenshot({ path: resolve(output, `${width}-failure.png`), fullPage: true }).catch(() => {})
      throw error
    } finally { await context.close() }
  }
  await writeFile(resolve(output, 'results.json'), JSON.stringify(results, null, 2))
  console.log(`${results.length} focused Clients message transitions passed`)
} finally {
  try { await browser?.close() }
  finally { await stopProcess(server) }
}
