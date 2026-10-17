import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser, openViewportContext } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { channels, createReadCacheFixtures, ids, RECENT_CONVERSATIONS, sidebar } from './fixtures.mjs'

const output = resolve(REPO_ROOT, 'e2e/screenshots/read-cache')
const readCacheKey = (page, userId = ids.user) => page.evaluate(({ userId, orgId, teamId }) => {
  const prefix = 'nessie.content.v1:'
  const suffix = ':nessie.read-cache.v2'
  return Object.keys(localStorage).find((key) => {
    if (!key.startsWith(prefix) || !key.endsWith(suffix)) return false
    try {
      const scope = JSON.parse(decodeURIComponent(key.slice(prefix.length, -suffix.length)))
      return Array.isArray(scope) && scope[1] === userId
        && scope[2] === orgId && scope[3] === teamId
    } catch { return false }
  }) ?? null
}, { userId, orgId: ids.org, teamId: ids.team })
const waitForSnapshot = (page, expected, userId = ids.user) =>
  page.waitForFunction(({ userId, orgId, teamId, expected }) => {
  const prefix = 'nessie.content.v1:'
  const suffix = ':nessie.read-cache.v2'
  const key = Object.keys(localStorage).find((candidate) => {
    if (!candidate.startsWith(prefix) || !candidate.endsWith(suffix)) return false
    try {
      const scope = JSON.parse(decodeURIComponent(candidate.slice(prefix.length, -suffix.length)))
      return Array.isArray(scope) && scope[1] === userId
        && scope[2] === orgId && scope[3] === teamId
    } catch { return false }
  })
  return Boolean(key && localStorage.getItem(key)?.includes(expected))
  }, { userId, orgId: ids.org, teamId: ids.team, expected })
const snapshotText = async (page, userId = ids.user) =>
  page.evaluate((key) => localStorage.getItem(key) ?? '', await readCacheKey(page, userId))
const savedKeys = async (page) => page.evaluate((key) => {
  try { return JSON.parse(localStorage.getItem(key) ?? '{}').entries?.map((entry) => entry.key) } catch { return 'unreadable' }
}, await readCacheKey(page)).catch(() => 'page closed')
const sidebarText = (page) => page.locator('.admin-sidebar-nav .admin-sidebar-scroll').innerText()

