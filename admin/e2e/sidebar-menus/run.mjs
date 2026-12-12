// Every menu, photographed and listed, under a label.
//
//   SIDEBAR_MENUS_LABEL=before pnpm --filter @nessie/admin test:e2e:sidebar-menus
//   …change a menu…
//   SIDEBAR_MENUS_LABEL=after pnpm --filter @nessie/admin test:e2e:sidebar-menus
//   pnpm --filter @nessie/admin test:e2e:sidebar-menus:compare before after
//
// It draws Channels, Projects, Admin, Your settings, Clients and the Documents
// tree from one fixture organisation (`fixtures.mjs`) on a desktop, on a
// phone, and on a phone inside the native shell, and writes for each a
// picture of the menu alone and its outline (`outline.mjs`). Nothing is
// asserted about how a menu looks: that is what the comparison and a pair of
// eyes are for. What is asserted is that the fixture reached the menu, so a
// comparison is never between two empty lists, and that on a desktop every
// menu's column runs the shell's full height beside the rail. The Documents
// tree once stood between the Finder's header and its status strip instead.
//
// It needs the admin server and nothing else — no API, no database.

import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { channels, conversationId, createSidebarMenuFixtures, ids } from './fixtures.mjs'
import { readOutline } from './outline.mjs'
import { labelDirectory } from './paths.mjs'

const label = process.env.SIDEBAR_MENUS_LABEL?.trim() || 'current'
const output = labelDirectory(label)
// A comma-separated list of state names, for working on one menu at a time.
const only = process.env.SIDEBAR_MENUS_ONLY?.split(',').map((name) => name.trim()).filter(Boolean)

const ASIDE = 'aside:has([data-phone-root-scroll])'
// The tree alone, not the pane that also holds the document beside it.
const TREE = '.knowledge-sidebar-tree-panel'

// Tall enough that a whole menu is on screen: the picture is of the menu, not
// of where it happened to be scrolled.
const VIEWPORTS = {
  desktop: { hasTouch: false, height: 1500, shell: false, width: 1280 },
  phone: { hasTouch: true, height: 1500, shell: false, width: 390 },
  'phone-shell': { hasTouch: true, height: 1500, shell: true, width: 390 },
}

