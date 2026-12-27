// What is unread, as Channels says it: the live rows of the menu's Inbox
// group, the page behind them, and marking it read from each place.
//
// The menu's one "Unread messages" row gave way to a row per place that holds
// something unread, and `/unread-messages` and `/threads` to pages under
// `/channels/inbox` (docs/plans/2026-12-07-channels-inbox/overview.md, "Locked
// rulings" 2 to 4; docs/navigation/overview.md).

import assert from 'node:assert/strict'
import { resolve } from 'node:path'

import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { channels, createSidebarMenuFixtures, ids, projects, UNREAD_THREADS } from './fixtures.mjs'
import { inboxUnread } from './inbox-unread.mjs'

const groupDm = channels.find((channel) => channel.id === ids.groupDm)

export const unreadInboxState = {
  name: 'channels-unread-inbox',
  path: `/channels/${ids.announcements}`,
  holds: ['Threads', 'Projects', 'Direct', 'Design review', groupDm.label],
  openUnreadInbox: true,
}

const unreadConversations = [0, 1].map((index) => ({
  channelId: ids.designReview,
  channelLabel: 'Design review',
  href: `/channels/${ids.designReview}/threads/33333333-3333-4333-8333-00000000200${index}`,
  latestMessage: { content: ['Review ready', 'Mock-ups uploaded'][index],
    createdAt: new Date(Date.now() - index * 60_000).toISOString() },
  unreadCount: index === 0 ? 4 : 3,
}))
const unreadMessages = [ids.designReview, ids.groupDm].map((id, index) => {
  const channel = channels.find((room) => room.id === id)
  return {
    channelId: id, channelLabel: channel.label,
    href: index === 0 ? unreadConversations[0].href : `/channels/${id}/threads/${channel.defaultThreadId}`,
    latestMessage: index === 0 ? unreadConversations[0].latestMessage
      : { content: 'Thanks for the update', createdAt: new Date(Date.now() - 60_000).toISOString() },
    unreadCount: index === 0 ? 7 : 1,
  }
})
export const unreadFixture = createSidebarMenuFixtures({
  nonMemberChannelId: ids.general,
  unreadByChannel: Object.fromEntries(channels.map((channel) =>
    [channel.id, unreadMessages.find((item) => item.channelId === channel.id)?.unreadCount ?? 0])),
  unreadMessages,
  unreadConversations,
})

// Each Inbox row and the number beside it, in the order they stand.
const PROJECT_ROWS = [['Projects', '7'], ['Delivery', '7'], ['Design review', '7']]
const DIRECT_ROWS = [['Direct', '1'], [groupDm.label, '1']]
const inboxWith = (threads, ...rest) => [['Connect email', null], ['Threads', threads], ...rest]

/** Waits until the menu's Inbox holds exactly these rows. */
const expectInbox = async (page, menu, expected) => {
  const rows = menu.locator('#sidebar-nav-inbox [data-menu-item="row"]')
  let held = []
  for (let attempt = 0; attempt < 100; attempt += 1) {
    held = await rows.evaluateAll((nodes) => nodes.map((row) => [
      row.getAttribute('data-menu-label'), row.querySelector('[data-menu-part="unread"]')?.textContent ?? null,
    ]))
    if (JSON.stringify(held) === JSON.stringify(expected)) return
    await page.waitForTimeout(150)
  }
  assert.deepEqual(held, expected, 'the Inbox rows of the menu')
}

/** From the menu to everything unread, through the Inbox's own overview. */
const openUnreadPage = async (page, menu) => {
  await menu.getByRole('button', { name: 'Open Inbox overview', exact: true }).click()
  await page.waitForURL((url) => url.pathname === '/channels/inbox')
  await page.getByRole('button', { name: 'See all unread', exact: true }).filter({ visible: true }).click()
  await page.waitForURL((url) => url.pathname === '/channels/inbox/unread')
}

/** One unread channel on that page, and the card of the place it belongs to. */
const unreadRow = (page, label) =>
  page.getByRole('listitem').filter({ hasText: label }).filter({ visible: true })
const unreadCard = (page, label) => unreadRow(page, label).locator('xpath=ancestor::ul/parent::div')

/** A room of a project is named with its "#", a direct message without. */
const unreadName = (item) => item.channelId === ids.designReview ? `#${item.channelLabel}` : item.channelLabel

const filterUnread = async (page, name) => {
  const trigger = page.getByRole('button', { name: 'Filter unread channels', exact: true })
  if (await trigger.isVisible()) {
    await trigger.click()
    await page.getByRole('option', { name, exact: true }).click()
  } else {
    await page.getByRole('tablist', { name: 'Filter unread channels' })
      .getByRole('tab', { name, exact: true }).click()
  }
}

