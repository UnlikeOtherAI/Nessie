import assert from 'node:assert/strict'
import { installShellFixture, channels, ids, uid } from './shell-fixture.mjs'
import { duringShellResponse } from './shell-response.mjs'
import { waitForStackSettled } from '../../../navigation/lib/freeze.mjs'

const ready = (page) => page.getByText('General saved message', { exact: true }).waitFor()
const go = (page, baseURL, path) => page.goto(`${baseURL}${path}`, { waitUntil: 'domcontentloaded' })
const scenario = (id, description, run, options = {}) => ({
  id: `perf-02-${id}`, ticket: 'PERF-02', description, fixtureMode: 'mock-http',
  prepare: ({ context }) => installShellFixture(context), run, ...options,
})

// Use the existing harness's attempt ledger for IDs, aborts and actual completed
// response bytes. The local clock only relates content readiness to this pair
// of controlled responses; it is not a comparative API latency measurement.
const finishChannelProbe = ({ fixture, result }) => {
  const paths = ['/api/channels', `/api/channels/${fixture.evidence.channelProbe.channelId}`]
  const rows = result.requestRecords.filter(({ method, url }) => method === 'GET' && paths.includes(url))
  result.channelProbe = { ...fixture.evidence.channelProbe,
    requestIds: {
      started: rows.map(({ id }) => id),
      completed: rows.filter(({ state }) => state === 'completed').map(({ id }) => id),
      failed: rows.filter(({ state }) => state === 'failed').map(({ id }) => id),
      aborted: rows.filter(({ failure }) => /ERR_ABORTED|NS_BINDING_ABORTED/.test(failure ?? '')).map(({ id }) => id),
      pending: rows.filter(({ state }) => state === 'pending').map(({ id }) => id),
    },
    requests: rows,
    decodedBytes: rows.reduce((sum, row) => sum + (row.state === 'completed' ? row.decodedBytes ?? 0 : 0), 0),
    reportedBodyBytes: rows.reduce((sum, row) => sum + (row.state === 'completed' ? row.responseBodyBytes ?? 0 : 0), 0),
    unknownByteResponses: rows.filter((row) => row.state === 'completed'
      && (row.decodedBytes === null || row.responseBodyBytes === null)).length,
  }
  assert.equal(rows.filter(({ url }) => url === paths[0]).length, 1, 'one real directory attempt')
  assert.equal(rows.filter(({ url }) => url === paths[1]).length, 1, 'one real direct-doorway attempt')
  assert.ok(rows.every(({ state }) => state === 'completed'), 'both controlled responses must finish')
}

const channelResponses = (page, channelId) => {
  const began = performance.now()
  const complete = (path) => page.waitForResponse((response) => new URL(response.url()).pathname === path)
    .then(async (response) => {
      assert.equal(await response.finished(), null)
      return { status: response.status(), completedMs: performance.now() - began }
    })
  return { began, directory: complete('/api/channels'), detail: complete(`/api/channels/${channelId}`) }
}

