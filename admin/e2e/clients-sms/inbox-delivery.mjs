import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'
import { CommsConversationDetailSchema } from '@nessie/schemas'
import { resolveDevPorts } from '../../../scripts/dev-ports.mjs'
import { verifyPersonalSmsInbox } from './personal-inbox.mjs'

// Real Admin routes with controlled provider projections. API/database authority is
// verified separately by test:sms-inbox. All text here is synthetic, never an OTP.
const ports = resolveDevPorts()
const origin = `http://127.0.0.1:${ports.admin}`
const phase = process.env.SMS_INBOX_PHASE ?? 'after'
const artifacts = process.env.SMS_SHOTS_DIR
assert.ok(artifacts, 'Set SMS_SHOTS_DIR outside the checkout')
await mkdir(artifacts, { recursive: true })
const baseId = 'a1111111-1111-4111-8111-111111111111'
const endpointId = 'a2222222-2222-4222-8222-222222222222'
const senders = new Map([
  ['a1111111-1111-4111-8111-111111111112', 'Apple'],
  ['a1111111-1111-4111-8111-111111111113', '12345'],
])
const timestamp = '2026-10-26T12:00:00.000Z'
const text = 'Synthetic incoming message for delivery verification.'
const automation = { state: 'off', agent: null, mode: null, detail: null, activity: null, canResume: false }
const summary = (template, id, from) => ({ ...template, id, topic: from, customerLabel: from,
  customerSeed: from, contactId: null, pictureUrl: null, assignedUserId: null, assignedUserLabel: null,
  state: 'needs_reply', latestMessageAt: timestamp, oldestNeedsReplyAt: timestamp, unreadCount: 1,
  lifecycle: null, latestDelivery: null, automation,
  latestMessage: { kind: 'inbound', preview: text, occurredAt: timestamp, attachment: null },
})
const errors = []
let lastPage
const browser = withShellBoot(await chromium.launch({ headless: true,
  executablePath: process.env.CHROMIUM_PATH || undefined }))
try {
  for (const width of (process.argv.includes('--personal-only') ? [] : [1280, 390])) {
    const context = await browser.newContext({ locale: 'en-GB', viewport: { width, height: width === 390 ? 844 : 900 } })
    await context.addInitScript(() => localStorage.setItem('nessie.admin.token', 'sms-inbox-browser-fixture'))
    const page = await context.newPage()
    lastPage = page
    page.setDefaultTimeout(45000)
    page.setDefaultNavigationTimeout(180000)
    page.on('pageerror', error => errors.push(error.message))
    await page.routeWebSocket('**/api/activity*', socket => socket.onMessage(raw => {
      const frame = JSON.parse(String(raw))
      if (frame.type === 'subscribe' || frame.type === 'set_subscriptions') socket.send(JSON.stringify({
        type: 'subscribed', scopes: frame.scopes, snapshot: { agents: [] },
      }))
    }))
    await page.route('**/api/comms/conversations**', async route => {
      const url = new URL(route.request().url())
      if (url.pathname === '/api/comms/conversations/counts') {
        const response = await route.fetch()
        const body = await response.json()
        if (phase === 'after') { body.data.all += 2; body.data.unassigned += 2 }
        return route.fulfill({ response, json: body })
      }
      if (url.pathname === '/api/comms/conversations') {
        const response = await route.fetch()
        const body = await response.json()
        const ordinary = body.data.conversations.find(row => row.provider === 'sms')
        assert.ok(ordinary)
        body.data.conversations = [ordinary, ...(phase === 'after' ? [...senders].map(([id, from]) =>
          summary(ordinary, id, from)) : [])]
        return route.fulfill({ response, json: body })
      }
      const id = url.pathname.split('/')[4]
      if (!senders.has(id)) return route.continue()
      if (phase === 'before') return route.fulfill({ status: 404, json: {
        error: { code: 'NOT_FOUND', message: 'Conversation not found' },
      } })
      const response = await route.fetch({ url: route.request().url().replace(id, baseId), timeout: 10000 })
      const body = await response.json()
      if (!body.data?.conversation) return route.fulfill({ response, json: body })
      const from = senders.get(id)
      const conversation = body.data.conversation
      body.data.conversation = { ...summary(conversation, id, from),
        permissions: { ...conversation.permissions, canReply: false }, contact: null,
        streams: conversation.streams.map(stream => ({ ...stream, customerAddress: from,
          customerDisplayName: null, identityId: null, subject: from })),
      }
      body.data.messages = [{ ...body.data.messages.find(message => message.kind === 'inbound'),
        id: 'cccccccc-cccc-4ccc-8ccc-000000000010', kind: 'inbound', body: text,
        occurredAt: timestamp, authorLabel: from, authorUserId: null, authorKind: 'customer',
        replyDisposition: 'needs_reply', deliveryState: null, attachments: [],
      }]
      delete body.data.nextMessagesCursor
      CommsConversationDetailSchema.parse(body.data)
      return route.fulfill({ response, json: body })
    })
    const shot = async name => {
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'No horizontal overflow')
      await page.screenshot({ path: join(artifacts, `${name}-${phase}-${width}.png`), animations: 'disabled', fullPage: true })
    }
    await page.goto(origin + `/comms/inbox?view=all&endpoint=${endpointId}`, { waitUntil: 'domcontentloaded' })
    await page.locator('.comms-queue-row').first().waitFor()
    await shot('team-inbox')
    for (const [id, from] of senders) {
      if (phase === 'after') {
        const row = page.locator(`a[href^="/comms/conversations/${id}"]`).first()
        await row.click()
        await page.locator('[data-author-kind="customer"]').getByText(text, { exact: true }).waitFor()
        assert.equal(await page.getByRole('button', { name: 'Send reply', exact: true }).count(), 0)
      } else {
        assert.equal(await page.locator(`a[href^="/comms/conversations/${id}"]`).count(), 0)
        await page.goto(origin + `/comms/conversations/${id}`)
        await page.getByText('Conversation could not be loaded.', { exact: false }).first().waitFor()
      }
      await shot(from === 'Apple' ? 'branded-reader' : 'short-code-reader')
      await page.goto(origin + `/comms/inbox?view=all&endpoint=${endpointId}`)
      await page.locator('.comms-queue-row').first().waitFor()
    }
    await context.close()
  }
  await verifyPersonalSmsInbox({ browser, origin, artifacts, phase })
  assert.deepEqual(errors, [])
  await writeFile(join(artifacts, `inbox-${phase}-result.json`), JSON.stringify({ phase, widths: [1280, 390],
    states: [...(process.argv.includes('--personal-only') ? [] : ['team-inbox', 'branded-reader', 'short-code-reader']),
      'personal-conversations', ...(phase === 'after' ? ['personal-reader'] : [])], errors }, null, 2))
  console.log(`SMS inbox ${phase}: desktop and phone journeys passed`)
} catch (error) {
  if (lastPage && !lastPage.isClosed()) {
    await lastPage.screenshot({ path: join(artifacts, `failure-${phase}.png`), fullPage: true })
    console.error((await lastPage.locator('body').innerText()).slice(0,1600))
  }
  throw error
} finally { await browser.close() }
