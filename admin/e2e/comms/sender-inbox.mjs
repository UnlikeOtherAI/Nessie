#!/usr/bin/env node
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { createCommsFixtures } from './fixtures.mjs'
import { createCommsPage } from './page.mjs'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'

const shots = process.env.COMMS_SHOTS_DIR || join(homedir(), '.nessie', 'testing', 'sender-inbox')
const json = (route, data) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data }) })
const capture = async (fixture, path) => {
  let result
  await fixture.respond({ fulfill: (response) => { result = JSON.parse(response.body).data } }, {
    url: () => `http://fixture${path}`, method: () => 'GET', postData: () => null,
  })
  return result
}
const senderFixture = async (count = 12) => {
  const fixture = createCommsFixtures()
  const { ids } = fixture
  const original = await capture(fixture, `/api/v1/comms/conversations/${ids.conversation}`)
  const me = await capture(fixture, '/api/auth/me')
  const source = original.conversation
  const messages = Array.from({ length: count }, (_, index) => ({
    ...original.messages.at(-1), id: `bbbbbbbb-bbbb-4bbb-8bbb-${String(index + 1).padStart(12, '0')}`,
    conversationId: ids.conversation, occurredAt: new Date(Date.UTC(2026, 9, 10, 10, index)).toISOString(),
    body: `Email ${index + 1}: Please look into our launch questions.\n` + 'Here are the details of this request.\n'.repeat(6),
  }))
  const threadId = fixture.shell.ids.thread
  const threadIds = [threadId, ...Array.from({ length: 14 }, (_, index) =>
    `eeeeeeee-eeee-4eee-8eee-${String(index + 1).padStart(12, '0')}`)]
  const readThreads = new Set()
  const batches = []
  const threadStreams = []
  let agentReply = false
  let activity = false
  let liveMessages = messages.slice(2)
  let arrival = 0
  let loseResponse = false
  let rejectRetry = false
  const requests = []
  const respond = async (route, request) => {
    const url = new URL(request.url())
    if (url.pathname === '/api/auth/me' || url.pathname === '/api/auth/me/preferences') return json(route, { ...me, user: { ...me.user,
      preferences: { ...me.user.preferences, pushEnabled: false } } })
    if (url.pathname.startsWith('/api/v1/messaging/threads/') && url.pathname.endsWith('/stream')) threadStreams.push(url.pathname)
    if (url.pathname === '/api/v1/comms/conversations') return json(route, { conversations: [{
      ...source, senderIdentityId: ids.identity, conversationCount: 3, endpointCount: 1,
      latestMessage: { kind: 'inbound', preview: messages.at(-1).body.slice(0, 120), occurredAt: messages.at(-1).occurredAt },
    }] })
    if (url.pathname === `/api/v1/comms/conversations/${ids.conversation}/sender`) return json(route, {
      identityId: ids.identity, emailCount: messages.length + arrival, sources: [source],
      messages: url.searchParams.has('before') ? messages.slice(0, 2) : liveMessages,
      ...(url.searchParams.has('before') ? {} : { nextCursor: 'earlier-emails' }),
      replyTargets: [{ endpointId: ids.endpoint, agent: { id: '77777777-7777-4777-8777-777777777777', name: 'Support' } }],
      activities: activity ? threadIds.map((id) => ({ threadId: id, channelId: fixture.shell.ids.channel })) : [],
    })
    if (url.pathname.endsWith('/sender/request') && request.method() === 'POST') {
      requests.push(JSON.parse(request.postData()))
      if (rejectRetry) {
        rejectRetry = false
        return route.fulfill({ status: 429, contentType: 'application/json',
          body: JSON.stringify({ error: { code: 'RATE_LIMITED', message: 'Please retry later.' } }) })
      }
      activity = true
      fixture.shell.showClientsApproval()
      if (loseResponse) { loseResponse = false; return route.abort('failed') }
      return json(route, { threadId, messageId: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1' })
    }
    if (url.pathname.startsWith('/api/v1/comms/approvals/') && url.pathname.endsWith('/draft')) {
      const draft = await capture(fixture.shell, url.pathname)
      return json(route, { ...draft, mailboxAddress: 'support@example.com', to: ['casey@acme.example'], cc: [], bcc: [],
        subject: 'Re: Launch questions', text: 'Here is the combined answer to your three questions.',
        replyReference: { occurredAt: messages[0].occurredAt, coveredCount: 3 },
        coveredEmails: messages.slice(0, 3).map((message, index) => ({ id: message.id,
          conversationId: message.conversationId, subject: `Launch question ${index + 1}`,
          occurredAt: message.occurredAt, replyTarget: index === 0 })) })
    }
    if (url.pathname === `/api/v1/comms/conversations/${ids.conversation}/sender/activity`) {
      assert.equal(url.searchParams.get('identityId'), ids.identity)
      const group = url.searchParams.get('threadIds').split(',')
      assert(group.every(id => threadIds.includes(id)))
      batches.push(group)
      const pages = []
      for (const id of group) {
        readThreads.add(id)
        const history = id === threadId ? await capture(fixture, `/api/v1/messaging/threads/${id}/messages`) : []
        const rows = history.map(row => ({ ...row, createdAt: '2026-10-10T13:00:00.000Z' }))
        if (agentReply && id === threadId) rows.push({ ...rows.at(-1), id: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd9',
          metadata: {}, content: 'Prepared answer after investigation.', role: 'assistant',
          createdAt: '2026-10-10T13:01:00.000Z' })
        pages.push({ threadId: id, page: { data: rows, meta: { hasMore: false, nextCursor: null, prevCursor: null } } })
      }
      return json(route, { pages })
    }
    return fixture.respond(route, request)
  }
  return { ...fixture, respond, messages, requests, readThreads, threadStreams, batches,
    addAgentReply: () => { agentReply = true }, loseNextReplyResponse: () => { loseResponse = true },
    rejectNextRecovery: () => { rejectRetry = true },
    addMessage: () => { arrival++; liveMessages = [...liveMessages, {
    ...messages.at(-1), id: `bbbbbbbb-bbbb-4bbb-8bbb-${String(900 + arrival).padStart(12, '0')}`,
    body: `A new incoming email ${arrival}.`, occurredAt: new Date(Date.UTC(2026, 9, 10, 12, arrival)).toISOString(),
  }] } }
}
const bottomDistance = (page) => page.getByTestId('sender-history').evaluate((element) =>
  element.scrollHeight - element.scrollTop - element.clientHeight)

await mkdir(shots, { recursive: true })
const server = await startAdmin()
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
let activePage
let activeRequests
try {
  await warmAdmin(browser, '/comms/inbox')
  for (const width of [1280, 390]) {
    const fixture = await senderFixture()
    const { context, page } = await createCommsPage(browser, fixture, width, 900)
    activePage = page
    activeRequests = new Set()
    page.on('request', (request) => activeRequests.add(request))
    page.on('requestfinished', (request) => activeRequests.delete(request))
    page.on('requestfailed', (request) => activeRequests.delete(request))
    page.on('console', (message) => { if (message.type() === 'error') console.error(message.text()) })
    const errors = []
    page.on('pageerror', (error) => { errors.push(String(error)); console.error(String(error)) })
    await page.goto(`${adminUrl}/comms/inbox`, { waitUntil: 'domcontentloaded' })
    const row = page.locator('.comms-queue-row')
    await row.first().waitFor({ timeout: 60_000 })
    assert.equal(await row.count(), 1, 'one sender row replaces repeated conversations')
    assert.match(await row.textContent(), /3 conversations/)
    await row.click()
    await page.getByTestId('sender-history').waitFor()
    await page.waitForFunction(() => {
      const el = document.querySelector('[data-testid="sender-history"]')
      return el && el.scrollHeight - el.scrollTop - el.clientHeight < 4
    })
    assert.match(page.url(), /sender=/, 'sender identity survives navigation')
    const dates = await page.locator('[data-email-message] time').evaluateAll((elements) => elements.map((el) => el.dateTime))
    assert.deepEqual(dates, [...dates].sort(), 'oldest email is above newest')
    fixture.addMessage()
    await page.getByText('A new incoming email 1.', { exact: true }).waitFor()
    await page.waitForTimeout(100)
    assert(await bottomDistance(page) < 4, 'new incoming mail follows the chat at the bottom')
    await page.getByTestId('sender-history').evaluate((element) => { element.scrollTop = 300 })
    const readingTop = await page.getByTestId('sender-history').evaluate((element) => element.scrollTop)
    fixture.addMessage()
    await page.getByText('A new incoming email 2.', { exact: true }).waitFor()
    const afterArrival = await page.getByTestId('sender-history').evaluate((element) => element.scrollTop)
    assert(Math.abs(afterArrival - readingTop) < 2, 'new mail preserves the position while reading older messages')
    await page.getByRole('textbox', { name: 'Instructions for the agent' }).fill('Investigate all their emails and prepare an answer.')
    await page.waitForTimeout(400)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByTestId('sender-history').waitFor()
    assert.equal(await page.getByRole('textbox', { name: 'Instructions for the agent' }).inputValue(),
      'Investigate all their emails and prepare an answer.', 'instructions survive reload')
    fixture.loseNextReplyResponse()
    await page.getByRole('button', { name: 'Draft replies', exact: true }).click()
    await page.getByRole('button', { name: 'Retry instruction', exact: true }).waitFor()
    await page.reload({ waitUntil: 'domcontentloaded' })
    const instructions = page.getByRole('textbox', { name: 'Instructions for the agent' })
    assert.equal(await instructions.isEditable(), false, 'an accepted instruction with a lost response stays frozen')
    fixture.rejectNextRecovery()
    await page.getByRole('button', { name: 'Retry instruction', exact: true }).click()
    await page.getByRole('alert').waitFor()
    assert.equal(await instructions.isEditable(), false, 'rejected recovery cannot release an uncertain request key')
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: 'Retry instruction', exact: true }).click()
    await page.waitForFunction(() => document.querySelector('textarea[aria-label="Instructions for the agent"]')?.value === '')
    assert.deepEqual(fixture.requests[1], fixture.requests[0], 'response recovery keeps the exact instruction and retry key')
    assert.deepEqual(fixture.requests[2], fixture.requests[0], 'retry rejection and reload preserve the original request')
    await page.getByTestId('clients-mail-approval-form').waitFor()
    const proposal = page.getByTestId('clients-mail-approval-form')
    await proposal.locator('summary').click()
    assert.equal(await proposal.locator('li').count(), 3, 'review names every covered email')
    assert.match(await proposal.locator('li').first().textContent(), /Replying to this email/)
    await page.screenshot({ path: join(shots, `sender-proposal-${width}.png`), fullPage: true })
    assert.deepEqual(fixture.requests[0].selection, { kind: 'all' })
    fixture.addAgentReply()
    await page.getByText('Prepared answer after investigation.', { exact: true }).waitFor()
    assert.equal(fixture.batches[0]?.length, 15, 'the sender opens the original activity in one request')
    assert.equal(fixture.readThreads.size, 15, 'all original activity histories load without starving ordinary requests')
    assert.deepEqual(fixture.threadStreams, [], 'fifteen email threads do not open fifteen persistent connections')
    await page.getByRole('button', { name: 'Earlier messages', exact: true }).scrollIntoViewIfNeeded()
    const retained = page.locator(`[data-email-message="${fixture.messages[2].id}"]`)
    const beforePrepend = await retained.evaluate((element) => element.getBoundingClientRect().top)
    await page.getByRole('button', { name: 'Earlier messages', exact: true }).click()
    await page.locator(`[data-email-message="${fixture.messages[0].id}"]`).waitFor()
    await page.waitForTimeout(100)
    const afterPrepend = await retained.evaluate((element) => element.getBoundingClientRect().top)
    assert(Math.abs(afterPrepend - beforePrepend) < 2, 'loading earlier mail preserves the visible message')
    const checks = page.locator('[data-email-message] input[type="checkbox"]')
    await checks.nth(1).check()
    await checks.nth(0).check()
    await page.getByRole('textbox', { name: 'Instructions for the agent' }).fill('Reply to the second email first, then the first, pls.')
    await page.waitForTimeout(400)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByTestId('sender-history').waitFor()
    assert.match(await page.locator('.comms-compose-head').textContent(), /2 selected emails/)
    await page.getByRole('button', { name: 'Draft replies', exact: true }).click()
    await page.waitForFunction(() => document.querySelector('textarea[aria-label="Instructions for the agent"]')?.value === '')
    assert.deepEqual(fixture.requests[3].selection, { kind: 'selected',
      messageIds: [fixture.messages[1].id, fixture.messages[0].id] })
    await page.getByTestId('sender-history').evaluate((element) => { element.scrollTop = element.scrollHeight })
    await page.waitForTimeout(100)
    assert(await bottomDistance(page) < 4, 'chat remains at bottom')
    await page.screenshot({ path: join(shots, `sender-${width}.png`), fullPage: true })
    assert.deepEqual(errors, [])
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)
    assert.equal(overflow, false, 'the phone reader fits without horizontal scrolling')
    await context.close()
    console.log(`PASS sender inbox ${width}px: grouping, chronological chat, bottom, all/selected requests, reload, original approval card`)
    // The last two older emails remove the paging button and can reveal
    // overflow controls. Cover the 40-row boundary and an already windowed list.
    for (const count of [42, 67]) {
      const mail = await senderFixture(count)
      const history = await createCommsPage(browser, mail, width, 900)
      activePage = history.page
      await activePage.goto(`${adminUrl}/comms/inbox`, { waitUntil: 'domcontentloaded' })
      await activePage.locator('.comms-queue-row').first().click()
      const earlier = activePage.getByRole('button', { name: 'Earlier messages', exact: true })
      await earlier.scrollIntoViewIfNeeded()
      const email = (index) => activePage.locator(`[data-email-message="${mail.messages[index].id}"]`)
      const position = () => email(2).evaluate((element) => element.getBoundingClientRect().top)
      const previous = await position()
      await earlier.click()
      await email(0).waitFor()
      await activePage.waitForTimeout(150)
      assert(Math.abs(await position() - previous) < 2, `message stays in place after loading ${count} rows`)
      await history.context.close()
    }
  }
} catch (error) {
  if (activePage && !activePage.isClosed()) {
    await activePage.screenshot({ path: join(shots, 'sender-failure.png'), fullPage: true })
    console.error((await activePage.locator('body').innerText()).slice(-6000))
    console.error('Pending requests:', [...activeRequests].map((request) => new URL(request.url()).pathname).slice(-10))
  }
  throw error
} finally {
  await browser.close()
  await server.stop()
}
