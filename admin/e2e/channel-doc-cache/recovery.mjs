import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { launchBrowser, openViewportContext } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { agents, menuSavedReadFixture } from '../read-cache/menu-fixture.mjs'
import { installDocumentFixtures, documentListing, spaceId, folderId, projectId } from '../document-reader/fixtures.mjs'
import { verifyNativePull } from './native-pull.mjs'

const output = resolve(process.env.CHANNEL_DOC_CACHE_EVIDENCE_DIR ?? '.artifacts/channel-doc-cache')
await mkdir(output, { recursive: true })
const server = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
const results = []
const activityFor = async target => {
  const sockets = new Set()
  let handshakes = 0
  await target.routeWebSocket('**/api/v1/messaging/activity*', socket => {
    sockets.add(socket)
    socket.onClose(() => sockets.delete(socket))
    socket.onMessage(raw => {
      const message = JSON.parse(String(raw))
      if (message.type === 'set_subscriptions') {
        handshakes++
        socket.send(JSON.stringify({ type: 'subscribed', scopes: message.scopes, snapshot: { agents: [] } }))
      }
      if (message.type === 'ping') socket.send(JSON.stringify({ type: 'pong', ts: new Date().toISOString() }))
    })
  })
  return { sockets, handshakes: () => handshakes, publish: data => {
    for (const socket of sockets) socket.send(JSON.stringify({ type: 'event', event: 'directory.updated', data,
      ts: new Date().toISOString() }))
  } }
}
try {
  assert((await (await fetch(ADMIN_URL)).text()).includes('@vite/client'))
  for (const name of ['desktop', 'phone']) {
    const fixture = menuSavedReadFixture()
    const context = await openViewportContext(browser, { name, route: fixture.respond, token: 'cache-journey-fixture' })
    const { page, errors } = await context.newPage()
    await page.route('**/api/site-agent/pilot', route => route.fulfill({ json: { data: { enabled: false, canTeach: false } } }))
    await activityFor(page)
    await page.addInitScript(ids => localStorage.setItem('nessie.sidebar.agent-conversations-expanded',
      JSON.stringify(Object.fromEntries(ids.map(id => [id, true])))), agents.map(agent => agent.id))
    try {
      await page.goto(`${ADMIN_URL}/channels`, { waitUntil: 'domcontentloaded' })
      await page.getByText('CTO conversation 1', { exact: true }).waitFor()
      await page.waitForFunction(() => Object.keys(localStorage).some(key => key.endsWith(':nessie.read-cache.v2')
        && localStorage.getItem(key)?.includes('CTO conversation 1')))
      fixture.hold()
      await page.reload({ waitUntil: 'domcontentloaded' })
      for (const agent of agents) await page.getByText(`${agent.name} conversation 1`, { exact: true }).waitFor()
      assert(fixture.pending.includes('/api/v1/messaging/channels'))
      assert(fixture.pending.some(path => path.endsWith('/conversation-summaries')))
      results.push({ viewport: name, scenario: 'channel-restoration', allFiveBranchesRestoredWhileHeld: true })
      fixture.release()
      await page.waitForTimeout(300)
      if (name === 'desktop') {
        const missing = '00000000-0000-4000-8000-000000001234'
        await page.route(`**/api/v1/messaging/channels/${missing}`, route => route.fulfill({ status: 404,
          json: { error: { code: 'NOT_FOUND', message: 'Channel not found' } } }))
        fixture.hold()
        const refused = page.waitForResponse(response => response.url().endsWith(`/api/v1/messaging/channels/${missing}`) && response.status() === 404)
        await page.goto(`${ADMIN_URL}/channels/${missing}`, { waitUntil: 'domcontentloaded' })
        await refused
        await page.getByText('Planning', { exact: true }).first().waitFor()
        await page.getByText('CTO conversation 1', { exact: true }).waitFor()
        results.push({ viewport: name, scenario: 'one-missing-room', otherRoomAndConversationsRemain: true })
      }
      assert.deepEqual(errors, [])
    } finally { fixture.release(); await context.close() }

    const docs = await browser.newContext({ viewport: { width: name === 'desktop' ? 1280 : 390, height: 900 }, hasTouch: name === 'phone' })
    const { documentFixture: state } = await installDocumentFixtures(docs,
      { liveUpdates: true, projectDocuments: true })
    const activity = await activityFor(docs)
    const document = await docs.newPage()
    document.setDefaultTimeout(30_000)
    document.setDefaultNavigationTimeout(120_000)
    const errorsDocs = []
    document.on('pageerror', error => errorsDocs.push(String(error)))
    let hold = false
    let release
    let barrier
    await docs.route('**/api/v1/knowledge/spaces/*/page-summaries', async route => {
      if (hold) await barrier
      await route.fallback()
    })
    const row = () => document.locator(`[data-finder-row="${folderId}"]:visible`).first()
    try {
      await document.goto(`${ADMIN_URL}/knowledge-base/spaces/${spaceId}?view=tree`)
      await row().waitFor()
      await document.waitForTimeout(400)
      await row().evaluate(node => { window.cacheJourneyRow = node })
      const previous = state.listedPages[0].title
      state.listedPages[0].title = 'Changed while disconnected'
      barrier = new Promise(resolve => { release = resolve })
      const requested = document.waitForRequest(request => request.url().includes('/page-summaries'),
        { timeout: 30_000 })
      hold = true
      const handshakes = activity.handshakes()
      for (const socket of activity.sockets) socket.close({ code: 1012, reason: 'Bounded reconnect journey' })
      await requested
      assert(activity.handshakes() > handshakes)
      assert((await row().textContent()).includes(previous), 'reconciliation keeps the existing tree while its read waits')
      hold = false; release()
      await row().getByTitle(state.listedPages[0].title, { exact: true }).waitFor()
      assert(await row().evaluate(node => node === window.cacheJourneyRow), 'unchanged row identity survives reconciliation')
      results.push({ viewport: name, scenario: 'reconnect', missedRenameReconciledWithoutRemovingRow: true })

      let fail = true
      let exactReads = 0
      await docs.route('**/api/v1/knowledge/directory/pages/*', route => {
        exactReads++
        if (fail) return route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE', message: 'Temporary outage' } } })
        return route.fulfill({ json: { data: {
          page: documentListing([state.listedPages[0]])[0], listInSpace: true, shared: null,
          home: { spaceId, spaceName: state.visibleSpace.name, rootKind: 'project', projectId,
            projectName: 'Hotel operations', ownerAgentId: null, parentPath: [] } } } })
      })
      state.listedPages[0].title = 'Recovered automatically after outage'
      const failed = document.waitForResponse(response => response.url().includes('/directory/pages/') && response.status() === 503)
      activity.publish({ kind: 'knowledge-page', id: folderId, spaceId })
      await failed
      fail = false
      await row().getByTitle(state.listedPages[0].title, { exact: true }).waitFor()
      assert(exactReads >= 2)
      results.push({ viewport: name, scenario: 'transient-failure', recoveredWithoutAnotherEvent: true, exactReads })
      assert.deepEqual(errorsDocs, [])
    } catch (error) {
      await document.screenshot({ path: resolve(output, `recovery-failure-${name}.png`), animations: 'disabled' })
      await writeFile(resolve(output, `recovery-failure-${name}.txt`), String(error))
      throw error
    } finally { release?.(); await docs.close() }
    await writeFile(resolve(output, 'recovery-results.json'), JSON.stringify(results, null, 2))
  }
  results.push(...await verifyNativePull(browser))
  await writeFile(resolve(output, 'recovery-results.json'), JSON.stringify(results, null, 2))
  console.log(JSON.stringify(results))
} finally { await browser.close(); await stopProcess(server) }
