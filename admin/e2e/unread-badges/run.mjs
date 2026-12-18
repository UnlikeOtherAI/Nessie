import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser, openViewportContext } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { waitForStackSettled } from '../navigation/lib/freeze.mjs'
import { pushPath } from '../navigation/lib/page.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { channels, sidebar } from '../read-cache/fixtures.mjs'
import { conversationIds, createUnreadFixtures, rootIds } from './fixtures.mjs'

const output = resolve(REPO_ROOT, 'e2e/screenshots/unread-badges')

// Follow the same Back path as a reader. The reply can paint before its
// acknowledgement and before the phone finishes pushing its screen.
const readReply = async (page, index) => {
  const channel = page.url()
  const [ack] = await Promise.all([
    page.waitForResponse((response) => {
      const request = response.request()
      return request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/read')
        && request.postDataJSON()?.rootMessageId === rootIds[index]
    }),
    page.getByRole('button', { name: /1 reply/ }).filter({ visible: true }).nth(index).click(),
  ])
  assert.equal(ack.status(), 200)
  await page.getByText(`Answer for question ${index + 1}`, { exact: true }).waitFor()
  await waitForStackSettled(page)
  await page.goBack()
  await page.waitForURL(channel)
  await waitForStackSettled(page)
}
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
await mkdir(output, { recursive: true })
try {
  assert.ok((await fetch(ADMIN_URL).then((response) => response.text())).includes('@vite/client'))
  for (const name of ['desktop', 'phone']) {
    const fixture = createUnreadFixtures('tree')
    const context = await openViewportContext(browser, { name, route: fixture.respond, token: 'unread-fixture' })
    const { page, errors } = await context.newPage()
    await page.routeWebSocket('**/api/v1/messaging/activity*', (ws) => ws.onMessage(() => {}))
    try {
      await page.goto(`${ADMIN_URL}/channels/${channels[0].id}`, { waitUntil: 'domcontentloaded' })
      await page.getByText('Question 2', { exact: true }).waitFor()
      const badges = page.getByTestId('reply-unread-badge').filter({ visible: true })
      await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="reply-summary"]')]
        .filter((node) => node.getBoundingClientRect().width > 0).map((node) => node.querySelector('[data-testid="reply-unread-badge"]')?.textContent ?? '').join(',') === '1,1')
      assert.equal(await badges.count(), 2)
      await page.screenshot({ path: resolve(output, `${name}-unread-replies.png`) })
      await readReply(page, 0)
      await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="reply-summary"]')]
        .filter((node) => node.getBoundingClientRect().width > 0).map((node) => node.querySelector('[data-testid="reply-unread-badge"]')?.textContent ?? '').join(',') === ',1')
      await page.screenshot({ path: resolve(output, `${name}-one-thread-read.png`) })
      await readReply(page, 1)
      await page.waitForFunction(() => {
        const rows = [...document.querySelectorAll('[data-testid="reply-summary"]')]
          .filter((node) => node.getBoundingClientRect().width > 0)
        return rows.length === 2 && rows.every((node) => !node.querySelector('[data-testid="reply-unread-badge"]'))
      })
      assert.ok(fixture.acknowledgements.some((read) => read.body?.rootMessageId === rootIds[0]))
      assert.ok(fixture.acknowledgements.some((read) => read.body?.rootMessageId === rootIds[1]))
      if (name === 'desktop') {
        await page.getByRole('button', { name: 'Expand conversations with CTO' }).click()
        const first = page.getByTestId('agent-session-sidebar-row').filter({ hasText: 'Unread conversation' })
        const second = page.getByTestId('agent-session-sidebar-row').filter({ hasText: 'Unopened conversation' })
        await first.waitFor()
        assert.match(await first.innerText(), /1/)
        await first.click()
        await page.getByText('Latest answer in opened conversation', { exact: true }).waitFor()
        await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="agent-session-sidebar-row"]')]
          .find((node) => node.textContent.includes('Unread conversation'))?.textContent.trim() === 'Unread conversation')
        assert.match(await second.innerText(), /1/, 'the unopened sibling keeps its badge')
        await page.screenshot({ path: resolve(output, `${name}-conversation-read.png`) })
      } else {
        await pushPath(page, `/channels/${sidebar.dmId}/threads/${conversationIds[0]}`)
        await page.getByText('Latest answer in opened conversation', { exact: true }).waitFor()
      }
      assert.deepEqual(errors, [])
      console.log(`unread-badges: ${name} chat, sibling replies and conversation reads passed`)
    } catch (error) {
      await page.screenshot({ path: resolve(output, `${name}-failure.png`) })
      console.error({ errors, acknowledgements: fixture.acknowledgements })
      throw error
    } finally { await context.close() }
  }
  for (const name of ['desktop', 'phone']) {
    const fixture = createUnreadFixtures('classic')
    const context = await openViewportContext(browser, { name, route: fixture.respond, token: 'unread-fixture' })
    const { page, errors } = await context.newPage()
    await page.routeWebSocket('**/api/v1/messaging/activity*', (ws) => ws.onMessage(() => {}))
    try {
      await page.goto(`${ADMIN_URL}/channels/${sidebar.dmId}`, { waitUntil: 'domcontentloaded' })
      const rows = page.getByTestId('agent-conversation-column-row')
      const first = rows.filter({ hasText: 'Unread conversation' }).filter({ visible: true })
      await first.waitFor()
      assert.match(await first.innerText(), /1/)
      await first.click()
      await page.getByText('Latest answer in opened conversation', { exact: true }).waitFor()
      if (name === 'phone') {
        await pushPath(page, `/channels/${sidebar.dmId}`)
      }
      await page.waitForFunction((testId) => {
        const row = [...document.querySelectorAll(`[data-testid="${testId}"]`)]
          .find((node) => node.textContent.includes('Unread conversation') && node.getBoundingClientRect().width > 0)
        return row && ![...row.querySelectorAll('span')].some((span) => span.textContent.trim() === '1')
      }, 'agent-conversation-column-row')
      assert.match(await rows.filter({ hasText: 'Unopened conversation' }).filter({ visible: true }).innerText(), /1/)
      await page.getByTestId('agent-conversation-chats-note').waitFor({ state: 'detached' })
      await page.getByTestId('agent-conversation-ongoing-note').waitFor({ state: 'detached' })
      await page.screenshot({ path: resolve(output, `${name}-classic-conversation-read.png`) })
      assert.deepEqual(errors, [])
      console.log(`unread-badges: ${name} Classic conversation badge cleared; sibling unchanged`)
    } catch (error) {
      await page.screenshot({ path: resolve(output, `${name}-classic-failure.png`) })
      throw error
    } finally { await context.close() }
  }
} finally { await browser.close(); await stopProcess(admin) }
