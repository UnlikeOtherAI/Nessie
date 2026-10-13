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
const senderFixture = async () => {
  const fixture = createCommsFixtures()
  const { ids } = fixture
  const original = await capture(fixture, `/api/comms/conversations/${ids.conversation}`)
  const source = original.conversation
  const messages = Array.from({ length: 12 }, (_, index) => ({
    ...original.messages.at(-1), id: `bbbbbbbb-bbbb-4bbb-8bbb-${String(index + 1).padStart(12, '0')}`,
    conversationId: ids.conversation, occurredAt: new Date(Date.UTC(2026, 9, 10, 10, index)).toISOString(),
    body: `Email ${index + 1}: Please look into our launch questions.\n` + 'Here are the details of this request.\n'.repeat(6),
  }))
  const threadId = fixture.shell.ids.thread
  let activity = false
  let liveMessages = messages.slice(2)
  const requests = []
  const respond = async (route, request) => {
    const url = new URL(request.url())
    if (url.pathname === '/api/comms/conversations') return json(route, { conversations: [{
      ...source, senderIdentityId: ids.identity, conversationCount: 3, endpointCount: 1,
      latestMessage: { kind: 'inbound', preview: messages.at(-1).body, occurredAt: messages.at(-1).occurredAt },
    }] })
    if (url.pathname === `/api/comms/conversations/${ids.conversation}/sender`) return json(route, {
      identityId: ids.identity, emailCount: messages.length, sources: [source],
      messages: url.searchParams.has('before') ? messages.slice(0, 2) : liveMessages,
      ...(url.searchParams.has('before') ? {} : { nextCursor: 'earlier-emails' }),
      replyTargets: [{ endpointId: ids.endpoint, agent: { id: '77777777-7777-4777-8777-777777777777', name: 'Support' } }],
      activities: activity ? [{ threadId, channelId: fixture.shell.ids.channel }] : [],
    })
    if (url.pathname.endsWith('/sender/request') && request.method() === 'POST') {
      requests.push(JSON.parse(request.postData()))
      activity = true
      fixture.shell.showClientsApproval()
      return json(route, { threadId, messageId: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1' })
    }
    return fixture.respond(route, request)
  }
  return { ...fixture, respond, messages, requests, addMessage: () => { liveMessages = [...liveMessages, {
    ...messages.at(-1), id: 'bbbbbbbb-bbbb-4bbb-8bbb-999999999999', body: 'A new incoming email.',
    occurredAt: '2026-10-10T12:00:00.000Z',
  }] } }
}
const bottomDistance = (page) => page.getByTestId('sender-history').evaluate((element) =>
  element.scrollHeight - element.scrollTop - element.clientHeight)

await mkdir(shots, { recursive: true })
const server = await startAdmin()
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
try {
  await warmAdmin(browser, '/comms/inbox')
  for (const width of [1280, 390]) {
    const fixture = await senderFixture()
    const { context, page } = await createCommsPage(browser, fixture, width, 900)
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    await page.goto(`${adminUrl}/comms/inbox`, { waitUntil: 'domcontentloaded' })
    const row = page.locator('.comms-queue-row')
    await row.first().waitFor()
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
    await page.getByRole('textbox', { name: 'Instructions for the agent' }).fill('Investigate all their emails and prepare an answer.')
    await page.waitForTimeout(400)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByTestId('sender-history').waitFor()
    assert.equal(await page.getByRole('textbox', { name: 'Instructions for the agent' }).inputValue(),
      'Investigate all their emails and prepare an answer.', 'instructions survive reload')
    await page.getByRole('button', { name: 'Prepare reply', exact: true }).click()
    await page.getByTestId('clients-mail-approval-form').waitFor()
    assert.deepEqual(fixture.requests[0].selection, { kind: 'all' })
    await page.getByRole('button', { name: 'Earlier messages', exact: true }).scrollIntoViewIfNeeded()
    await page.getByRole('button', { name: 'Earlier messages', exact: true }).click()
    await page.locator(`[data-email-message="${fixture.messages[0].id}"]`).waitFor()
    const checks = page.locator('[data-email-message] input[type="checkbox"]')
    await checks.nth(1).check()
    await checks.nth(0).check()
    await page.getByRole('textbox', { name: 'Instructions for the agent' }).fill('Reply to the second email first, then the first, pls.')
    await page.waitForTimeout(400)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByTestId('sender-history').waitFor()
    assert.match(await page.locator('.comms-compose-head').textContent(), /2 selected emails/)
    await page.getByRole('button', { name: 'Prepare reply', exact: true }).click()
    await page.waitForFunction(() => document.querySelector('textarea')?.value === '')
    assert.deepEqual(fixture.requests[1].selection, { kind: 'selected',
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
  }
} finally {
  await browser.close()
  await server.stop()
}