/**
 * A reload paints the Channels sidebar the reader left — starred colleague,
 * agent DM, and that DM's expanded conversations — before any read answers,
 * and the answers change nothing on screen. Also pins the tree's contents for a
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
    await waitForSnapshot(page, `Saved conversation ${RECENT_CONVERSATIONS}`)
    const scopedReadKey = await readCacheKey(page)
    assert.ok(scopedReadKey, 'the snapshot uses the selected-team scoped storage key')
    const favoriteSnapshot = await page.evaluate((key) => {
      const snapshot = JSON.parse(localStorage.getItem(key) ?? '{}')
      return snapshot.entries?.find((entry) => JSON.stringify(entry.key) === JSON.stringify(['favorites']))?.data
    }, scopedReadKey)
    assert.deepEqual(favoriteSnapshot?.map(({ targetId, targetType }) => ({ targetId, targetType })), [
      { targetId: sidebar.personId, targetType: 'user' },
    ], 'the scoped snapshot retains the favorite that supplies the Starred row')
    await page.waitForFunction((key) => {
      const saved = localStorage.getItem(key) ?? ''
      return saved.includes('Chief technology officer') && !saved.includes('Jakub Rafaj')
    }, scopedReadKey)
      .catch(async (error) => {
        const storage = await page.evaluate(() => ({
          keys: Object.keys(localStorage),
        }))
        throw new Error(`${error.message}\ncanonical read cache key: ${scopedReadKey}\nread cache storage: ${JSON.stringify(storage)}`)
      })
    const settled = await sidebarText(page)
    assert.ok(!(await snapshotText(page)).includes('Preview 1'),
      'a conversation preview never reaches the disk')

    fixture.holdAll()
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByText(`Saved conversation ${RECENT_CONVERSATIONS}`, { exact: true }).waitFor()
    const painted = await sidebarText(page)
    for (const held of ['/api/agents', '/api/favorites', '/api/users',
      `/api/agents/${sidebar.agentId}/conversation-summaries`]) {
      assert.ok(fixture.pending.includes(held), `${held} is still held on the network`)
    }
    await page.screenshot({ path: resolve(output, 'desktop-cached-sidebar.png') })
    assert.ok(fixture.pending.includes('/api/users'), 'person labels still wait for the live directory read')
    const cachedWithoutLiveProfile = settled.replace('STARRED\nJR\nJakub Rafaj\n', '')
    assert.notEqual(cachedWithoutLiveProfile, settled, 'the fixture includes one live-only starred profile')
    assert.equal(painted, cachedWithoutLiveProfile,
      'saved product rows restore while the starred identity label waits for the live directory')
    fixture.release()
    await page.waitForTimeout(2_000)
    assert.equal(await sidebarText(page), settled, 'the live answers change nothing on screen')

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
    console.log('read-cache: desktop sidebar painted from disk, unchanged by live reads; Load more reveals ten at a time')
  } catch (error) {
    // The screen as it failed, before any held read is let through.
    await page.screenshot({ path: resolve(output, 'desktop-sidebar-failure.png') })
    console.error({
      errors, pending: fixture.pending, recentCalls: fixture.calls.slice(-25), saved: await savedKeys(page),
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
  const conversationResponses = []
  page.on('response', async (response) => {
    if (!new URL(response.url()).pathname.endsWith('/conversations')) return
    conversationResponses.push({ status: response.status(), body: (await response.text()).slice(0, 2_000) })
  })
  await page.routeWebSocket('**/api/activity*', (ws) => ws.onMessage(() => {}))
  try {
    await page.goto(`${ADMIN_URL}/channels/${sidebar.dmId}`, { timeout: 120_000, waitUntil: 'domcontentloaded' })
    try {
      await page.getByTestId('agent-conversations-column').getByText('Saved conversation 20', { exact: true })
        .waitFor({ timeout: 60_000 })
    } catch (error) {
      await page.screenshot({ path: resolve(output, 'classic-dm-failure.png') })
      throw new Error(`${error.message}\nfixture calls: ${JSON.stringify(fixture.calls.slice(-25))}`
        + `\nconversation queries: ${JSON.stringify(fixture.conversationQueries)}`
        + `\nconversation responses: ${JSON.stringify(conversationResponses)}`
        + `\npage errors: ${JSON.stringify(errors)}`
        + `\nbody: ${(await page.locator('main').innerText()).slice(0, 1800)}`)
    }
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
      await waitForSnapshot(page, 'Saved delivery ticket')
      fixture.hold()
      fixture.update()
      await page.reload({ waitUntil: 'domcontentloaded' })
      await page.getByText('Saved delivery ticket', { exact: true }).waitFor()
      assert.ok(fixture.pending.some((path) => path.endsWith('/tasks')), 'board refresh is blocked on the network')
      assert.equal(await page.locator('[data-skeleton="board"]').count(), 0)
      await page.screenshot({ path: resolve(output, `${name}-cached-board.png`) })
      fixture.release()
      await page.getByText('Updated delivery ticket', { exact: true }).waitFor()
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
      const before = fixture.calls.filter((path) => path.endsWith('/messages')).length
      await page.evaluate(async (id) => {
        const { router } = await import('/src/router.tsx')
        await router.navigate(`/channels/${id}`)
      }, channels[0].id)
      await page.getByText('General saved message', { exact: true }).waitFor()
      assert.equal(fixture.calls.filter((path) => path.endsWith('/messages')).length, before,
        'revisiting a fresh conversation requires no duplicate history request')
      await page.screenshot({ path: resolve(output, `${name}-warm-channel.png`) })
      fixture.release()

      await go(`/projects/${ids.project}/board`)
      await page.getByText('Updated delivery ticket', { exact: true }).waitFor()
      await waitForSnapshot(page, 'Updated delivery ticket')
      fixture.switchUser()
      fixture.hold()
      await page.reload({ waitUntil: 'domcontentloaded' })
      await page.getByText('Loading boards…', { exact: true }).waitFor()
      assert.equal(await page.getByText('Updated delivery ticket', { exact: true }).count(), 0,
        'a different authenticated person cannot see the prior snapshot')
      assert.equal(await snapshotText(page), '', 'the prior selected-team read snapshot is purged on authority switch')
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
