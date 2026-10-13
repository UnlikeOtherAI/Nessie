// Actual customer surfaces and cached chat hooks, with synthetic HTTP authority.
// No UOA, payment, email or phone provider receives a request.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { channels, conversationId, createSidebarMenuFixtures, ids } from '../sidebar-menus/fixtures.mjs'
import { verifyStorageJourney } from './storage.mjs'

const output = process.env.COMMERCIAL_ACCESS_E2E_ARTIFACTS_DIR
if (!output) throw new Error('Set COMMERCIAL_ACCESS_E2E_ARTIFACTS_DIR to a durable evidence directory outside the worktree')
const start = new Date('2026-10-13T12:00:00.000Z')
const threadId = conversationId(ids.cto, 0)
const olderText = 'Saved older conversation retained for subscription restoration.'
const recentText = 'Recent communication remains available.'
const archivedSearchText = 'Archived search excerpt from the retained older message.'
const exhaustedText = 'Your organisation has run out of credits. Please top up so we can continue responding.'
const messages = [
  { id: '33333333-3333-4333-8333-000000000991', threadId, role: 'user', userId: ids.user,
    content: recentText, createdAt: '2026-10-13T11:00:00.000Z', attachmentCount: 0 },
  { id: '33333333-3333-4333-8333-000000000992', threadId, role: 'user', userId: ids.user,
    content: olderText, createdAt: '2026-08-01T11:00:00.000Z', attachmentCount: 0 },
]
const settleClock = async (page, read) => {
  const deadline = Date.now() + 10_000
  while (!await read() && Date.now() < deadline) {
    await page.clock.runFor(50)
    await new Promise(done => setTimeout(done, 20))
  }
  assert.ok(await read(), 'The controlled-clock UI did not settle after its HTTP response.')
}
const open = async (browser, { width = 1280, local = false, initial = 'full', exhausted = false } = {}) => {
  const context = await browser.newContext({ locale: 'en-GB', viewport: { width, height: 900 } })
  await context.addInitScript(() => {
    localStorage.setItem('nessie.admin.token', 'synthetic-commercial-access')
    localStorage.setItem('nessie.language', 'en-GB')
  })
  const baseline = createSidebarMenuFixtures({ session: me => ({ ...me,
    auth: { ...me.auth, providerId: local ? 'local' : 'uoa', providerType: local ? 'local' : 'uoa' },
    user: { ...me.user, roleIds: ['member'] },
  }) })
  const state = { kind: initial, fail: false, hold: false, requests: 0, release: null }
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.clock.install({ time: start })
  await context.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    const json = data => route.fulfill({ json: { data } })
    if (path === '/api/product-access') {
      state.requests += 1
      if (state.hold) await new Promise(done => { state.release = done })
      if (state.fail) return route.fulfill({ status: 503, json: { error: { code: 'TEST_UNAVAILABLE' } } })
      const now = await page.evaluate(() => Date.now())
      return json({ availability: local ? 'local' : 'available',
        validUntil: local ? null : new Date(now + 60_000).toISOString(),
        historyWindowDays: local || state.kind === 'full' ? null : 14,
        membership: state.kind === 'waiting' ? 'waiting' : 'admitted',
        uploads: state.kind === 'restricted' ? 'restricted' : 'allowed',
        canReadCommercialNotices: false,
        storageCapacityBytes: '100000000', storageUsedBytes: state.kind === 'storage' ? '100000000' : '42000000',
        storageExpansionSetupRequired: state.kind === 'storage', databaseMeasuredAt: start.toISOString() })
    }
    if (path === `/api/channels/${ids.ctoDm}`) {
      return json({ access: 'full', channel: channels.find(channel => channel.id === ids.ctoDm) })
    }
    if (path === `/api/threads/${threadId}/messages`) {
      return route.fulfill({ json: { data: [...messages, ...(exhausted ? [{
        id: '33333333-3333-4333-8333-000000000993', threadId, role: 'assistant', agentId: ids.cto,
        content: 'credits_exhausted', metadata: { agentFailureNotice: { key: 'credits_exhausted' } },
        createdAt: '2026-10-13T11:01:00.000Z', attachmentCount: 0,
      }] : [])], meta: { hasMore: false, nextCursor: null, prevCursor: null } } })
    }
    if (path === `/api/channels/${ids.ctoDm}/messages/search`) return json([
      { id: messages[1].id, threadId, channelId: ids.ctoDm, channelLabel: 'CTO',
        snippet: archivedSearchText, createdAt: messages[1].createdAt, authorName: 'Alex Example' },
    ])
    if (path.endsWith('/thinking')) return json({ runs: [] })
    return baseline.respond(route)
  })
  await page.goto(`${ADMIN_URL}/channels/${ids.ctoDm}/threads/${threadId}`, {
    waitUntil: 'domcontentloaded', timeout: 120_000,
  })
  try {
    if (initial === 'waiting') await page.getByTestId('seat-waiting-screen').waitFor()
    else await page.getByText(recentText, { exact: true }).waitFor({ timeout: 30_000 })
  } catch (error) {
    await page.screenshot({ path: resolve(output, `failure-${initial}-${width}.png`), fullPage: true })
    console.error({ errors, requests: baseline.calls.slice(-20), screen: await page.locator('body').innerText() })
    throw error
  }
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000))
  return { context, page, state, errors }
}