export const walkUnreadInbox = async ({ desktop, directory, menu, page, shell, state }) => {
  await expectInbox(page, menu, inboxWith(String(UNREAD_THREADS), ...PROJECT_ROWS, ...DIRECT_ROWS))
  if (shell) await page.waitForFunction(() => window.__fixtureChannelsBadge === 8)

  await openUnreadPage(page, menu)
  for (const item of unreadMessages) {
    const row = unreadRow(page, unreadName(item))
    await row.getByText(item.latestMessage.content, { exact: true }).waitFor()
    assert.equal(await row.getByText(String(item.unreadCount), { exact: true }).count(), 1, item.channelLabel)
  }
  await page.screenshot({ path: resolve(directory, 'unread-inbox-rows.png') })
  // Beside the list there is room to read it first; a phone goes straight there.
  await unreadRow(page, '#Design review').getByRole('button', { name: /^#Design review/ }).click()
  if (desktop) {
    const preview = page.getByRole('complementary').filter({ hasText: 'Open conversation' })
    await preview.getByText('Review ready', { exact: true }).waitFor()
    await filterUnread(page, 'Shared')
    await page.getByText('You are all caught up', { exact: true }).waitFor()
    assert.equal(await preview.count(), 0, 'no project preview in an empty Shared section')
    assert.equal(await page.getByRole('button', { name: 'Mark all as read', exact: true }).count(), 0)
    await filterUnread(page, 'All')
    await unreadRow(page, '#Design review').getByRole('button', { name: /^#Design review/ }).click()
    await preview.getByRole('button', { name: 'Open conversation', exact: true }).click()
  }
  await page.waitForURL((url) => url.pathname === unreadMessages[0].href)

  await page.goto(`${ADMIN_URL}${state.path}`, { waitUntil: 'domcontentloaded' })
  await menu.locator('#sidebar-nav-projects').getByRole('button', { name: /^Design review/ }).click()
  const feed = page.locator('[data-message-feed]:visible')
  const doorway = feed.getByRole('button', { name: 'Unread messages', exact: true })
  await doorway.waitFor()
  await page.screenshot({ path: resolve(directory, 'empty-channel-unread.png') })
  await doorway.click()
  await page.waitForURL((url) => url.pathname === '/channels/inbox/unread'
    && url.searchParams.get('channelId') === ids.designReview)
  const inbox = page.getByRole('list', { name: 'Unread messages' })
  await inbox.getByRole('button', { name: /Review ready/ }).waitFor()
  const older = inbox.getByRole('button', { name: /Mock-ups uploaded/ })
  await older.waitFor()
  assert.equal(await inbox.getByRole('button', { name: /Thanks for the update/ }).count(), 0)
  await older.click()
  await page.waitForURL((url) => url.pathname === unreadConversations[1].href)
  await feed.getByText('Mock-ups uploaded', { exact: true }).waitFor()
}

const MARK_READ = '/api/v1/messaging/channels/inbox/mark-read'
const READ_CHANNELS = '/api/v1/messaging/channels/unread/read'
const READ_THREADS = '/api/v1/messaging/threads/activity/read'

/** The organisation's unread, which each write leaves smaller. */
const serveUnread = async (page) => {
  await page.route('**/api/**', unreadFixture.respond)
  let unread = unreadMessages
  let threadsUnreadTotal = UNREAD_THREADS
  const writes = []
  const read = (path, body) => {
    if (path === READ_THREADS || body.scope === 'threads') threadsUnreadTotal = 0
    else if (path === READ_CHANNELS) {
      unread = body.channelIds ? unread.filter((item) => !body.channelIds.includes(item.channelId)) : []
    } else {
      unread = unread.filter((item) => {
        const room = channels.find((channel) => channel.id === item.channelId)
        if (body.scope === 'channel') return item.channelId !== body.channelId
        return body.scope === 'direct' ? room.type !== 'dm' : room.projectId !== body.projectId || room.type === 'dm'
      })
    }
  }
  const answer = (path) => {
    if (path === '/api/v1/messaging/threads/activity') {
      return { hasMore: false, items: [], unreadTotal: threadsUnreadTotal }
    }
    if (path === '/api/v1/messaging/channels/inbox/unread') {
      return inboxUnread({ channels, projects, threadsUnreadTotal, unreadMessages: unread })
    }
    if (path === '/api/v1/messaging/channels/unread') return { items: unread }
    if (path === '/api/v1/messaging/channels') {
      return channels.map((channel) => ({
        ...channel, unreadCount: unread.find((item) => item.channelId === channel.id)?.unreadCount ?? 0,
      }))
    }
    return undefined
  }
  await page.route('**/api/**', async (route) => {
    const request = route.request()
    const { pathname } = new URL(request.url())
    if ([MARK_READ, READ_CHANNELS, READ_THREADS].includes(pathname)) {
      const body = request.postDataJSON()
      writes.push({ path: pathname, body })
      read(pathname, body)
      return route.fulfill({ json: { data: { ok: true } } })
    }
    const data = answer(pathname)
    return data === undefined ? route.fallback() : route.fulfill({ json: { data } })
  })
  return writes
}

/** Marks read from the menu's own row, with the pointer and with the keyboard. */
const markChannelReadFromMenu = async (page, menu, directory, writes) => {
  const ordinary = menu.locator('#sidebar-nav-projects')
  const project = ordinary.getByText('Delivery', { exact: true })
  await project.waitFor()
  assert.equal(await project.evaluate((label) => getComputedStyle(label.closest('.sidebar-menu')).userSelect), 'none')
  const channel = ordinary.getByRole('button', { name: /^Design review/ })
  const label = channel.locator('[data-menu-part="label"]')
  // The rows above it arrive with their own reads and push it down.
  await expectInbox(page, menu, inboxWith(String(UNREAD_THREADS), ...PROJECT_ROWS, ...DIRECT_ROWS))
  const box = await label.boundingBox()
  assert.ok(box)
  await page.mouse.move(box.x + 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2, { steps: 8 })
  // Release outside the row to avoid a click after the drag.
  await page.mouse.move(box.x + box.width - 2, box.y + box.height + 5)
  await page.mouse.up()
  assert.equal(await page.evaluate(() => window.getSelection()?.toString()), '')
  await channel.click({ button: 'right' })
  const action = page.getByRole('menuitem', { name: 'Mark all as read' })
  await action.waitFor()
  await page.screenshot({ path: resolve(directory, 'channel-read-menu.png') })
  await page.keyboard.press('Escape')
  assert.equal(writes.length, 0)
  await channel.focus()
  await channel.press('Shift+F10')
  await Promise.all([
    page.waitForResponse((response) => response.url().endsWith(READ_CHANNELS)),
    action.click(),
  ])
  assert.deepEqual(writes[0], { path: READ_CHANNELS, body: { channelIds: [ids.designReview] } })
  // The Inbox keeps no row for a place with nothing unread.
  await expectInbox(page, menu, inboxWith(String(UNREAD_THREADS), ...DIRECT_ROWS))

  await menu.getByRole('button', { name: /^Threads/ }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Mark section read' }).waitFor()
  await page.keyboard.press('Escape')
  assert.equal(writes.length, 1)
}

export const verifyBulkRead = async (page, menu, directory, desktop) => {
  const writes = await serveUnread(page)
  const channelPath = desktop ? unreadInboxState.path : '/channels'
  await page.goto(`${ADMIN_URL}${channelPath}`, { waitUntil: 'domcontentloaded' })
  if (desktop) await markChannelReadFromMenu(page, menu, directory, writes)

  await menu.getByRole('button', { name: /^Threads/ }).click()
  await page.waitForURL((url) => url.pathname === '/channels/inbox/threads')
  const markAll = page.getByRole('button', { name: 'Mark all as read', exact: true }).filter({ visible: true })
  await markAll.waitFor()
  await page.screenshot({ path: resolve(directory, 'threads-mark-all-read.png') })
  await Promise.all([
    page.waitForResponse((response) => new URL(response.url()).pathname === '/api/v1/messaging/threads/activity'
      && response.request().method() === 'GET'),
    markAll.click(),
  ])
  assert.deepEqual(writes.at(-1), { path: READ_THREADS, body: {} })

  if (!desktop) await page.goto(`${ADMIN_URL}${channelPath}`, { waitUntil: 'domcontentloaded' })
  await expectInbox(page, menu, inboxWith(null, ...desktop ? [] : PROJECT_ROWS, ...DIRECT_ROWS))
  await openUnreadPage(page, menu)
  // Each place is marked read by itself: a project, the direct messages, or
  // one channel of either.
  await unreadRow(page, groupDm.label).waitFor()
  await page.screenshot({ path: resolve(directory, 'messages-mark-all-read.png') })
  const mark = (place, name) => Promise.all([
    page.waitForResponse((response) => response.url().endsWith(MARK_READ)),
    place.getByRole('button', { name, exact: true }).click(),
  ])
  if (desktop) {
    const preview = page.getByRole('complementary').filter({ hasText: 'Open conversation' })
    await unreadRow(page, groupDm.label).getByRole('button', { name: /Thanks for the update/ }).click()
    await preview.getByText('Thanks for the update', { exact: true }).waitFor()
    await mark(unreadCard(page, groupDm.label), 'Mark all as read')
    await preview.waitFor({ state: 'detached' })
  } else {
    await mark(unreadCard(page, '#Design review'), 'Mark all as read')
    assert.deepEqual(writes.at(-1), { path: MARK_READ, body: { scope: 'project', projectId: ids.delivery } })
    await unreadRow(page, '#Design review').waitFor({ state: 'detached' })
    await mark(unreadRow(page, groupDm.label), 'Mark read')
  }
  await page.locator('[data-phone-navigation-layer="current"]')
    .getByText('You are all caught up', { exact: true }).waitFor()
  assert.deepEqual(writes.at(-1), {
    path: MARK_READ, body: desktop ? { scope: 'direct' } : { scope: 'channel', channelId: ids.groupDm },
  })
  if (!desktop) await page.goto(`${ADMIN_URL}${channelPath}`, { waitUntil: 'domcontentloaded' })
  await expectInbox(page, menu, inboxWith(null))
}