export const scenarios = [
  scenario('closed-bell', 'Closed bell rows stay disabled through a 60-second foreground window',
    async ({ page, baseURL }) => { await go(page, baseURL, `/channels/${channels[0].id}`); await ready(page) },
    { idleMs: 60_000, samples: 1, warmups: 0, finalize: ({ fixture, result }) => {
      if (fixture.candidate()) assert.equal(result.requestRecords.filter((row) =>
        row.url.startsWith('/api/alerts?')).length, 0)
    } }),
  scenario('bell-actions', 'Fresh open, keyboard close/reopen, incoming alert and mark-read retain the badge',
    async ({ page, baseURL, fixture, viewport }) => {
      const phone = viewport === 'phone'
      await go(page, baseURL, phone ? '/channels' : `/channels/${channels[0].id}`)
      if (!phone) await ready(page)
      const bell = page.locator('button[aria-haspopup="menu"]').filter({ has: page.locator('svg path[d^="M18 8"]') })
        .filter({ visible: true }).first()
      const open = async () => {
        if (!phone) { await bell.focus(); await page.keyboard.press('Enter'); return }
        await waitForStackSettled(page)
        const direct = page.locator('button[data-page-header-action="alerts"]').filter({ visible: true }).first()
        if (await direct.count()) { await direct.focus(); await page.keyboard.press('Enter') } else {
          await page.getByRole('button', { name: 'More page actions', exact: true }).click()
          await page.getByRole('menuitem', { name: 'Alerts', exact: true }).focus()
          await page.keyboard.press('Enter')
        }
        await page.waitForURL((url) => url.pathname === '/alerts')
      }
      const close = async () => {
        if (!phone) {
          await page.keyboard.press('Escape')
          assert.equal(await bell.getAttribute('aria-expanded'), 'false')
          return
        }
        await waitForStackSettled(page)
        const back = page.locator('[data-phone-navigation-layer="current"]')
          .getByRole('button', { name: /^Back to / }).filter({ visible: true }).first()
        await back.focus(); await page.keyboard.press('Enter')
        await page.waitForURL((url) => url.pathname === '/channels')
        await waitForStackSettled(page)
      }
      const openFresh = () => phone || fixture.candidate() ? duringShellResponse(page, '/api/alerts', open) : open()
      const markAllRead = async () => {
        const button = page.getByRole('button', { name: 'Mark all read', exact: true }).filter({ visible: true })
        if (await button.count()) { await button.click(); return }
        await page.getByRole('button', { name: 'More page actions', exact: true }).click()
        await page.getByRole('menuitem', { name: 'Mark all read', exact: true }).click()
      }
      await openFresh()
      await page.getByText(/Performance colleague/).first().waitFor()
      await close()
      const before = fixture.requests.filter(({ path }) => path === '/api/alerts').length
      await openFresh()
      await page.getByText(/Performance colleague/).first().waitFor()
      if (fixture.candidate()) assert.ok(fixture.requests.filter(({ path }) => path === '/api/alerts').length > before)
      await close()
      const closedRows = fixture.requests.filter(({ path }) => path === '/api/alerts').length
      const summaryBefore = fixture.requests.filter(({ path }) => path === '/api/alerts/summary').length
      const summary = await duringShellResponse(page, '/api/alerts/summary', async () => {
        fixture.addIncomingAlert()
        await page.evaluate(({ userId, at }) => window.__perfShellEvents.enqueue(new TextEncoder().encode(
          `event: alert.created\ndata: ${JSON.stringify({ type: 'event', data: { userId }, ts: at })}\n\n`,
        )), { userId: ids.user, at: '2026-10-16T09:00:00.000Z' })
      }, { timeoutMs: 2500 })
      assert.equal((await summary.json()).data.unreadCount, 2)
      assert.equal(fixture.requests.filter(({ path }) => path === '/api/alerts/summary').length,
        summaryBefore + 1, 'one recipient event causes one summary read before the 15-second poll')
      if (!phone) await page.waitForFunction(() => document.querySelector('button[aria-label="Alerts, 2 unread"]'))
      if (fixture.candidate()) assert.equal(fixture.requests.filter(({ path }) => path === '/api/alerts').length,
        closedRows, 'an incoming event updates the badge without waking a closed row observer')
      fixture.evidence.alertEvent = { doorway: phone ? 'owning-page' : 'dropdown', waitBudgetMs: 2500,
        summaryBefore, summaryAfter: fixture.requests.filter(({ path }) => path === '/api/alerts/summary').length,
        closedRowsBefore: closedRows,
        closedRowsAfter: fixture.requests.filter(({ path }) => path === '/api/alerts').length }
      await openFresh()
      await page.getByText(/Incoming performance colleague/).first().waitFor()
      const read = await duringShellResponse(page, '/api/alerts/summary', markAllRead)
      assert.equal((await read.json()).data.unreadCount, 0)
      if (!phone) await page.waitForFunction(() => document.querySelector('button[aria-label="Alerts"]'))
    }),
  ...[[1, 1], [20, 100]].map(([products, news]) => scenario(`shell-${products}-${news}`,
    `Cold shell discovery for ${products} products and ${news} large News articles`,
    async ({ page, baseURL }) => { await go(page, baseURL, `/channels/${channels[0].id}`); await ready(page) },
    { prepare: ({ context }) => installShellFixture(context, { products, news }), finalize: ({ fixture, result }) => {
      if (!fixture.candidate()) return
      assert.equal(result.requestRecords.filter(({ url }) => url === '/api/agents/directory').length, 1)
      assert.equal(result.requestRecords.filter(({ url }) => url.startsWith('/api/agents?')).length, 0)
      assert.equal(result.requestRecords.filter(({ url }) => url === '/api/integrations/products').length, 0)
      assert.ok(result.requestRecords.filter(({ url }) => url.startsWith('/api/integrations/product')).length <= 2)
      assert.ok(result.requestRecords.every(({ url }) => !url.includes('/manifest')))
      assert.ok(result.requestRecords.every(({ url }) => !url.startsWith('/api/news/archive')
        && !/^\/api\/news\/[0-9a-f-]{36}$/.test(url) && url !== '/api/news'))
    } })),
  scenario('news-archive', 'Every article in a 100-row archive remains reachable with shared pagination and mute',
    async ({ page, baseURL, fixture }) => {
      await duringShellResponse(page, '/api/news/read', () => go(page, baseURL, '/news'), { method: 'POST' })
      await page.getByText('Performance news 1', { exact: true }).waitFor()
      if (fixture.candidate()) {
        await page.waitForTimeout(300)
        assert.equal(fixture.readVersion(), 100)
        assert.equal(fixture.requests.filter(({ path }) => path === '/api/news/archive').length, 1)
        assert.equal(await page.locator('ol > li').count(), 25)
        for (const last of [25, 50, 75, 100]) {
          await page.getByText(`Performance news ${last}`, { exact: true }).waitFor()
          if (last < 100) await page.getByRole('button', { name: 'Next page', exact: true }).click()
        }
        await page.getByRole('button', { name: 'Previous page', exact: true }).click()
        await page.getByText('Performance news 51', { exact: true }).waitFor()
        await page.reload({ waitUntil: 'domcontentloaded' })
        await page.getByText('Performance news 51', { exact: true }).waitFor()
        assert.equal(fixture.requests.filter(({ path }) => path === '/api/news/read').length, 1)
      } else await page.getByText('Performance news 100', { exact: true }).waitFor()
      const pageReads = fixture.requests.filter(({ path }) => path === '/api/news/archive').length
      await duringShellResponse(page, '/api/news/preferences', () => page.getByRole('switch').check(), { method: 'PATCH' })
      if (fixture.candidate()) {
        await page.waitForTimeout(300)
        assert.equal(fixture.newsMuted(), true)
        assert.equal(fixture.requests.filter(({ path }) => path === '/api/news/archive').length, pageReads,
          'read/mute state never refetches article bodies')
      }
    }, { prepare: ({ context }) => installShellFixture(context, { news: 100 }), finalize: ({ fixture, result }) => {
      if (!fixture.candidate()) return
      const pages = fixture.requests.filter(({ path }) => path === '/api/news/archive')
      assert.equal(pages.length, 6, 'one body page per requested URL, including reload')
      assert.ok(fixture.requests.every(({ path }) => !/^\/api\/news\/[0-9a-f-]{36}$/.test(path)))
      result.owningNewsProof = { fixtureMode: 'mock-http', pages: pages.length,
        pageDataBytes: pages.map(({ bytes }) => bytes), requestedLimits: pages.map(({ limit }) => limit) }
    } }),
  scenario('news-one', 'One displayed News article requires one owning page read',
    async ({ page, baseURL }) => {
      await go(page, baseURL, '/news')
      await page.getByText('Performance news 1', { exact: true }).waitFor()
    }, { finalize: ({ fixture, result }) => {
      if (!fixture.candidate()) return
      const pages = fixture.requests.filter(({ path }) => path === '/api/news/archive')
      assert.equal(pages.length, 1)
      result.owningNewsProof = { fixtureMode: 'mock-http', pages: 1, pageDataBytes: pages[0].bytes }
    } }),
  ...[false, true].map((omitted) => scenario(omitted ? 'omitted-channel' : 'listed-channel',
    `Useful conversation content while the directory is delayed (${omitted ? 'omitted integration' : 'listed'})`,
    async ({ page, baseURL, fixture }) => {
      const channelId = omitted ? fixture.omitted.id : channels[0].id
      const pending = channelResponses(page, channelId)
      const text = omitted ? 'Omitted integration conversation' : 'General saved message'
      const [directory, detail, content] = await Promise.all([pending.directory, pending.detail, (async () => {
        await go(page, baseURL, `/channels/${channelId}`)
        await page.getByText(text, { exact: true }).waitFor()
        return { contentReadyMs: performance.now() - pending.began, contentReadyAt: new Date().toISOString() }
      })()])
      assert.equal(directory.status, 200)
      assert.equal(detail.status, 200)
      await page.getByText(text, { exact: true }).waitFor()
      assert.equal(await page.getByText(omitted ? 'General saved message' : 'Omitted integration conversation',
        { exact: true }).count(), 0)
      fixture.evidence.channelProbe = { channelId, kind: omitted ? 'omitted' : 'listed',
        ...content, directory, detail, contentBeforeDirectory: content.contentReadyMs < directory.completedMs }
    }, { prepare: ({ context }) => installShellFixture(context, { directoryDelay: 1500, detailDelay: 100 }),
      finalize: finishChannelProbe })),
  ...[404, 403].map((status) => scenario(status === 404 ? 'forbidden-channel' : 'denied-channel',
    'An absent or forbidden direct link never displays a different room',
    async ({ page, baseURL, fixture }) => {
      const channelId = uid(99_999)
      const pending = channelResponses(page, channelId)
      const [directory, detail] = await Promise.all([pending.directory, pending.detail,
        go(page, baseURL, `/channels/${channelId}`)])
      assert.equal(directory.status, 200)
      assert.equal(detail.status, status)
      assert.equal(await page.getByText('General saved message', { exact: true }).count(), 0)
      assert.equal(await page.locator('[contenteditable="true"]').filter({ visible: true }).count(), 0)
      fixture.evidence.channelProbe = { channelId, kind: 'denied', directory, detail }
    }, { prepare: ({ context }) => installShellFixture(context, { deniedStatus: status }),
      expectedConsoleErrors: [{ url: `/api/channels/${uid(99_999)}`,
        text: `Failed to load resource: the server responded with a status of ${status} (${status === 403 ? 'Forbidden' : 'Not Found'})` }],
      finalize: finishChannelProbe })),
  ...['member', 'admin'].map((role) => scenario(`uoa-shaped-${role}`, 'Selected-team client projection under a UOA-shaped session',
    async ({ page, baseURL }) => { await go(page, baseURL, `/channels/${channels[0].id}`); await ready(page) },
    { prepare: ({ context }) => installShellFixture(context, { role, uoa: true }) })),
]
