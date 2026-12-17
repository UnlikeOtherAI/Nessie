import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser, openViewportContext } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { agents, assistantThreadId, channelMenuFixture, conversation, emptyAssistant } from './fixtures.mjs'

const output = process.env.CHANNEL_MENU_EVIDENCE_DIR
  ?? resolve(REPO_ROOT, 'e2e/screenshots/channel-menu-loading')
const results = []
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  await mkdir(output, { recursive: true })
  for (const name of ['desktop', 'phone']) {
    const fixture = channelMenuFixture({ includeEmptyAssistant: true })
    const context = await openViewportContext(browser, { name, route: fixture.respond, token: 'channel-menu-fixture' })
    const { page, errors } = await context.newPage()
    await page.addInitScript((ids) => localStorage.setItem('nessie.sidebar.agent-conversations-expanded',
      JSON.stringify(Object.fromEntries(ids.map((id) => [id, true])))), agents.map((agent) => agent.id))
    let activitySocket
    await page.routeWebSocket('**/api/v1/messaging/activity*', (ws) => {
      activitySocket = ws
      ws.onMessage((raw) => {
        const message = JSON.parse(String(raw))
        if (message.type === 'set_subscriptions') ws.send(JSON.stringify({
          type: 'subscribed', scopes: message.scopes, snapshot: { agents: [] },
        }))
        if (message.type === 'ping') ws.send(JSON.stringify({ type: 'pong', ts: new Date().toISOString() }))
      })
    })
    const screenshot = (state) => page.screenshot({ path: resolve(output, `${name}-${state}.png`) })
    const emptyBranch = page.locator(`#sidebar-agent-sessions-${emptyAssistant.id}`)
    try {
      const began = Date.now()
      await page.goto(`${ADMIN_URL}/channels`, { waitUntil: 'domcontentloaded', timeout: 120_000 })
      assert.equal(await page.locator('script[src="/@vite/client"]').count(), 1,
        'the actual browser document is served by this worktree Vite source server')
      await emptyBranch.getByRole('status', { name: 'Loading…' }).waitFor()
      await page.getByRole('button', { name: 'New conversation with CTO', exact: true }).waitFor()
      assert.equal(await page.getByTestId('agent-session-sidebar-row').count(), 0)
      assert.ok(fixture.requests.length >= 5, 'all five expanded branches have independent lightweight reads')
      assert.equal(fixture.requests.filter((read) => read.settled).length, 0)
      await screenshot('cold-loading')

      fixture.fail()
      fixture.release()
      await page.getByRole('alert').filter({ hasText: 'Couldn’t load these conversations.' }).first().waitFor()
      await emptyBranch.getByRole('alert').waitFor()
      assert.equal(await emptyBranch.getByText('No conversations yet', { exact: true }).count(), 0)
      await screenshot('error-retry')
      fixture.recover()
      if (name === 'desktop') {
        for (const retry of await page.getByRole('button', { name: 'Try again', exact: true }).elementHandles()) {
          await retry.click()
        }
      }
      // On the phone, recovery must happen without a tap after the server
      // resumes. The explicit desktop retry remains covered too.
      await page.getByText('CTO conversation 1', { exact: true }).waitFor({ timeout: 45_000 })
      // What a source reports into stands above the chats, under Ongoing; a
      // DM's list folds no tickets or documents (they are on the Activity page).
      const ongoing = page.getByTestId('agent-session-sidebar-ongoing-row')
      await ongoing.filter({ hasText: 'CTO conversation 2' }).waitFor()
      await ongoing.filter({ hasText: 'CTO conversation 3' }).waitFor()
      assert.equal(await page.getByTestId('agent-conversation-tickets').count(), 0, 'no Tickets fold in a DM list')
      assert.ok(fixture.requests.some((read) => read.bound === 'only')
        && fixture.requests.some((read) => read.bound === 'exclude'), 'Ongoing and the chats are two reads')
      const noConversations = emptyBranch.getByText('No conversations yet', { exact: true })
      await noConversations.waitFor()
      assert.ok(fixture.availabilityRequests.length > 0,
        'the local agent polled its separate availability projection')
      const deniedAvailability = page.waitForResponse((response) =>
        new URL(response.url()).pathname === `/api/v1/agents/${agents[0].id}/availability`
          && response.status() === 404)
      fixture.releaseAvailability()
      await deniedAvailability
      await page.getByText('CTO conversation 1', { exact: true }).waitFor()
      assert.equal(await page.getByText('Couldn’t load these conversations.', { exact: true }).count(), 0,
        'availability refusal must not turn a successful list into an error')
      await page.getByText('CTO conversation 1', { exact: true }).scrollIntoViewIfNeeded()
      // The existing fold/scroll transitions take 300ms; compare after they settle.
      await page.waitForTimeout(500)
      const settledMs = Date.now() - began
      await screenshot('settled')

      const first = page.getByTestId('agent-session-sidebar-row').filter({ hasText: 'CTO conversation 1' })
      const before = await first.boundingBox()
      fixture.refresh()
      assert.ok(activitySocket, 'the app connected its existing activity socket')
      const requestsBeforeRefresh = fixture.requests.length
      activitySocket.send(JSON.stringify({ type: 'event', event: 'conversation.updated', ts: new Date().toISOString(),
        data: { agentId: agents[0].id, channelId: agents[0].channelIds[0], threadId: conversation(agents[0], 0).id } }))
      for (let i = 0; i < 50 && fixture.requests.length === requestsBeforeRefresh; i += 1) {
        await page.waitForTimeout(100)
      }
      assert.ok(fixture.requests.length > requestsBeforeRefresh, 'real realtime invalidation started a held refresh')
      assert.ok(await first.isVisible(), 'existing rows stay during background refresh')
      await screenshot('refresh-held')
      fixture.release()
      await page.getByText('CTO updated conversation', { exact: true }).waitFor()
      await page.waitForTimeout(500)
      const after = await page.getByTestId('agent-session-sidebar-row')
        .filter({ hasText: 'CTO updated conversation' }).boundingBox()
      assert.equal(Math.round(before.y), Math.round(after.y), 'refresh keeps the existing row position')

      await page.getByRole('button', { name: 'Load more conversations with CTO', exact: true }).click()
      await page.getByText('CTO conversation 14', { exact: true }).waitFor()
      await page.getByRole('button', { name: 'Load more conversations with CTO', exact: true }).click()
      await page.getByText('CTO conversation 20', { exact: true }).waitFor()
      assert.ok(fixture.requests.some((read) => read.cursor === '15'))
      await screenshot('more')
      await page.getByText('CTO updated conversation', { exact: true }).click()
      await page.waitForURL(`**/channels/${agents[0].channelIds[0]}/threads/${conversation(agents[0], 0).id}`)
      await page.getByRole('heading', { name: 'CTO updated conversation', exact: true }).waitFor()
      await page.getByText('CTO detail message', { exact: true }).waitFor()
      await page.keyboard.press('Tab')
      assert.ok(await page.evaluate(() => !document.activeElement?.closest('[inert], [aria-hidden="true"]')),
        'keyboard focus is in the active navigation layer')
      await screenshot('conversation-open')
      await page.goBack()
      await page.getByTestId('agent-session-sidebar-row').filter({ hasText: 'CTO updated conversation' }).waitFor()
      await page.waitForTimeout(500)
      await screenshot('back-to-menu')

      // A transient failure on this branch's next read should preserve the
      // empty answer, just as the held refresh preserved the CTO's rows.
      let attempts = 0
      const nextPoll = page.waitForRequest((request) =>
        new URL(request.url()).pathname === `/api/v1/agents/${emptyAssistant.id}/conversation-summaries`
          && request.method() === 'GET' && ++attempts === 3, { timeout: 45_000 })
      fixture.fail()
      activitySocket.send(JSON.stringify({ type: 'event', event: 'conversation.updated', ts: new Date().toISOString(),
        data: { agentId: emptyAssistant.id, channelId: emptyAssistant.channelIds[0], threadId: assistantThreadId } }))
      // This poll only starts after both refresh attempts failed and the
      // query settled in its error state.
      await nextPoll
      await screenshot('empty-after-failed-refresh')
      assert.ok(await noConversations.isVisible())
      assert.equal(await emptyBranch.getByRole('alert').count(), 0)
      fixture.recover()
      const suggestionsPath = `/api/v1/agents/${emptyAssistant.id}/conversation-suggestions`
      await page.route(`**${suggestionsPath}?*`, route => route.fulfill({
        status: 404, json: { error: { code: 'AGENT_HOME_NOT_FOUND', message: 'Agent conversation home not found' } },
      }))
      const deniedSuggestions = page.waitForResponse(response =>
        new URL(response.url()).pathname === suggestionsPath && response.status() === 404)
      await emptyBranch.getByRole('button', { name: 'New conversation with Personal Assistant', exact: true }).click()
      await page.waitForURL(`**/channels/${emptyAssistant.channelIds[0]}`)
      await deniedSuggestions
      if (name === 'phone') await page.goBack()
      await noConversations.waitFor()
      assert.equal(await emptyBranch.getByRole('alert').count(), 0)
      await screenshot('assistant-suggestions-refused')
      assert.deepEqual(errors, [])
      results.push({ viewport: name, passed: true, settledMsIncludingIntentionalFailure: settledMs,
        requests: fixture.requests, limits: 'Synthetic HTTP boundary; saved summary restoration is owned by MENU-D.' })
    } catch (error) {
      fixture.release()
      fixture.releaseAvailability()
      await screenshot('failure').catch(() => {})
      throw error
    } finally { await context.close() }
  }
  await writeFile(resolve(output, 'results.json'), JSON.stringify(results, null, 2))
} finally {
  await browser.close()
  await stopProcess(admin)
}
