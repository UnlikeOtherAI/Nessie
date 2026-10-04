// Headless proof that the authenticated shell keeps billing attention fresh
// while a person is in a chat, and pauses that read outside an active session.
// All HTTP data is synthetic; no billing service or provider is contacted.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { conversationId, createSidebarMenuFixtures, ids } from '../sidebar-menus/fixtures.mjs'

const waitForCount = async (read, wanted) => {
  const deadline = Date.now() + 10_000
  while (read() < wanted && Date.now() < deadline) await new Promise((done) => setTimeout(done, 25))
  assert.equal(read(), wanted)
}

const makeAlert = () => ({
  id: '33333333-3333-4333-8333-000000000901', kind: 'billing_attention',
  messageId: null, rootMessageId: null, threadId: null, channelId: null, channelLabel: null,
  projectId: null, taskId: null, taskSetId: null, knowledgePageId: null, triggerId: null,
  boardSourceId: null, workflowRunId: null, callId: null, billingTeamId: ids.team,
  billingAttention: 'credits_exhausted', metadata: null, actorUserId: null, actorAgentId: null,
  actorDisplayName: null, readAt: null, createdAt: '2026-10-04T10:00:00.000Z',
})

const openFixture = async (browser, {
  providerType = 'uoa', native = false, initialCapabilityFailures = 0, fakeClock = false,
} = {}) => {
  const context = await browser.newContext({ locale: 'en-GB', viewport: { width: 1280, height: 900 } })
  await context.addInitScript(() => {
    localStorage.setItem('nessie.admin.token', 'synthetic-billing-attention')
    localStorage.setItem('nessie.language', 'en-GB')
  })
  if (native) {
    await context.addInitScript(() => {
      window.__nessieNativeShell = { formFactor: 'phone', platform: 'ios' }
      window.__nessieNativeAppForeground = true
      window.ReactNativeWebView = { postMessage: () => {} }
    })
  }
  const baseline = createSidebarMenuFixtures()
  const counts = { capability: 0, credits: 0, alertList: 0, alertSummary: 0 }
  let capabilityFailuresRemaining = initialCapabilityFailures
  const sourceCredits = JSON.parse(await readFile(resolve(
    REPO_ROOT, 'packages/billing-statement-protocol/fixtures/billing-credits-v1.example.json',
  ), 'utf8'))
  await context.route('**/api/**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const json = (data) => route.fulfill({ json: { data } })
    if (url.pathname === '/api/auth/me') {
      const base = {
        auth: { autoRedirectToSso: false, providerId: providerType, providerType },
        context: { bootstrapMode: false, organizationId: ids.org, projectId: ids.delivery, teamId: ids.team },
        session: { issuedAt: '2026-10-04T10:00:00.000Z', sessionId: '33333333-3333-4333-8333-000000000902' },
        user: {
          id: ids.user, displayName: 'Alex Example', email: 'alex@example.test', roleIds: ['member'],
          superAdmin: false, preferences: { starred: [] },
        },
      }
      return json(base)
    }
    if (url.pathname === '/api/billing/capability') {
      counts.capability += 1
      if (capabilityFailuresRemaining > 0) {
        capabilityFailuresRemaining -= 1
        return route.fulfill({ status: 503, json: { error: { code: 'TEST_UNAVAILABLE' } } })
      }
      return json({ canManageBilling: false, canReadStatement: false, scope: {
        organisationId: ids.org, teamId: ids.team, tokenVersion: 4, userId: ids.user,
      } })
    }
    if (url.pathname === '/api/billing/credits' && request.method() === 'GET') {
      counts.credits += 1
      return json(sourceCredits)
    }
    if (url.pathname === '/api/alerts/summary') {
      counts.alertSummary += 1
      return json({ assignedWork: { projects: {}, total: 0 }, knowledge: { projects: {}, total: 0 }, unreadCount: counts.credits ? 1 : 0 })
    }
    if (url.pathname === '/api/alerts') {
      counts.alertList += 1
      return json(counts.credits ? [makeAlert()] : [])
    }
    return baseline.respond(route)
  })
  const page = await context.newPage()
  if (fakeClock) {
    const time = new Date('2026-10-04T10:00:00.000Z')
    await page.clock.install({ time })
    await page.clock.pauseAt(time)
  }
  await page.goto(`${ADMIN_URL}/channels/${ids.ctoDm}/threads/${conversationId(ids.cto, 0)}`)
  await page.getByText('March invoice review', { exact: true }).waitFor({ timeout: 15_000 })
  return { context, counts, page }
}

