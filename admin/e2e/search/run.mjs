#!/usr/bin/env node
// The search sweep's browser journey (docs/standards/search.md): one read per
// settled query in the top bar and on /search, one read per "More" press,
// pasted Nessie links as exact references, and honest coverage states.

import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

import { launchBrowser, openViewportContext } from '../navigation/lib/browser.mjs'
import { ADMIN_PORT } from '../navigation/lib/config.mjs'
import { call, seedTeam } from '../navigation/lib/seed.mjs'
import { startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'

const ADMIN_URL = `http://127.0.0.1:${ADMIN_PORT}`
const SHOTS_DIR = process.env.SEARCH_E2E_SHOTS_DIR?.trim() || ''
const LEGACY_ROUTES = [
  '/api/v1/identity/users', '/api/v1/agents', '/api/v1/integrations/apps', '/api/v1/messaging/channels/search', '/api/v1/tasks/projects/search',
  '/api/v1/messaging/messages/search', '/api/v1/tasks/search', '/api/v1/knowledge/search', '/api/v1/agents/thoughts/search',
]

const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

const waitForSearchIdle = async (page, tracker, before) => {
  for (let attempt = 0; attempt < 300; attempt += 1) {
    if (tracker.searchCalls.length > before && tracker.inFlight === 0) break
    await sleep(50)
  }
  assert.ok(tracker.searchCalls.length > before, 'expected a /api/v1/messaging/search request')
  assert.equal(tracker.inFlight, 0, 'expected /api/v1/messaging/search request to settle')
  // Wait past the debounce window to verify no duplicate search fires.
  await sleep(600)
  assert.equal(tracker.inFlight, 0, 'expected no follow-up /api/v1/messaging/search request')
}

const trackSearch = (page) => {
  const tracker = { searchCalls: [], legacyCalls: [], inFlight: 0 }
  const isSearchUrl = (raw) => new URL(raw).pathname === '/api/v1/messaging/search'
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (url.pathname === '/api/v1/messaging/search') {
      tracker.inFlight += 1
      tracker.searchCalls.push(url)
    } else if (LEGACY_ROUTES.some((route) => url.pathname.startsWith(route))) {
      tracker.legacyCalls.push(url.pathname)
    }
  })
  const done = (request) => {
    if (isSearchUrl(request.url()) && tracker.inFlight > 0) tracker.inFlight -= 1
  }
  page.on('requestfinished', done)
  page.on('requestfailed', done)
  return tracker
}

const screenshot = async (page, name) => {
  if (!SHOTS_DIR) return
  await mkdir(SHOTS_DIR, { recursive: true })
  await page.screenshot({ path: join(SHOTS_DIR, `${name}.png`) })
}

const seedSearchContent = async (seed) => {
  const project = await call('/api/v1/tasks/projects', {
    body: { name: 'Checkout redesign', teamId: seed.team.id },
    method: 'POST',
    token: seed.token,
  })
  const tasks = []
  for (let index = 0; index < 22; index += 1) {
    tasks.push(await call('/api/v1/tasks', {
      body: {
        projectId: project.id,
        title: `Checkout ticket ${index}: card form and receipt`,
        detail: 'Make the checkout total and card form accessible on a phone.',
      },
      method: 'POST',
      token: seed.token,
    }))
  }
  const channel = seed.channels[0]
  await call(`/api/v1/messaging/threads/${channel.defaultThreadId}/messages`, {
    body: { content: 'Checkout smoke test passed on staging for the card form.' },
    method: 'POST',
    token: seed.token,
  })
  const space = await call(`/api/v1/knowledge/projects/${project.id}/documents`, {
    body: {}, method: 'POST', token: seed.token,
  })
  await call(`/api/v1/knowledge/spaces/${space.id}/pages`, {
    body: {
      title: 'Checkout handbook',
      body: 'How the checkout card form, totals and receipts work.',
    },
    method: 'POST',
    token: seed.token,
  })
  return { project, tasks, channel }
}