const unreadInboxState = {
  name: 'channels-unread-inbox',
  path: `/channels/${ids.announcements}`,
  holds: ['Threads', 'Unread messages', 'Design review'],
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
const unreadFixture = createSidebarMenuFixtures({
  nonMemberChannelId: ids.general,
  unreadByChannel: Object.fromEntries(channels.map((channel) =>
    [channel.id, unreadMessages.find((item) => item.channelId === channel.id)?.unreadCount ?? 0])),
  unreadMessages,
  unreadConversations,
})

const DESKTOP_STATES = [
  {
    name: 'channels-collapsed',
    path: `/channels/${ids.announcements}`,
    holds: ['Threads', 'Watercooler', 'Design review', 'Exec', 'Designer'],
    unread: { Starred: 4, Projects: 10, 'Shared channels': 2, 'Direct messages': 6 },
  },
  unreadInboxState,
  {
    name: 'channels-shared-channel',
    path: `/channels/${ids.announcements}`,
    holds: ['Threads', 'Watercooler', 'Delivery', 'General', 'Website', 'Exec', 'CTO',
      'March invoice review', 'Jakub Rafaj'],
  },
  {
    name: 'channels-project-channel',
    path: `/channels/${ids.designReview}`,
    holds: ['Delivery', 'Design review'],
  },
  {
    name: 'channels-agent-conversation',
    path: `/channels/${ids.ctoDm}/threads/${conversationId(ids.cto, 0)}`,
    holds: ['CTO', 'March invoice review'],
  },
  {
    name: 'projects-second-board',
    path: `/projects/${ids.delivery}/board?board=${ids.sprintBoard}`,
    holds: ['Research', 'Delivery', 'Sprint board', 'Website'],
  },
  { name: 'projects-directory', path: '/projects/directory', holds: ['Delivery', 'Website'] },
  {
    // In Tree view a project's Docs tab draws no tree: its documents are
    // rows under Docs, and the open folder shows what it holds.
    name: 'projects-docs-tree',
    path: `/projects/${ids.delivery}/docs?view=tree&pageId=${ids.apiSpec}`,
    holds: ['Delivery', 'Docs (1)', 'Specs', 'API spec', 'Runbook'],
  },
  {
    name: 'admin-people',
    path: '/admin/people',
    holds: ['Agents', 'Workflows', 'Computers', 'Usage + Billing', 'Security',
      'Apps and connections', 'Profile', 'Appearance', 'People', 'AI models',
      'Clients', 'Phone numbers', 'Email addresses', 'Advanced'],
  },
  { name: 'settings-profile', path: '/settings/profile', holds: ['Profile'] },
  {
    name: 'clients-inbox-mine',
    path: '/comms/inbox?view=mine',
    holds: ['Dashboard', 'Inbox', 'Mine', 'Billing', 'Sales line', 'Contacts'],
  },
  { name: 'clients-dashboard', path: '/comms/dashboard', holds: ['Dashboard', 'Inbox'] },
  {
    name: 'documents-root',
    path: '/knowledge-base?view=tree',
    root: TREE,
    holds: ['Latest', 'My Documents', 'Delivery', 'Handbook'],
  },
  {
    name: 'documents-nested-document',
    path: `/knowledge-base/spaces/${ids.myDocuments}?view=tree&pageId=${ids.supplier}`,
    root: TREE,
    holds: ['My Documents', 'Contracts', '2026', 'Supplier agreement'],
  },
]

// On a phone a section's menu is its root page. Documents has no tree there.
const PHONE_STATES = [
  { ...DESKTOP_STATES[0], path: '/channels' },
  { ...unreadInboxState, path: '/channels' },
  { name: 'channels-root', path: '/channels', holds: ['Threads', 'Delivery', 'General', 'CTO'] },
  { name: 'projects-root', path: '/projects', holds: ['Delivery', 'Website'] },
  {
    name: 'admin-root',
    path: '/admin',
    holds: ['Agents', 'Workflows', 'Computers', 'Usage + Billing', 'Security',
      'Apps and connections', 'Profile', 'Appearance', 'People', 'AI models',
      'Clients', 'Phone numbers', 'Email addresses', 'Advanced'],
  },
  { name: 'settings-root', path: '/settings', holds: ['Profile'] },
  { name: 'clients-root', path: '/comms', holds: ['Dashboard', 'Inbox', 'Mine', 'Contacts'] },
]

const installShell = (context) => context.addInitScript(() => {
  window.__nessieNativeShell = { formFactor: 'phone', platform: 'ios' }
  window.ReactNativeWebView = { postMessage: (raw) => {
    const message = JSON.parse(raw)
    if (message.type === 'nessie:attention') window.__fixtureChannelsBadge = message.badges.channels
  } }
})

const openContext = async (browser, name, fixture) => {
  const viewport = VIEWPORTS[name]
  const context = await browser.newContext({
    deviceScaleFactor: 2,
    hasTouch: viewport.hasTouch,
    // The suite asserts and compares against the source catalogue's words.
    locale: 'en-GB',
    viewport: { height: viewport.height, width: viewport.width },
  })
  await context.addInitScript(([agentId]) => {
    window.localStorage.setItem('nessie.admin.token', 'sidebar-menus-fixture')
    window.localStorage.setItem(
      'nessie.sidebar.agent-conversations-expanded',
      JSON.stringify({ [agentId]: true }),
    )
  }, [ids.cto])
  if (viewport.shell) await installShell(context)
  await context.route('**/api/**', fixture.respond)
  return context
}

/**
 * The outline once it holds what the fixture fed it and has stopped changing:
 * reads land one after another. Rows are matched by their whole names, since
 * a name that does not fit is drawn shortened.
 */
const settledOutline = async (page, menu, holds) => {
  let previous = ''
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const outline = await menu.evaluate(readOutline)
    const labels = new Set(outline.items.map((item) => item.label))
    const now = JSON.stringify(outline.items.map((item) => [item.label, item.depth, item.expanded]))
    if (now === previous && holds.every((label) => labels.has(label))) return outline
    previous = now
    await page.waitForTimeout(350)
  }
  throw new Error(
    `the menu never settled holding ${JSON.stringify(holds)}; it last read ${previous.slice(0, 1500)}`,
  )
}

