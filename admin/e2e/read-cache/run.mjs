import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser, openViewportContext } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { channels, createReadCacheFixtures, ids, sidebar } from './fixtures.mjs'

const output = resolve(REPO_ROOT, 'e2e/screenshots/read-cache')
const savedKeys = (page) => page.evaluate(() => {
  try { return JSON.parse(localStorage.getItem('nessie.read-cache.v1') ?? '{}').entries?.map((entry) => entry.key) } catch { return 'unreadable' }
}).catch(() => 'page closed')
const sidebarText = (page) => page.locator('.admin-sidebar-nav .admin-sidebar-scroll').innerText()

/**
 * A reload paints the Channels sidebar the reader left — starred colleague,
 * agent DM, and that DM's expanded conversations — before any read answers,
 * and the answers change nothing on screen. Also pins the tree's contents: the
 * DM's own conversations, five of them, then "Show more" to the DM's home.
 */
const sidebarReload = async (browser) => {
  const fixture = createReadCacheFixtures()
  const context = await openViewportContext(browser, { name: 'desktop', route: fixture.respond, token: 'read-cache-fixture' })
  const { page, errors } = await context.newPage()
  await page.routeWebSocket('**/api/activity*', (ws) => ws.onMessage(() => {}))
  try {
    await page.goto(`${ADMIN_URL}/channels/${channels[0].id}`, { timeout: 120_000, waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: 'Expand conversations with CTO' }).click()
    await page.getByText('Saved conversation 5', { exact: true }).waitFor()
    assert.equal(await page.getByText('Saved conversation 6', { exact: true }).count(), 0, 'the tree stops at five')
    await page.getByTestId('agent-conversation-show-more').waitFor()
    assert.ok(fixture.conversationQueries.some((query) =>
      query.includes(`channelId=${sidebar.dmId}`) && query.includes('limit=5')), 'the tree asks for the DM\'s own five')
    await page.locator('#sidebar-nav-starred').getByText('Jakub Rafaj', { exact: true }).waitFor()
    await page.waitForFunction(() => ['Saved conversation 5', 'Jakub Rafaj', 'Chief technology officer']
      .every((text) => localStorage.getItem('nessie.read-cache.v1')?.includes(text)))
    const settled = await sidebarText(page)
    assert.ok(!(await page.evaluate(() => localStorage.getItem('nessie.read-cache.v1') ?? '')).includes('Preview 1'),
      'a conversation preview never reaches the disk')

    fixture.holdAll()
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByText('Saved conversation 5', { exact: true }).waitFor()
    const painted = await sidebarText(page)
    for (const held of ['/api/agents', '/api/favorites', '/api/users', `/api/agents/${sidebar.agentId}/conversations`]) {
      assert.ok(fixture.pending.includes(held), `${held} is still held on the network`)
    }
    await page.screenshot({ path: resolve(output, 'desktop-cached-sidebar.png') })
    assert.equal(painted, settled, 'the reload paints the whole sidebar before any read answers')
    fixture.release()
    await page.waitForTimeout(2_000)
    assert.equal(await sidebarText(page), settled, 'the live answers change nothing on screen')

    await page.getByTestId('agent-conversation-show-more').click()
    await page.waitForURL(`**/channels/${sidebar.dmId}`)
    // At this width the DM lists every conversation in its own column.
    const home = page.getByTestId('agent-conversations-column')
    await home.getByText('Saved conversation 7', { exact: true }).waitFor()
    await page.screenshot({ path: resolve(output, 'desktop-dm-home.png') })
    assert.deepEqual(errors, [])
    console.log('read-cache: desktop sidebar painted from disk, unchanged by live reads; Show more lists every conversation')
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
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  assert.ok((await fetch(ADMIN_URL).then((response) => response.text())).includes('@vite/client'))
  await mkdir(output, { recursive: true })
  await sidebarReload(browser)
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
      await page.waitForFunction(() => localStorage.getItem('nessie.read-cache.v1')?.includes('Saved delivery ticket'))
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
      await page.waitForFunction(() => localStorage.getItem('nessie.read-cache.v1')?.includes('Updated delivery ticket'))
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