const runViewport = async (browser, token, viewportName, seeded) => {
  const context = await openViewportContext(browser, { name: viewportName, token })
  const page = await context.newPage().then((wrapped) => wrapped.page)
  try {
    if (viewportName === 'desktop') {
      await page.goto(`${ADMIN_URL}/settings/appearance`, { waitUntil: 'domcontentloaded' })
      await page.locator('input.admin-topbar-search-input').waitFor({ state: 'visible', timeout: 60_000 })
      await sleep(600)

      // 1. Top bar (desktop): one read per settled query, local kinds only.
      const topTracker = trackSearch(page)
      await page.locator('input.admin-topbar-search-input').focus()
      await page.locator('input.admin-topbar-search-input').pressSequentially('checkout', { delay: 30 })
      await waitForSearchIdle(page, topTracker, 0)
      const topReads = topTracker.searchCalls
      assert.equal(topReads.length, 1, `top bar reads: ${topReads.map((entry) => entry.toString()).join(', ')}`)
      assert.ok(topReads[0].searchParams.get('kinds')?.includes('ticket'))
      assert.ok(!topReads[0].searchParams.get('kinds')?.includes('mail_thread'))
      assert.deepEqual(topTracker.legacyCalls, [], 'no legacy search route is called')
      await page.getByRole('option').filter({ hasText: 'Checkout ticket 21' }).waitFor({ timeout: 30_000 })
      await screenshot(page, `topbar-${viewportName}`)
    }

    // 2. Results page: one read for every offered kind.
    const pageTracker = trackSearch(page)
    await page.goto(`${ADMIN_URL}/search?query=checkout&mode=lexical`, { waitUntil: 'domcontentloaded' })
    await waitForSearchIdle(page, pageTracker, 0)
    const pageReads = pageTracker.searchCalls
    assert.equal(pageReads.length, 1, `results page reads: ${pageReads.map((entry) => entry.toString()).join(', ')}`)
    assert.equal(pageReads[0].searchParams.get('kinds'), null)
    const ticketsHeading = page.getByRole('heading', { name: 'Tickets', exact: true })
    await ticketsHeading.waitFor({ timeout: 30_000 })
    await page.getByRole('button', { name: /Checkout ticket 21/u }).waitFor()
    await screenshot(page, `results-${viewportName}`)

    // 3. More per kind: first click expands to single-kind (20 rows); second click pages via sealed cursor.
    const beforeExpand = pageTracker.searchCalls.length
    await page.getByRole('button', { name: 'More Tickets', exact: true }).click()
    await waitForSearchIdle(page, pageTracker, beforeExpand)
    const expandReads = pageTracker.searchCalls.slice(beforeExpand)
    assert.equal(expandReads.length, 1)
    assert.equal(expandReads[0].searchParams.get('kinds'), 'ticket')
    await page.getByRole('button', { name: /Checkout ticket 2:/u }).waitFor()

    const beforeCursor = pageTracker.searchCalls.length
    await page.getByRole('button', { name: 'More Tickets', exact: true }).click()
    await waitForSearchIdle(page, pageTracker, beforeCursor)
    const cursorReads = pageTracker.searchCalls.slice(beforeCursor)
    assert.equal(cursorReads.length, 1)
    assert.equal(cursorReads[0].searchParams.get('kinds'), 'ticket')
    assert.ok(cursorReads[0].searchParams.get('cursor'))
    await page.getByRole('button', { name: /Checkout ticket 0:/u }).waitFor()

    // 4. Pasted Nessie link: the exact ticket leads the results.
    const exactUrl = `${ADMIN_URL}/projects/${seeded.project.id}/board?task=${seeded.tasks[3].id}`
    const pasteTracker = trackSearch(page)
    const input = page.locator('input.admin-input-search')
    await input.fill(exactUrl)
    await waitForSearchIdle(page, pasteTracker, 0)
    const pastedReads = pasteTracker.searchCalls
    assert.equal(pastedReads.length, 1)
    assert.equal(pastedReads[0].searchParams.get('query'), exactUrl)
    const firstTicket = page.getByRole('heading', { name: 'Tickets', exact: true })
      .locator('xpath=..').locator('button').first()
    await firstTicket.getByText(`Checkout ticket 3:`).waitFor({ timeout: 30_000 })

    // 5. Coverage states: partial, timed_out, not_connected and section_disabled.
    await page.route('**/api/v1/messaging/search**', async (route) => {
      const response = await route.fetch()
      const body = await response.json()
      const data = body.data ?? body
      data.coverage = data.coverage.map((entry) => {
        if (entry.kind === 'mail_thread') return { kind: 'mail_thread', state: 'timed_out' }
        if (entry.kind === 'crm_record') {
          return { kind: 'crm_record', state: 'partial', more: false, reason: 'remote_admission' }
        }
        if (entry.kind === 'memory') return { kind: 'memory', state: 'not_connected' }
        if (entry.kind === 'app') return { kind: 'app', state: 'not_offered', reason: 'section_disabled' }
        return entry
      })
      await route.fulfill({ response, json: body.data ? body : data })
    })
    await input.fill('checkout coverage')
    await page.locator('[data-coverage-state="timed_out"]').waitFor({ timeout: 30_000 })
    for (const state of ['partial', 'timed_out', 'not_connected', 'not_offered']) {
      assert.equal(await page.locator(`[data-coverage-state="${state}"]`).count(), 1, state)
    }
    await screenshot(page, `coverage-${viewportName}`)
    await page.unroute('**/api/v1/messaging/search**')
  } finally {
    await context.close()
  }
}

const main = async () => {
  let apiServer
  let adminServer
  let browser
  try {
    apiServer = await startApi({ reuseExisting: false })
    adminServer = await startAdmin({ reuseExisting: false })
    const seed = await seedTeam(apiServer)
    const seeded = await seedSearchContent(seed)
    browser = await launchBrowser()
    for (const viewport of ['desktop', 'phone']) {
      await runViewport(browser, seed.token, viewport, seeded)
    }
    console.log('search e2e passed (desktop + phone)')
  } finally {
    await browser?.close().catch(() => {})
    await stopProcess(adminServer)
    await stopProcess(apiServer)
  }
}

await main()
