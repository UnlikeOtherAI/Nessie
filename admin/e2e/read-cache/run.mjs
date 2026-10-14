import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { homedir } from 'node:os'
import { launchBrowser, openViewportContext } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { channels, createReadCacheFixtures, ids, RECENT_CONVERSATIONS, sidebar } from './fixtures.mjs'

const output = resolve(process.env.NESSIE_AUDIT_EVIDENCE_DIR
  ?? resolve(homedir(), '.nessie', 'testing', 'admin-audit-20261014'), 'read-cache')
const savedKeys = (page) => page.evaluate(() => {
  try { return Object.keys(localStorage).filter((key) => key.endsWith('nessie.read-cache.v1'))
      .map((key) => JSON.parse(localStorage.getItem(key) ?? '{}').entries?.map((entry) => entry.key))
  } catch { return 'unreadable' }
}).catch(() => 'page closed')
const savedSnapshotText = (page) => page.evaluate(() => Object.keys(localStorage)
  .filter((key) => key === 'nessie.read-cache.v1'
    || (key.startsWith('nessie.content.v1:') && key.endsWith(':nessie.read-cache.v1')))
  .map((key) => localStorage.getItem(key)).join('\n'))
const sidebarText = (page) => page.locator('.admin-sidebar-nav .admin-sidebar-scroll').innerText()

/**
 * A reload restores product reads while people and team/channel labels wait
 * for live authorized reads. The refreshed sidebar retains its prior contents. Also pins the tree's contents for a
 * reader who prefers Tree: the DM's own conversations from the last two days
 * (four here), then Load more, which shows ten more in place and, when those
 * reach past the first page of fifteen, asks for the next.
 */