/**
 * Runs in the page: the menu's column beside the shell that holds it, which
 * runs from under the top bar to the window floor. A column that stops short
 * at either end is a panel inside a page, not the section's menu.
 */
const readColumn = (node) => {
  const box = node.getBoundingClientRect()
  const shell = document.querySelector('.admin-shell')?.getBoundingClientRect()
  return {
    bottom: Math.round(box.bottom),
    shellBottom: shell ? Math.round(shell.bottom) : null,
    shellTop: shell ? Math.round(shell.top) : null,
    top: Math.round(box.top),
  }
}

const verifyBulkRead = async (page, menu, directory, desktop) => {
  await page.route('**/api/**', unreadFixture.respond)
  let unread = unreadMessages
  let unreadThreads = 5
  const writes = []
  await page.route('**/api/**', async (route) => {
    const request = route.request()
    const { pathname } = new URL(request.url())
    if (pathname === '/api/v1/messaging/threads/activity') {
      return route.fulfill({ json: { data: { hasMore: false, items: [], unreadTotal: unreadThreads } } })
    }
    if (pathname === '/api/v1/messaging/channels/unread') {
      return route.fulfill({ json: { data: { items: unread } } })
    }
    if (pathname === '/api/v1/messaging/channels') {
      return route.fulfill({ json: { data: channels.map((channel) => ({
        ...channel, unreadCount: unread.find((item) => item.channelId === channel.id)?.unreadCount ?? 0,
      })) } })
    }
    if (pathname === '/api/v1/messaging/channels/unread/read' || pathname === '/api/v1/messaging/threads/activity/read') {
      const body = request.postDataJSON()
      writes.push({ path: pathname, body })
      if (pathname === '/api/v1/messaging/threads/activity/read') unreadThreads = 0
      else unread = body.channelIds ? unread.filter((item) => !body.channelIds.includes(item.channelId)) : []
      return route.fulfill({ json: { data: { ok: true } } })
    }
    return route.fallback()
  })
  const channelPath = desktop ? unreadInboxState.path : '/channels'
  await page.goto(`${ADMIN_URL}${channelPath}`, { waitUntil: 'domcontentloaded' })
  const threads = menu.getByRole('button', { name: /^Threads/ })
  if (desktop) {
    const project = menu.getByText('Delivery', { exact: true })
    await project.waitFor()
    assert.equal(await project.evaluate((label) => getComputedStyle(label.closest('.sidebar-menu')).userSelect), 'none')
    const channel = menu.getByRole('button', { name: /^Design review/ })
    const label = channel.locator('[data-menu-part="label"]')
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
      page.waitForResponse((response) => response.url().endsWith('/api/v1/messaging/channels/unread/read')),
      action.click(),
    ])
    assert.deepEqual(writes[0], { path: '/api/v1/messaging/channels/unread/read', body: { channelIds: [ids.designReview] } })
    await page.waitForFunction(() =>
      document.querySelector('[data-menu-label="Unread messages"] [data-menu-part="unread"]')?.textContent === '1')

    await threads.click({ button: 'right' })
    await action.waitFor()
    await page.keyboard.press('Escape')
    assert.equal(writes.length, 1)
  }
  await threads.click()
  await page.waitForURL((url) => url.pathname === '/threads')
  const markAll = page.getByRole('button', { name: 'Mark all as read', exact: true }).filter({ visible: true })
  await markAll.waitFor()
  await page.screenshot({ path: resolve(directory, 'threads-mark-all-read.png') })
  await Promise.all([
    page.waitForResponse((response) => new URL(response.url()).pathname === '/api/v1/messaging/threads/activity'
      && response.request().method() === 'GET'),
    markAll.click(),
  ])
  assert.deepEqual(writes.at(-1), { path: '/api/v1/messaging/threads/activity/read', body: {} })

  if (!desktop) {
    await page.goto(`${ADMIN_URL}${channelPath}`, { waitUntil: 'domcontentloaded' })
  }
  await menu.getByRole('button', { name: /^Unread messages/ }).click()
  await page.waitForURL((url) => url.pathname === '/unread-messages')
  await markAll.waitFor()
  await page.screenshot({ path: resolve(directory, 'messages-mark-all-read.png') })
  await markAll.click()
  await page.getByText('You are all caught up', { exact: true }).waitFor()
  assert.deepEqual(writes.at(-1), { path: '/api/v1/messaging/channels/unread/read', body: {} })
}

