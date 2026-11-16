import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { openViewportContext } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { channels } from '../read-cache/fixtures.mjs'
import { createUnreadFixtures, rootIds } from './fixtures.mjs'

/**
 * A room's count covers every conversation in it, so the room says where the
 * rest of its unread is, and one press reads all of it: the row's "⋯" in the
 * Channels menu on a desktop, the conversation header on a phone. Threads
 * reads everything it lists with Mark all read.
 *
 * Each case photographs the room before it asserts anything new, so the same
 * cases run on a base revision (`UNREAD_BADGES_ONLY=mark-read`) give the
 * matching Before picture and then fail.
 */
const settle = (page) => page.waitForTimeout(1_500)

const roomCase = async ({ browser, name, navigateInApp, output }) => {
  const fixture = createUnreadFixtures('tree', { roomAgent: true })
  const context = await openViewportContext(browser, { name, route: fixture.respond, token: 'unread-fixture' })
  const { page, errors } = await context.newPage()
  await page.routeWebSocket('**/api/activity*', (ws) => ws.onMessage(() => {}))
  const room = `/channels/${channels[0].id}`
  try {
    await page.goto(`${ADMIN_URL}${room}`, { waitUntil: 'domcontentloaded' })
    await page.getByText('Question 2', { exact: true }).first().waitFor()
    await settle(page)
    await page.screenshot({ path: resolve(output, `${name}-room-conversations-unread.png`) })

    // The main chat says what its conversations hold, with one press to them.
    const notice = page.getByTestId('conversations-unread-notice').filter({ visible: true })
    await notice.waitFor()
    assert.match(await notice.innerText(), /2 unread in this room’s chats/)
    if (name === 'phone') {
      // No rail on a phone: the header's Chats tool carries the count.
      const chats = page.locator('[data-page-header-action="chat-tool-conversations"]').filter({ visible: true })
      await page.waitForFunction(() => [...document.querySelectorAll('[data-page-header-action="chat-tool-conversations"]')]
        .some((node) => node.getBoundingClientRect().width > 0 && node.textContent.trim().endsWith('2')))
      assert.equal(await chats.count(), 1)
    }
    await notice.getByRole('button', { name: 'Show chats' }).click()
    await page.getByText('Room job 1').filter({ visible: true }).first().waitFor()
    await page.screenshot({ path: resolve(output, `${name}-room-chats-opened.png`) })
    await navigateInApp(page, room)
    await notice.waitFor()

    if (name === 'desktop') {
      const row = page.locator('[data-menu-item="row"][data-menu-label="General"]').filter({ visible: true }).first()
      await row.hover()
      await row.locator('[data-menu-part="menu"]').click()
    } else {
      const direct = page.getByRole('button', { name: 'Mark as read', exact: true }).filter({ visible: true })
      if (await direct.count() === 0) {
        await page.locator('[data-page-header-action="more"], button[aria-label^="More"]')
          .filter({ visible: true }).first().click()
      }
    }
    const markRead = page.getByRole('menuitem', { name: 'Mark as read' }).or(
      page.getByRole('button', { name: 'Mark as read', exact: true })).filter({ visible: true }).first()
    await markRead.waitFor()
    await page.screenshot({ path: resolve(output, `${name}-room-mark-read-menu.png`) })
    await markRead.click()
    await page.waitForFunction(() => !document.querySelector('[data-testid="conversations-unread-notice"]'))
    await page.waitForFunction(() => !document.querySelector('[data-testid="reply-unread-badge"]'))
    assert.ok(fixture.acknowledgements.some((read) => read.path === `/api/channels/${channels[0].id}/read`))
    await settle(page)
    await page.screenshot({ path: resolve(output, `${name}-room-marked-read.png`) })
    assert.deepEqual(errors, [])
    console.log(`unread-badges: ${name} room says what its chats hold and marks everything read`)
  } catch (error) {
    await page.screenshot({ path: resolve(output, `${name}-room-mark-read-failure.png`) })
    console.error({ errors, acknowledgements: fixture.acknowledgements })
    throw error
  } finally { await context.close() }
}

const threadsCase = async ({ browser, name, output }) => {
  // Reading a card by sight is refused here, so it stays unread for the press.
  const fixture = createUnreadFixtures('tree', { refuseSeen: true })
  const context = await openViewportContext(browser, { name, route: fixture.respond, token: 'unread-fixture' })
  const { page, errors } = await context.newPage()
  await page.routeWebSocket('**/api/activity*', (ws) => ws.onMessage(() => {}))
  try {
    await page.goto(`${ADMIN_URL}/threads`, { waitUntil: 'domcontentloaded' })
    await page.getByText('Answer for question 2', { exact: true }).first().waitFor()
    await settle(page)
    await page.screenshot({ path: resolve(output, `${name}-threads-unread.png`) })
    const markAll = page.getByRole('button', { name: 'Mark all read' }).or(
      page.getByRole('menuitem', { name: 'Mark all read' })).filter({ visible: true }).first()
    if (await markAll.count() === 0) {
      await page.locator('button[aria-label^="More"]').filter({ visible: true }).first().click()
    }
    await markAll.click()
    await page.waitForFunction(() => ![...document.querySelectorAll('button')]
      .some((node) => node.textContent.trim() === 'Mark all read' && node.getBoundingClientRect().width > 0))
    assert.ok(fixture.acknowledgements.some((read) => read.path === '/api/threads/activity/read'))
    assert.ok(!fixture.acknowledgements.some((read) => read.body?.rootMessageId === rootIds[0]),
      'the press reads the inbox, not one card at a time')
    await settle(page)
    await page.screenshot({ path: resolve(output, `${name}-threads-marked-read.png`) })
    assert.deepEqual(errors, [])
    console.log(`unread-badges: ${name} Threads Mark all read cleared the inbox`)
  } catch (error) {
    await page.screenshot({ path: resolve(output, `${name}-threads-mark-all-failure.png`) })
    console.error({ errors, acknowledgements: fixture.acknowledgements })
    throw error
  } finally { await context.close() }
}

export const markReadCases = async ({ browser, navigateInApp, output }) => {
  for (const name of ['desktop', 'phone']) {
    await roomCase({ browser, name, navigateInApp, output })
    await threadsCase({ browser, name, output })
  }
}