const sidebarReload = async (browser) => {
  const fixture = createReadCacheFixtures()
  const context = await openViewportContext(browser, { name: 'desktop', route: fixture.respond, token: 'read-cache-fixture' })
  const { page, errors } = await context.newPage()
  await page.routeWebSocket('**/api/activity*', (ws) => ws.onMessage(() => {}))
  try {
    await page.goto(`${ADMIN_URL}/channels/${channels[0].id}`, { timeout: 120_000, waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: 'Expand conversations with CTO' }).click()
    await page.getByText(`Saved conversation ${RECENT_CONVERSATIONS}`, { exact: true }).waitFor()
    assert.equal(await page.getByText(`Saved conversation ${RECENT_CONVERSATIONS + 1}`, { exact: true }).count(), 0,
      'the tree opens with what was said in the last two days, and no more')
    await page.getByTestId('agent-conversation-load-more').waitFor()
    assert.ok(fixture.conversationQueries.some((query) =>
      query.includes(`channelId=${sidebar.dmId}`) && query.includes('limit=15')), 'the tree asks for the DM\'s own first fifteen')
    await page.locator('#sidebar-nav-starred').getByText('Jakub Rafaj', { exact: true }).waitFor()
    await page.waitForFunction((last) => Object.keys(localStorage).some((key) =>
      key.endsWith('nessie.read-cache.v1') && localStorage.getItem(key)?.includes(`Saved conversation ${last}`)),
    RECENT_CONVERSATIONS)
    const snapshot = await savedSnapshotText(page)
    assert.ok(!snapshot.includes('Jakub Rafaj'), 'human profiles stay off disk')
    assert.ok(snapshot.includes('Chief technology officer'), 'product agent data still persists')
    const settled = await sidebarText(page)
    const composer = page.locator('[contenteditable="true"][data-placeholder^="Message #General"]')
    await composer.fill('Unsent route draft survives lookup recovery')
    await page.waitForFunction(() => Object.keys(localStorage).some((key) =>
      localStorage.getItem(key)?.includes('Unsent route draft survives lookup recovery')))
    assert.ok(!(await savedSnapshotText(page)).includes('Preview 1'),
      'a conversation preview never reaches the disk')

    fixture.holdAll()
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => Object.keys(localStorage).some((key) =>
      key.endsWith('nessie.read-cache.v1') && localStorage.getItem(key)?.includes('Saved conversation')))
    assert.equal(await page.locator('#sidebar-nav-starred').getByText('Jakub Rafaj', { exact: true }).count(), 0)
    for (const held of ['/api/agents', '/api/favorites', '/api/users']) {
      assert.ok(fixture.pending.includes(held), `${held} is still held on the network`)
    }
    await page.screenshot({ path: resolve(output, 'desktop-cached-sidebar.png') })
    assert.equal(await page.getByText('There are no projects in this team yet.', { exact: true }).count(), 0)
    assert.equal(await page.getByText('There are no shared channels yet.', { exact: true }).count(), 0)
    await page.getByTestId('channel-lookup-boundary').waitFor()
    assert.equal(await page.getByText('No messages yet. Send the first message to start this thread.',
      { exact: true }).count(), 0, 'a pending channel lookup is not an empty conversation')
    assert.equal(await page.getByRole('button', { name: 'Members (0)', exact: true }).count(), 0)
    assert.ok(!(await savedSnapshotText(page)).includes('Jakub Rafaj'), 'reload cannot restore a disk profile')
    fixture.unavailableDirectories(true)
    fixture.release()
    const projectRetry = page.locator('#sidebar-nav-projects').getByRole('button', { name: 'Retry', exact: true })
    const channelRetry = page.locator('#sidebar-nav-channels').getByRole('button', { name: 'Retry', exact: true })
    await projectRetry.waitFor({ timeout: 60_000 })
    await channelRetry.waitFor({ timeout: 60_000 })
    await page.getByTestId('channel-lookup-boundary').getByRole('button', { name: 'Retry', exact: true }).waitFor()
    await page.screenshot({ path: resolve(output, 'desktop-directory-retry.png') })
    fixture.unavailableDirectories(false)
    await projectRetry.click()
    await page.locator('#sidebar-nav-starred').getByText('Jakub Rafaj', { exact: true }).waitFor()
    await projectRetry.waitFor({ state: 'detached' })
    await channelRetry.waitFor({ state: 'detached' })
    await page.getByTestId('channel-lookup-boundary').waitFor({ state: 'detached' })
    await page.getByText('General saved message', { exact: true }).waitFor()
    assert.equal(await composer.innerText(), 'Unsent route draft survives lookup recovery')
    assert.equal(fixture.messageWrites.length, 0, 'lookup recovery requires no user send')
    await page.waitForTimeout(2_000)
    assert.equal(await sidebarText(page), settled, 'live canonical reads restore the authorized people and team UI')

    // Load more shows ten more than are shown, in place, and stays on the page.
    const before = page.url()
    await page.getByTestId('agent-conversation-load-more').click()
    await page.getByText(`Saved conversation ${RECENT_CONVERSATIONS + 10}`, { exact: true }).waitFor()
    assert.equal(await page.getByText(`Saved conversation ${RECENT_CONVERSATIONS + 11}`, { exact: true }).count(), 0,
      'Load more shows ten more, not everything')
    assert.equal(page.url(), before, 'Load more does not leave the page')
    // Ten more still fit the fifteen loaded, so no page was asked for yet; the
    // next ten reach past them, and the second page arrives with the cursor.
    assert.ok(!fixture.conversationQueries.some((query) => query.includes('cursor=')), 'the first ten more cost no request')
    await page.getByTestId('agent-conversation-load-more').click()
    await page.getByText('Saved conversation 20', { exact: true }).waitFor()
    await page.getByTestId('agent-conversation-load-more').waitFor({ state: 'detached' })
    assert.ok(fixture.conversationQueries.some((query) => query.includes('cursor=15')), 'the second page was asked for')
    await page.screenshot({ path: resolve(output, 'desktop-tree-loaded.png') })

    // In Tree the DM's page has no conversations column: the menu lists them.
    await page.locator('.sidebar-menu-row[data-menu-expanded] > button[data-menu-part="link"]', { hasText: 'CTO' }).first().click()
    await page.waitForURL(`**/channels/${sidebar.dmId}`)
    await page.getByTestId('agent-session-home').waitFor()
    assert.equal(await page.getByTestId('agent-conversations-column').count(), 0, 'Tree draws no conversations column')
    assert.ok(/in the menu/.test(await page.getByTestId('agent-session-home').innerText()), 'the home points at the menu')
    await page.screenshot({ path: resolve(output, 'desktop-dm-home-tree.png') })
    assert.deepEqual(errors, [])
    console.log('read-cache: product snapshots exclude people; live reads restore sidebar; Load more reveals ten at a time')
  } catch (error) {
    // The screen as it failed, before any held read is let through.
    await page.screenshot({ path: resolve(output, 'desktop-sidebar-failure.png') })
    console.error({ errors, pending: fixture.pending, recentCalls: fixture.calls.slice(-25),
      saved: JSON.stringify(await savedKeys(page)),
    })
    fixture.release()
    throw error
  } finally { await context.close() }
}

/**
 * For a reader who prefers Classic, the default, the same DM keeps its
 * conversations in its own page — the column, at this width — and its row in
 * the Channels menu is a plain row with nothing under it.
 */