const capture = async (context, viewportName, state, unanswered) => {
  const page = await context.newPage()
  page.setDefaultTimeout(60_000)
  page.setDefaultNavigationTimeout(180_000)
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error).slice(0, 300)))
  await page.routeWebSocket('**/api/v1/messaging/activity*', (socket) => socket.onMessage(() => {}))
  if (state.openUnreadInbox) await page.route('**/api/**', unreadFixture.respond)
  try {
    await page.goto(`${ADMIN_URL}${state.path}`, { waitUntil: 'domcontentloaded' })
    // The section's menu is the first such column on the page; a page may
    // hold columns of its own after it (the Clients queue).
    const menu = page.locator(`${state.root ?? ASIDE}:visible`).first()
    await menu.waitFor()
    let outline = await settledOutline(page, menu, state.holds)
    const folded = Object.entries(state.unread ?? {})
    for (const [label, unread] of folded) {
      await menu.getByRole('button', { name: label, exact: true, expanded: true }).click()
      const closed = menu.getByRole('button', { name: `${label} Unread (${unread})`, exact: true, expanded: false })
      assert.equal(await closed.locator('[data-menu-part="unread"] [aria-hidden]').innerText(), String(unread))
    }
    if (folded.length) {
      await menu.locator('.sidebar-menu-collapse[data-phase="leaving"]').first().waitFor({ state: 'detached' })
      outline = await settledOutline(page, menu, folded.map(([label]) => label))
    }
    const directory = resolve(output, viewportName)
    await mkdir(directory, { recursive: true })
    await menu.screenshot({ path: resolve(directory, `${state.name}.png`) })
    for (const [label, unread] of folded) {
      await menu.getByRole('button', { name: `${label} Unread (${unread})`, exact: true }).click()
      const open = menu.getByRole('button', { name: label, exact: true, expanded: true })
      await open.waitFor()
      assert.equal(await open.locator('[data-menu-part="unread"]').count(), 0)
    }
    if (folded.length) await settledOutline(page, menu, state.holds)
    const column = viewportName === 'desktop' ? await menu.evaluate(readColumn) : null
    if (state.openUnreadInbox) {
      const entry = menu.getByRole('button', { name: /^Unread messages/ })
      assert.equal(await entry.locator('[data-menu-part="unread"]').innerText(), '8')
      if (VIEWPORTS[viewportName].shell) await page.waitForFunction(() => window.__fixtureChannelsBadge === 8)
      await entry.click()
      await page.waitForURL((url) => url.pathname === '/unread-messages')
      const inbox = page.getByRole('list', { name: 'Unread messages' })
      for (const item of unreadMessages) {
        const row = inbox.getByRole('button', { name: new RegExp(`^${item.channelLabel}`) })
        assert.ok((await row.innerText()).trimEnd().endsWith(String(item.unreadCount)), item.channelLabel)
      }
      await inbox.screenshot({ path: resolve(directory, 'unread-inbox-rows.png') })
      await inbox.getByRole('button', { name: /^Design review/ }).click()
      await page.waitForURL((url) => url.pathname === unreadMessages[0].href)
      await page.goto(`${ADMIN_URL}${state.path}`, { waitUntil: 'domcontentloaded' })
      await menu.getByRole('button', { name: /^Design review/ }).click()
      const feed = page.locator('[data-message-feed]:visible')
      const doorway = feed.getByRole('button', { name: 'Unread messages', exact: true })
      await doorway.waitFor()
      await page.screenshot({ path: resolve(directory, 'empty-channel-unread.png') })
      await doorway.click()
      await page.waitForURL((url) => url.pathname === '/unread-messages'
        && url.searchParams.get('channelId') === ids.designReview)
      await inbox.getByRole('button', { name: /Review ready/ }).waitFor()
      const older = inbox.getByRole('button', { name: /Mock-ups uploaded/ })
      await older.waitFor()
      assert.equal(await inbox.getByRole('button', { name: /Thanks for the update/ }).count(), 0)
      await older.click()
      await page.waitForURL((url) => url.pathname === unreadConversations[1].href)
      await feed.getByText('Mock-ups uploaded', { exact: true }).waitFor()
    }
    return { ...outline, column, errors, state: state.name, viewport: viewportName }
  } catch (error) {
    // What was on screen when the menu did not arrive, and what the page said.
    await mkdir(output, { recursive: true })
    const evidence = resolve(output, `failure--${viewportName}--${state.name}.png`)
    await page.screenshot({ path: evidence }).catch(() => {})
    throw new Error(
      `${viewportName}/${state.name} at ${page.url()}: ${error.message}\n`
        + `picture: ${evidence}\npage errors: ${JSON.stringify(errors)}\n`
        + `reads answered with an empty list: ${JSON.stringify(state.openUnreadInbox ? unreadFixture.unanswered() : unanswered())}`,
      { cause: error },
    )
  } finally {
    await page.close()
  }
}

