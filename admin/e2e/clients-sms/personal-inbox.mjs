import assert from 'node:assert/strict'
import { join } from 'node:path'
import { AgentConversationRecordSchema } from '@nessie/schemas'
import { createChannelHeaderFixture } from '../header-actions/channel-fixture.mjs'
import { ids } from '../dashboard-designer/fixtures.mjs'

/** The existing private PA home and its Conversations doorway, with no inference or SMS send. */
export const verifyPersonalSmsInbox = async ({ browser, origin, artifacts, phase }) => {
  const content = 'Synthetic private incoming message.'
  const threadId = '33333333-3333-4333-8333-000000000903'
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ locale: 'en-GB', viewport: { width, height: width === 390 ? 844 : 900 } })
    await context.addInitScript(() => localStorage.setItem('nessie.admin.token', 'sms-personal-browser-fixture'))
    const page = await context.newPage()
    page.setDefaultTimeout(45000)
    const fixture = createChannelHeaderFixture({ state: 'assistant', browser: false })
    const conversation = AgentConversationRecordSchema.parse({
      id: threadId, agentId: ids.agent, title: 'SMS · Apple', titleIsDefault: false, source: null, isGeneral: false,
      channel: { id: ids.channel, label: 'Personal Assistant', type: 'dm',
        systemChannelType: 'personal_assistant', projectName: null }, startedByUserId: ids.user,
      lastActivityAt: '2026-10-26T12:00:00.000Z', lastMessagePreview: content,
      unreadCount: 1, activeRun: null, lastRunOutcome: null, ticket: null, document: null,
      createdAt: '2026-10-26T12:00:00.000Z',
    })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.routeWebSocket('**/api/v1/messaging/activity*', socket => fixture.connect(socket))
    await page.route('**/api/**', async route => {
      const request = route.request(), path = new URL(request.url()).pathname
      if (path === `/api/v1/agents/${ids.agent}/communications`) return route.fulfill({ json: {
        data: { items: [] }, meta: { hasMore: false, nextCursor: null, prevCursor: null },
      } })
      if (path === `/api/v1/agents/${ids.agent}/conversations`
        || path === `/api/v1/agents/${ids.agent}/conversation-summaries`) {
        return route.fulfill({ json: {
        // The conversation is not bound, so the Ongoing read (`bound=only`) is empty.
        data: phase === 'after' && new URL(request.url()).searchParams.get('bound') !== 'only' ? [conversation] : [],
        meta: { hasMore: false, nextCursor: null, prevCursor: null },
      } })
      }
      if (path === `/api/v1/agents/threads/${threadId}/conversation`) return route.fulfill({ json: { data: conversation } })
      if (path === `/api/v1/messaging/threads/${threadId}/messages`) {
        assert.equal(request.method(), 'GET', 'Opening passive history must not submit a message')
        return route.fulfill({ json: { data: phase === 'after' ? [{
          id: ids.root, threadId, role: 'user', userId: null, agentId: null,
          content, createdAt: conversation.createdAt, rootMessageId: null, reactions: [],
          metadata: { personalSmsPassive: true, personalSmsSenderAddress: 'Apple', personalSmsReceiptId: ids.root },
        }] : [], meta: { hasMore: false, nextCursor: null, prevCursor: null } } })
      }
      return fixture.respond(route, request)
    })
    try {
      await page.goto(origin + `/channels/${ids.channel}`, { waitUntil: 'domcontentloaded', timeout: 180000 })
      if (phase === 'after') {
        await page.getByText('Conversations', { exact: true }).first().waitFor()
        await page.getByText('SMS · Apple', { exact: true }).first().waitFor()
      } else {
        await page.getByText('Talk with Personal Assistant', { exact: true }).waitFor()
        assert.equal(await page.getByText('SMS · Apple', { exact: true }).count(), 0)
      }
      await page.screenshot({ path: join(artifacts, `personal-conversations-${phase}-${width}.png`),
        animations: 'disabled', fullPage: true })
      if (phase === 'after') {
        await page.getByText('SMS · Apple', { exact: true }).first().click()
        await page.getByText(content, { exact: true }).waitFor()
        const message = page.locator(`[data-message-id="${ids.root}"]`)
        await message.getByText('Apple', { exact: true }).waitFor()
        assert.equal(await message.getByRole('button', { name: /Open Apple/ }).count(), 0)
        await page.screenshot({ path: join(artifacts, `personal-reader-${phase}-${width}.png`),
          animations: 'disabled', fullPage: true })
      }
      assert.deepEqual(errors, [])
    } catch (error) {
      await page.screenshot({ path: join(artifacts, `personal-failure-${phase}-${width}.png`), fullPage: true })
      console.error((await page.locator('body').innerText()).slice(0,1600))
      throw error
    } finally { await context.close() }
  }
}