await mkdir(output, { recursive: true })
let server
let browser
const opened = []
try {
  await assertFreshServersAvailable()
  server = await startAdmin({ reuseExisting: false })
  assert.match(await (await fetch(ADMIN_URL)).text(), /@vite\/client/)
  browser = await launchBrowser()

  const paid = await open(browser, { exhausted: true })
  opened.push(paid)
  await paid.page.getByText(olderText, { exact: true }).waitFor()
  await paid.page.getByText(exhaustedText, { exact: true }).waitFor()
  assert.equal(await paid.page.getByRole('link', { name: 'Manage subscription' }).count(), 0,
    'paid inference exhaustion does not change history or expose manager-only payment actions')
  await paid.page.getByRole('button', { name: 'Search messages', exact: true }).click()
  await paid.page.getByPlaceholder('Search messages in this channel').fill('retained')
  await settleClock(paid.page, () => paid.page.getByText(archivedSearchText, { exact: true }).isVisible())
  paid.state.hold = true
  await paid.page.clock.runFor(60_001)
  assert.equal(await paid.page.getByText(olderText, { exact: true }).count(), 0,
    'the actual expiry timer hides already cached paid rows while refresh is unanswered')
  assert.equal(await paid.page.getByText(archivedSearchText, { exact: true }).count(), 0,
    'an already-open search result expires without waiting for its own HTTP refresh')
  assert.equal(await paid.page.getByText('March invoice review', { exact: true }).count(), 0,
    'old conversation titles disappear from both cached header and sidebar')
  await paid.page.getByTestId('product-history-notice').getByText(
    'We can’t check access to older messages right now. Recent messages and chatting remain available.',
    { exact: true }).waitFor()
  await paid.page.getByText(recentText, { exact: true }).waitFor()
  await paid.page.screenshot({ path: resolve(output, 'paid-expired-unanswered-desktop.png'), fullPage: true })
  paid.state.fail = true
  paid.state.hold = false
  paid.state.release?.()
  const retry = paid.page.getByTestId('product-history-notice').getByRole('button')
  await retry.waitFor({ state: 'visible' })
  await settleClock(paid.page, async () => !await retry.isDisabled())
  assert.equal(await paid.page.getByText(olderText, { exact: true }).count(), 0)
  paid.state.fail = false
  await retry.click()
  await settleClock(paid.page, () => paid.page.getByText(olderText, { exact: true }).isVisible())
  await settleClock(paid.page, () => paid.page.getByText(archivedSearchText, { exact: true }).isVisible())
  assert.equal(await paid.page.getByTestId('product-history-notice').count(), 0,
    'fresh paid authority restores the exact retained cached row')

  const free = await open(browser, { width: 390, initial: 'storage' })
  opened.push(free)
  await free.page.getByTestId('product-history-notice').filter({ visible: true }).first().waitFor()
  await free.page.getByTestId('product-storage-notice').filter({ visible: true }).first().waitFor()
  assert.equal(await free.page.getByText(olderText, { exact: true }).count(), 0)
  assert.equal(await free.page.getByRole('link', { name: 'Manage subscription' }).count(), 0,
    'ordinary members receive functional context without administrator billing details')
  await free.page.screenshot({ path: resolve(output, 'free-storage-phone.png'), fullPage: true })

  const waiting = await open(browser, { width: 390, initial: 'waiting' })
  opened.push(waiting)
  await waiting.page.getByRole('heading', { name: 'Your team needs more seats before you can join' }).waitFor()
  await waiting.page.screenshot({ path: resolve(output, 'seat-waiting-phone.png'), fullPage: true })
  waiting.state.kind = 'full'
  await waiting.page.getByRole('button', { name: 'Check again', exact: true }).click()
  await settleClock(waiting.page, () => waiting.page.getByText(recentText, { exact: true }).isVisible())
  assert.equal(await waiting.page.getByTestId('seat-waiting-screen').count(), 0,
    'capacity recovery opens the same team without deleting or reenrolling an invitation')

  const local = await open(browser, { local: true })
  opened.push(local)
  await local.page.getByText(olderText, { exact: true }).waitFor()
  local.state.fail = true
  const beforeRefresh = local.state.requests
  await local.page.clock.runFor(60_001)
  await local.page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  await settleClock(local.page, async () => local.state.requests > beforeRefresh)
  assert.ok(local.state.requests > beforeRefresh, 'the local case actually attempted an unavailable refresh')
  await local.page.getByText(olderText, { exact: true }).waitFor()
  assert.equal(await local.page.getByTestId('product-history-notice').count(), 0,
    'a verified unbound local install never acquires hosted restrictions on refresh errors')
  for (const fixture of opened) assert.deepEqual(fixture.errors, [])
  console.log('Commercial access: clock expiry, failed refresh, same-row recovery, free storage, waiting recovery and local isolation passed.')
  await verifyStorageJourney(browser, output)
} finally {
  for (const fixture of opened) {
    fixture.state.release?.()
    await fixture.context.close()
  }
  await browser?.close()
  if (server) await stopProcess(server)
}