const classicDm = async (browser) => {
  const fixture = createReadCacheFixtures({ navigationStyle: 'classic' })
  const context = await openViewportContext(browser, { name: 'desktop', route: fixture.respond, token: 'read-cache-fixture' })
  const { page, errors } = await context.newPage()
  await page.routeWebSocket('**/api/activity*', (ws) => ws.onMessage(() => {}))
  try {
    await page.goto(`${ADMIN_URL}/channels/${sidebar.dmId}`, { timeout: 120_000, waitUntil: 'domcontentloaded' })
    await page.getByTestId('agent-conversations-column').getByText('Saved conversation 20', { exact: true })
      .waitFor({ timeout: 60_000 })
    assert.equal(await page.getByRole('button', { name: 'Expand conversations with CTO' }).count(), 0,
      'the DM\'s row in the menu has nothing under it')
    assert.equal(await page.getByTestId('agent-session-sidebar-row').count(), 0, 'and the menu lists no conversation')
    assert.ok(fixture.conversationQueries.some((query) => query.includes('limit=30')),
      'the column asks for its own page of thirty')
    assert.ok(!fixture.conversationQueries.some((query) => query.includes('limit=15')), 'and the menu asks for none')
    assert.ok(/on the left/.test(await page.getByTestId('agent-session-home').innerText()), 'the home points at the column')
    await page.screenshot({ path: resolve(output, 'desktop-dm-classic.png') })
    assert.deepEqual(errors, [])
    console.log('read-cache: Classic keeps the DM\'s conversations in its own column and its menu row plain')
  } catch (error) {
    await page.screenshot({ path: resolve(output, 'desktop-classic-failure.png') })
    console.error({ errors, recentCalls: fixture.calls.slice(-25), conversationQueries: fixture.conversationQueries })
    throw error
  } finally { await context.close() }
}
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  assert.ok((await fetch(ADMIN_URL).then((response) => response.text())).includes('@vite/client'))
  await mkdir(output, { recursive: true })
  await sidebarReload(browser)
  await classicDm(browser)
  for (const name of ['desktop', 'phone']) {
    const fixture = createReadCacheFixtures()
    const context = await openViewportContext(browser, { name, route: fixture.respond, token: 'read-cache-fixture' })
    const { page, errors } = await context.newPage()
    await page.routeWebSocket('**/api/activity*', (ws) => ws.onMessage(() => {}))
    const go = (path) => page.goto(`${ADMIN_URL}${path}`, { timeout: 120_000, waitUntil: 'domcontentloaded' })
    try {
      await go(`/projects/${ids.project}/board`)
      await page.getByText('Saved delivery ticket', { exact: true }).waitFor({ timeout: 120_000 })
      console.log(`read-cache: ${name} initial board rendered`)
      await page.waitForFunction(() => Object.keys(localStorage).some((key) => key.endsWith('nessie.read-cache.v1') && localStorage.getItem(key)?.includes('Saved delivery ticket')))
      fixture.hold()
      fixture.update()
      await page.reload({ waitUntil: 'domcontentloaded' })
      await page.getByText('Saved delivery ticket', { exact: true }).waitFor()
      await page.getByText('Assignee', { exact: true }).waitFor()
      assert.ok(fixture.pending.some((path) => path.endsWith('/tasks')), 'board refresh is blocked on the network')
      assert.equal(await page.locator('[data-skeleton="board"]').count(), 0)
      await page.screenshot({ path: resolve(output, `${name}-cached-board.png`) })
      fixture.release()
      await page.getByText('Updated delivery ticket', { exact: true }).waitFor()
      await page.getByText('Canonical assignee', { exact: true }).waitFor()
      await page.screenshot({ path: resolve(output, `${name}-updated-board.png`) })
      console.log(`read-cache: ${name} saved board and background replacement verified`)

      await go(`/channels/${channels[0].id}`)
      await page.getByText('General saved message', { exact: true }).waitFor()
      // Use the app's actual router for warm back/forward navigation.
      await page.evaluate(async (id) => {
        const { router } = await import('/src/router.tsx')
        await router.navigate(`/channels/${id}`)
      }, channels[1].id)
      await page.getByText('Planning saved message', { exact: true }).waitFor()
      fixture.hold()
      await page.evaluate(async (id) => {
        const { router } = await import('/src/router.tsx')
        await router.navigate(`/channels/${id}`)
      }, channels[0].id)
      await page.getByText('General saved message', { exact: true }).waitFor()
      assert.equal(await page.locator('[data-skeleton="feed"]').count(), 0,
        'warm navigation keeps cached messages visible while read-receipt refreshes are held')
      await page.screenshot({ path: resolve(output, `${name}-warm-channel.png`) })
      fixture.release()

      await go(`/projects/${ids.project}/board`)
      await page.getByText('Updated delivery ticket', { exact: true }).waitFor()
      await page.waitForFunction(() => Object.keys(localStorage).some((key) => key.endsWith('nessie.read-cache.v1') && localStorage.getItem(key)?.includes('Updated delivery ticket')))
      fixture.switchUser()
      fixture.hold()
      await page.reload({ waitUntil: 'domcontentloaded' })
      await page.getByText('Loading boards…', { exact: true }).waitFor()
      assert.equal(await page.getByText('Updated delivery ticket', { exact: true }).count(), 0,
        'a different authenticated person cannot see the prior snapshot')
      fixture.release()
      await page.getByText('Updated delivery ticket', { exact: true }).waitFor()
      assert.deepEqual(errors, [])
      console.log(`read-cache: ${name} reload, background refresh, warm channel and account isolation passed`)
    } catch (error) {
      await page.screenshot({ path: resolve(output, `${name}-failure.png`) })
      console.error({
        errors, pending: fixture.pending, recentCalls: fixture.calls.slice(-25), saved: await savedKeys(page),
      })
      fixture.release()
      throw error
    } finally { await context.close() }
  }
} finally {
  await browser.close()
  await stopProcess(admin)
}