export const runForegroundBillingAttention = async () => {
  let server
  let browser
  const contexts = []
  try {
    await assertFreshServersAvailable()
    server = await startAdmin()
    assert.match(await (await fetch(ADMIN_URL)).text(), /@vite\/client/)
    browser = await launchBrowser()

    const active = await openFixture(browser, { fakeClock: true })
    contexts.push(active.context)
    await waitForCount(() => active.counts.credits, 1)
    await active.page.getByTitle('Alerts', { exact: true }).click()
    await active.page.getByText('The team has run out of credits', { exact: true }).waitFor()
    const initialSummaryReads = active.counts.alertSummary
    const initialListReads = active.counts.alertList
    await active.page.clock.runFor(60_000)
    await waitForCount(() => active.counts.credits, 2)
    assert.equal(active.counts.credits, 2, 'the existing credits query refreshes once at 60 seconds')
    assert.equal(active.counts.alertSummary - initialSummaryReads, 4, 'the bell keeps its existing 15-second cadence')
    assert.equal(active.counts.alertList - initialListReads, 4, 'the alert list keeps its existing 15-second cadence')

    await active.page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await active.page.clock.runFor(60_000)
    assert.equal(active.counts.credits, 2, 'hidden browser pauses billing refresh')
    await active.page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await new Promise((done) => setTimeout(done, 50))
    const beforeOffline = active.counts.credits
    await active.context.setOffline(true)
    await active.page.clock.runFor(60_000)
    assert.equal(active.counts.credits, beforeOffline, 'offline browser pauses billing refresh')
    await active.context.setOffline(false)

    const local = await openFixture(browser, { providerType: 'local', fakeClock: true })
    contexts.push(local.context)
    await local.page.clock.runFor(120_000)
    assert.equal(local.counts.capability, 0, 'local provider session does not read UOA billing')
    assert.equal(local.counts.credits, 0)

    const capabilityRecovery = await openFixture(browser, { initialCapabilityFailures: 1, fakeClock: true })
    contexts.push(capabilityRecovery.context)
    await waitForCount(() => capabilityRecovery.counts.capability, 1)
    assert.equal(capabilityRecovery.counts.credits, 0, 'credits wait for an authorized capability')
    await capabilityRecovery.page.clock.runFor(60_000)
    await waitForCount(() => capabilityRecovery.counts.capability, 2)
    await waitForCount(() => capabilityRecovery.counts.credits, 1)

    const native = await openFixture(browser, { native: true, fakeClock: true })
    contexts.push(native.context)
    await waitForCount(() => native.counts.credits, 1)
    await native.page.evaluate(() => window.dispatchEvent(new CustomEvent('nessie:native-app-foreground', { detail: false })))
    await native.page.clock.runFor(120_000)
    assert.equal(native.counts.credits, 1, 'native background pauses billing refresh')
    await native.page.evaluate(() => {
      window.__nessieNativeAppForeground = true
      window.dispatchEvent(new CustomEvent('nessie:native-app-foreground', { detail: true }))
    })
    await waitForCount(() => native.counts.credits, 2)
    console.log(JSON.stringify({
      case: 'foreground billing refresh in chat, source alert doorway, and lifecycle pauses',
      active: active.counts,
      local: local.counts,
      capabilityRecovery: capabilityRecovery.counts,
      native: native.counts,
      passed: true,
    }))
  } finally {
    await Promise.all(contexts.map((context) => context.close()))
    await browser?.close()
    await stopProcess(server)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await runForegroundBillingAttention()
}
