import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'
import { createCommsPage } from './browser-context.mjs'
import { createCommsFixtures } from './fixtures.mjs'

const shots = process.env.COMMS_SHOTS_DIR || join(homedir(), '.nessie', 'testing', 'clients-email-review')
await mkdir(shots, { recursive: true })
const admin = await startAdmin()
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
const roomId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbab'
const threadId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbac'
const approvalId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const json = (route, data) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data }) })
try {
  await warmAdmin(browser, '/comms')
  for (const [width, height] of [[1280, 900], [390, 844]]) {
    for (const scenario of ['email', 'failed', 'facebook', 'unknown']) {
      const fixture = createCommsFixtures()
      const { context, page } = await createCommsPage(browser, fixture, width, height)
      const errors = []
      page.on('pageerror', error => errors.push(String(error)))
      let status = 'pending'
      const resolutions = []
      let draftReads = 0
      const message = { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbad', threadId, role: 'assistant',
        authorAgentId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', createdAt: '2026-10-14T07:00:00Z',
        content: 'PREAMBLE: I will read the original email. I need approval before I can run clients_reply.',
        metadata: { approvalGate: { action: 'tool.invoke', approvalId,
          toolName: 'clients_reply', status: 'pending' } } }
      await context.route('**/api/v1/comms/endpoints', route => fixture.respond({ fulfill: options => {
        const body = JSON.parse(options.body)
        body.data.endpoints = body.data.endpoints.map(endpoint =>
          endpoint.id === fixture.ids.endpoint ? { ...endpoint,
            provider: scenario === 'facebook' ? 'facebook' : 'email' } : endpoint)
        return route.fulfill({ ...options, body: JSON.stringify(body) })
      } }, route.request()))
      await context.route(`**/api/v1/comms/endpoints/${fixture.ids.endpoint}/activity**`, route => json(route, {
        label: 'Support', threadId, agentId: null,
        channel: { ...fixture.shell.channel, id: roomId, defaultThreadId: threadId, label: 'Support · agent activity',
          projectId: null, projectName: null, scope: 'clients', clientsEndpointId: fixture.ids.endpoint,
          systemChannelType: 'client_channel', viewerCanPost: false, viewerCanManage: false,
          viewerCanManageAgents: false },
      }))
      await context.route(`**/api/v1/messaging/channels/${roomId}/call`, route => json(route, null))
      await context.route(`**/api/v1/messaging/threads/${threadId}/**`, route => {
        const url = new URL(route.request().url())
        const part = url.pathname.slice(`/api/v1/messaging/threads/${threadId}/`.length)
        if (part === 'messages') return route.fulfill({ contentType: 'application/json', body: JSON.stringify({
          data: url.searchParams.has('rootMessageId') ? [] : [message],
          meta: { hasMore: false, nextCursor: null, prevCursor: null, total: 1 },
        }) })
        if (part === `messages/${message.id}`) return json(route, { message, viewerFollowing: false })
        if (part === 'thinking') return json(route, { runs: [] })
        if (part === 'document-streams') return json(route, [])
        if (part === 'reminders') return json(route, { reminders: [], nextCursor: null })
        if (part === 'stream') return route.fulfill({ body: '', contentType: 'text/event-stream' })
        if (part === 'read') return json(route, {})
        return route.fulfill({ status: 404, body: '{}' })
      })
      await context.route(`**/api/v1/workflows/approvals/${approvalId}`, route => json(route, {
        id: approvalId, action: 'tool.invoke', agentId: null, channelId: roomId, createdAt: '2026-10-14T07:00:00Z',
        expiresAt: '2036-10-14T07:00:00Z', status, toolName: 'clients_reply', requesterId: fixture.ids.user,
        reason: 'Review this exact reply', resolution: null, resolverId: null, resolutionNote: null,
        context: { commsEndpointId: scenario === 'unknown'
          ? '99999999-9999-4999-8999-999999999991' : fixture.ids.endpoint,
          commsConversationId: fixture.ids.conversation,
          headline: 'Review this reply', audience: 'Casey Morgan' },
      }))
      await context.route(`**/api/v1/workflows/approvals/${approvalId}/resolve`, route => {
        resolutions.push(route.request().postDataJSON())
        status = 'rejected'
        return json(route, { id: approvalId, status })
      })
      await context.route(`**/api/v1/comms/approvals/${approvalId}/draft`, route => {
        draftReads += 1
        if (scenario === 'failed') return route.fulfill({ status: 404, contentType: 'application/json',
          body: JSON.stringify({ error: { code: 'NOT_FOUND', message: 'Access removed' } }) })
        return json(route, { approvalId, mailboxAddress: 'support@example.test', to: ['casey@example.test'],
          cc: [], bcc: [], subject: 'Spring launch questions', text: 'Thanks Casey. Here is the reviewed reply.',
          expiresAt: '2036-10-14T07:00:00Z', status: 'pending', externalDisclosureSources: [] })
      })
      try {
        const url = `${adminUrl}/comms/accounts/${fixture.ids.endpoint}/activity/threads/${threadId}`
        await page.goto(url, { waitUntil: 'domcontentloaded' })
        if (scenario === 'facebook') {
          const approve = page.getByTestId('approval-gate-approve')
          await approve.waitFor()
          assert.equal(await approve.isEnabled(), true)
          assert.match(await page.locator('body').innerText(), /PREAMBLE/)
          assert.equal(draftReads, 0, 'Non-email Clients cannot request an email preview')
          assert.equal(await page.getByRole('button', { name: 'Send email', exact: true }).count(), 0)
        } else if (scenario === 'unknown') {
          const approve = page.getByTestId('approval-gate-approve')
          await approve.waitFor()
          assert.equal(await approve.isDisabled(), true)
          assert.doesNotMatch(await page.locator('body').innerText(), /PREAMBLE|clients_reply/)
          assert.equal(draftReads, 0)
        } else {
          const send = page.getByRole('button', { name: 'Send email', exact: true })
          await send.waitFor()
          if (scenario === 'failed') {
            await page.getByText('The complete email can no longer be read.', { exact: false }).waitFor()
            assert.equal(await send.isDisabled(), true)
            assert.doesNotMatch(await page.locator('body').innerText(), /Thanks Casey|casey@example.test/)
          } else {
            await page.waitForFunction(() => [...document.querySelectorAll('button')]
              .some(button => button.textContent === 'Send email' && !button.disabled))
            // A frozen draft is the email as it leaves: its words, never a field that looks editable.
            const body = page.getByTestId('mail-draft-form').getByRole('document', { name: 'Message' })
            assert.equal((await body.innerText()).trim(), 'Thanks Casey. Here is the reviewed reply.')
            assert.equal(await page.getByTestId('mail-draft-form').locator('textarea, input, [contenteditable]').count(), 0)
          }
          assert.doesNotMatch(await page.locator('body').innerText(), /PREAMBLE|clients_reply/)
          await page.screenshot({ path: join(shots, `${scenario}-pending-${width}.png`), fullPage: true })
          await page.getByRole('button', { name: 'Open conversation', exact: true }).click()
          await page.waitForURL(`**/comms/conversations/${fixture.ids.conversation}`)
          const original = page.getByText('Hello! We are planning the spring launch and have a few questions.',
            { exact: true })
          await original.waitFor()
          await original.scrollIntoViewIfNeeded()
          await page.screenshot({ path: join(shots, `${scenario}-source-${width}.png`), fullPage: true })
          await page.goto(url, { waitUntil: 'domcontentloaded' })
          await page.getByRole('button', { name: 'Cancel', exact: true }).click()
          await page.getByRole('button', { name: 'Send email', exact: true }).waitFor({ state: 'detached' })
          assert.deepEqual(resolutions, [{ resolution: 'rejected' }])
          const reloadedApproval = page.waitForResponse(response => response.url()
            .endsWith(`/api/v1/workflows/approvals/${approvalId}`) && response.request().method() === 'GET')
          await page.reload({ waitUntil: 'domcontentloaded' })
          assert.equal((await (await reloadedApproval).json()).data.status, 'rejected')
          await page.getByRole('button', { name: 'Back to agent activity', exact: true }).waitFor()
          await page.getByTestId('approval-gate').waitFor({ state: 'detached' })
          assert.equal(await page.getByRole('button', { name: 'Send email', exact: true }).count(), 0)
          assert.doesNotMatch(await page.locator('body').innerText(), /PREAMBLE|clients_reply/)
          const writes = fixture.shell.calls.filter(call => call.method === 'POST'
            && !call.pathname.endsWith('/read')
            && !['/api/v1/identity/presence/heartbeat', '/api/v1/identity/push-surfaces/heartbeat'].includes(call.pathname))
            .map(call => call.pathname)
          assert.deepEqual(writes, [], `Cancel causes no extra thread or provider write: ${writes.join(', ')}`)
        }
        assert.deepEqual(errors, [])
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
        await page.screenshot({ path: join(shots, `${scenario}-final-${width}.png`), fullPage: true })
        process.stdout.write(`PASS ${scenario} ${width}px\n`)
      } catch (error) {
        await page.screenshot({ path: join(shots, `${scenario}-failed-${width}.png`), fullPage: true })
        process.stderr.write(`${(await page.locator('body').innerText()).slice(0, 5000)}\n`)
        throw error
      } finally { await context.close() }
    }
  }
} finally { await browser.close(); await admin.stop() }
