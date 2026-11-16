import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser, openViewportContext } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { channels, sidebar } from '../read-cache/fixtures.mjs'
import { conversationIds, createUnreadFixtures, rootIds } from './fixtures.mjs'
import { markReadCases } from './mark-read.mjs'

// Moves inside the running app, as a link would, without a reload: the
// router is made inside the app's provider and has not been an export of
// `router.tsx` since team addresses moved into the path, so the suite asks the
// browser's own history, which the router listens to.
const navigateInApp = (page, path) => page.evaluate((target) => {
  window.history.pushState({}, '', target)
  window.dispatchEvent(new PopStateEvent('popstate'))
}, path)

const output = resolve(REPO_ROOT, 'e2e/screenshots/unread-badges')
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
await mkdir(output, { recursive: true })
// `UNREAD_BADGES_ONLY=mark-read` runs only the room and Threads mark-read
// cases, which is how their Before pictures are taken on a base revision.
const viewports = process.env.UNREAD_BADGES_ONLY === 'mark-read' ? [] : ['desktop', 'phone']
try {
  assert.ok((await fetch(ADMIN_URL).then((response) => response.text())).includes('@vite/client'))
  for (const name of viewports) {
    const fixture = createUnreadFixtures('tree')
    const context = await openViewportContext(browser, { name, route: fixture.respond, token: 'unread-fixture' })
    const { page, errors } = await context.newPage()
    await page.routeWebSocket('**/api/activity*', (ws) => ws.onMessage(() => {}))
    const navigate = (path) => navigateInApp(page, path)
    try {
      await page.goto(`${ADMIN_URL}/channels/${channels[0].id}`, { waitUntil: 'domcontentloaded' })
      await page.getByText('Question 2', { exact: true }).waitFor()
      const badges = page.getByTestId('reply-unread-badge').filter({ visible: true })
      await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="reply-summary"]')]
        .filter((node) => node.getBoundingClientRect().width > 0).map((node) => node.querySelector('[data-testid="reply-unread-badge"]')?.textContent ?? '').join(',') === '1,1')
      assert.equal(await badges.count(), 2)
      await page.screenshot({ path: resolve(output, `${name}-unread-replies.png`) })
      await page.getByRole('button', { name: /1 reply/ }).filter({ visible: true }).first().click()
      await page.getByText('Answer for question 1', { exact: true }).waitFor()
      await page.waitForFunction(() => document.body.innerText.includes('Answer for question 1'))
      await navigate(`/channels/${channels[0].id}`)
      await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="reply-summary"]')]
        .filter((node) => node.getBoundingClientRect().width > 0).map((node) => node.querySelector('[data-testid="reply-unread-badge"]')?.textContent ?? '').join(',') === ',1')
      await page.screenshot({ path: resolve(output, `${name}-one-thread-read.png`) })
      await page.getByRole('button', { name: /1 reply/ }).filter({ visible: true }).last().click()
      await page.getByText('Answer for question 2', { exact: true }).waitFor()
      await navigate(`/channels/${channels[0].id}`)
      await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="reply-summary"]')]
        .every((node) => !node.querySelector('[data-testid="reply-unread-badge"]')))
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
        await navigate(`/channels/${sidebar.dmId}/threads/${conversationIds[0]}`)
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
  for (const name of viewports) {
    const fixture = createUnreadFixtures('classic')
    const context = await openViewportContext(browser, { name, route: fixture.respond, token: 'unread-fixture' })
    const { page, errors } = await context.newPage()
    await page.routeWebSocket('**/api/activity*', (ws) => ws.onMessage(() => {}))
    try {
      await page.goto(`${ADMIN_URL}/channels/${sidebar.dmId}`, { waitUntil: 'domcontentloaded' })
      const rows = page.getByTestId('agent-conversation-column-row')
      const first = rows.filter({ hasText: 'Unread conversation' }).filter({ visible: true })
      await first.waitFor()
      assert.match(await first.innerText(), /1/)
      await first.click()
      await page.getByText('Latest answer in opened conversation', { exact: true }).waitFor()
      if (name === 'phone') {
        await navigateInApp(page, `/channels/${sidebar.dmId}`)
      }
      await page.waitForFunction((testId) => {
        const row = [...document.querySelectorAll(`[data-testid="${testId}"]`)]
          .find((node) => node.textContent.includes('Unread conversation') && node.getBoundingClientRect().width > 0)
        return row && ![...row.querySelectorAll('span')].some((span) => span.textContent.trim() === '1')
      }, 'agent-conversation-column-row')
      assert.match(await rows.filter({ hasText: 'Unopened conversation' }).filter({ visible: true }).innerText(), /1/)
      await page.screenshot({ path: resolve(output, `${name}-classic-conversation-read.png`) })
      assert.deepEqual(errors, [])
      console.log(`unread-badges: ${name} Classic conversation badge cleared; sibling unchanged`)
    } catch (error) {
      await page.screenshot({ path: resolve(output, `${name}-classic-failure.png`) })
      throw error
    } finally { await context.close() }
  }
  // Reading is seeing: a Threads card is acknowledged when its replies come on
  // screen, with no press; and the section's count stands on its button.
  for (const name of viewports) {
    for (const unreadOnly of [false, true]) {
      const fixture = createUnreadFixtures('tree')
      const context = await openViewportContext(browser, { name, route: fixture.respond, token: 'unread-fixture' })
      const { page, errors } = await context.newPage()
      await page.routeWebSocket('**/api/activity*', (ws) => ws.onMessage(() => {}))
      const step = `${name}-threads-${unreadOnly ? 'unread-only' : 'all'}`
      try {
        await page.addInitScript((on) => {
          window.localStorage.setItem('nessie.threads.unreadOnly', String(on))
        }, unreadOnly)
        await page.goto(`${ADMIN_URL}/channels/${channels[0].id}`, { waitUntil: 'domcontentloaded' })
        await page.getByText('Question 2', { exact: true }).first().waitFor()
        // What is unread across every room, on the Channels button. Opening the
        // chat reads its two messages, which leaves its 2 replies and the CTO's 2.
        await page.waitForFunction(() => [...document.querySelectorAll('[data-nav-part="unread"]')]
          .some((node) => node.getBoundingClientRect().width > 0 && node.textContent.trim() === '4'))
        if (!unreadOnly) await page.screenshot({ path: resolve(output, `${name}-section-count.png`) })
        const before = fixture.acknowledgements.length
        await navigateInApp(page, '/threads')
        await page.getByText('Answer for question 2', { exact: true }).waitFor()
        // No press: the card's own replies coming on screen acknowledge it.
        await page.waitForFunction(() => !document.body.innerText.includes('Mark read'))
        const seen = fixture.acknowledgements.slice(before)
        assert.equal(seen.length, 1, 'one acknowledgement, not one per render')
        assert.deepEqual(seen[0].body, { rootMessageId: rootIds[1], lastReadMessageId: '22222222-2222-4222-8222-000000000021' })
        // The unread-only list no longer holds it, and it stays where it is being read.
        await page.waitForTimeout(1_500)
        await page.getByText('Answer for question 2', { exact: true }).waitFor()
        assert.equal(fixture.acknowledgements.length, before + 1, 'a read card is not acknowledged again')
        await page.screenshot({ path: resolve(output, `${step}-read-by-seeing.png`) })
        assert.deepEqual(errors, [])
        console.log(`unread-badges: ${step} section count shown; thread read by seeing`)
      } catch (error) {
        await page.screenshot({ path: resolve(output, `${step}-failure.png`) })
        console.error({ errors, acknowledgements: fixture.acknowledgements })
        throw error
      } finally { await context.close() }
    }
  }
  await markReadCases({ browser, navigateInApp, output })
} finally { await browser.close(); await stopProcess(admin) }