const admin = await startAdmin()
const browser = await launchBrowser()
const fixture = createSidebarMenuFixtures({
  unreadByChannel: { [ids.general]: 2, [ids.watercooler]: 4, [ids.ctoDm]: 2, [ids.groupDm]: 3 },
})
const captures = []
try {
  for (const viewportName of Object.keys(VIEWPORTS)) {
    const context = await openContext(browser, viewportName, fixture)
    try {
      const states = (viewportName === 'desktop' ? DESKTOP_STATES : PHONE_STATES)
        .filter((state) => !only || only.includes(state.name))
      if (viewportName !== 'phone-shell' && (!only || only.includes('channels-bulk-read'))) {
        const page = await context.newPage()
        try {
          const directory = resolve(output, viewportName)
          await mkdir(directory, { recursive: true })
          await verifyBulkRead(page, page.locator(`${ASIDE}:visible`).first(), directory, viewportName === 'desktop')
          console.log(`sidebar menus [${label}] ${viewportName}/channels-bulk-read: passed`)
        } finally {
          await page.close()
        }
      }
      for (const state of states) {
        const result = await capture(context, viewportName, state, fixture.unanswered)
        captures.push(result)
        console.log(
          `sidebar menus [${label}] ${viewportName}/${state.name}: `
            + `${result.items.length} entries, drawn by the ${result.drawnBy}`,
        )
      }
    } finally {
      await context.close()
    }
  }
  await writeFile(
    resolve(output, 'outline.json'),
    `${JSON.stringify({ label, captures, unanswered: fixture.unanswered() }, null, 2)}\n`,
  )
  const pageErrors = captures.flatMap((item) =>
    item.errors.map((error) => `${item.viewport}/${item.state}: ${error}`))
  if (pageErrors.length > 0) {
    console.log(`sidebar menus [${label}]: page errors beside the menu —`)
    for (const error of pageErrors) console.log(`  ${error}`)
  }
  console.log(`sidebar menus [${label}]: reads the fixture answered with an empty list —`)
  for (const path of fixture.unanswered()) console.log(`  ${path}`)
  console.log(`sidebar menus [${label}]: ${captures.length} menus written to ${output}`)
  const boxedIn = captures.filter(({ column }) => column
    && (column.top !== column.shellTop || column.bottom !== column.shellBottom))
  if (boxedIn.length > 0) {
    throw new Error(`a menu's column does not run the shell's full height: ${JSON.stringify(
      boxedIn.map(({ column, state }) => ({ state, ...column })),
    )}`)
  }
} finally {
  await browser.close()
  await stopProcess(admin)
}
