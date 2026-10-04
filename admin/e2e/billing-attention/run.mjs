// Exercises localized customer credit attention and its authorized request path.
// All billing responses are synthetic; no UOA or payment provider is contacted.
import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { createSidebarMenuFixtures } from '../sidebar-menus/fixtures.mjs'

const output = process.env.BILLING_E2E_ARTIFACTS_DIR
if (!output) throw new Error('Set BILLING_E2E_ARTIFACTS_DIR to a durable evidence directory outside the worktree')
await mkdir(output, { recursive: true })
const managerFixture = JSON.parse(await readFile(resolve(
  REPO_ROOT, 'packages/billing-statement-protocol/fixtures/billing-credits-v1.example.json',
), 'utf8'))
const credits = structuredClone(managerFixture)
credits.viewer = { role: 'member', usage_visibility: 'own_plus_team_aggregate', description: 'Member view' }
credits.capabilities = { can_top_up: false, can_manage_automatic_top_up: false }
credits.pending_credits.payment_amount = null
credits.funding_policy = null
credits.automatic_top_up = { payment_method: { status: 'expired' } }
credits.credit_summary.consumed_breakdown = []
credits.recent_entries = []
credits.attention = [
  { event_key: 'synthetic-card-warning', kind: 'card_expired' },
  { event_key: 'synthetic-payment-warning', kind: 'payment_action_required' },
]
credits.funding_request = {
  label: 'Požádat správce fakturace o doplnění kreditů',
  enabled: true,
  disabled_reason: null,
  request: {
    method: 'POST', path: '/billing/v1/credits/funding-request',
    body: {
      user_id: credits.subject.user_id,
      organisation_id: credits.subject.organisation_id,
      team_id: credits.subject.team_id,
    },
  },
}

let server
let browser
let context
try {
  await assertFreshServersAvailable()
  server = await startAdmin()
  assert.match(await (await fetch(ADMIN_URL)).text(), /@vite\/client/)
  browser = await launchBrowser()
  context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'cs-CZ' })
  await context.addInitScript(() => {
    localStorage.setItem('nessie.admin.token', 'synthetic-billing-attention')
    localStorage.setItem('nessie.language', 'cs')
  })
  const baseline = createSidebarMenuFixtures()
  const fundingRequests = []
  await context.route('**/api/**', async (route) => {
    const url = new URL(route.request().url())
    const json = (data) => route.fulfill({ json: { data } })
    if (url.pathname === '/api/billing/capability') {
      return json({ canManageBilling: false, canReadStatement: false, scope: {
        organisationId: credits.subject.organisation_id,
        teamId: credits.subject.team_id,
        tokenVersion: 7,
        userId: credits.subject.user_id,
      } })
    }
    if (url.pathname === '/api/billing/credits' && route.request().method() === 'GET') return json(credits)
    if (url.pathname === '/api/billing/credits/funding-request' && route.request().method() === 'POST') {
      fundingRequests.push({ locale: url.searchParams.get('locale'), body: route.request().postDataJSON() })
      return json({ delivered: true })
    }
    if (url.pathname.startsWith('/api/billing/')) {
      return route.fulfill({ status: 503, json: { error: { code: 'TEST_ONLY' } } })
    }
    return baseline.respond(route)
  })

  const page = await context.newPage()
  page.on('pageerror', (error) => console.error('billing attention page error:', error.message))
  page.on('console', (message) => { if (message.type() === 'error') console.error('billing attention console:', message.text()) })
  page.on('requestfailed', (request) => console.error('billing attention request failed:', request.url(), request.failure()?.errorText))
  await page.goto(`${ADMIN_URL}/settings/usage`)
  await page.waitForTimeout(1000)
  console.log('billing attention route', page.url(), (await page.locator('body').innerText()).slice(0, 1200))
  await page.screenshot({ path: resolve(output, 'billing-member-attention-debug.png'), fullPage: true })
  await page.getByText('Platnost týmové platební karty skončila.', { exact: true }).waitFor()
  await page.getByText('Platba týmu vyžaduje vaši pozornost.', { exact: true }).waitFor()
  await page.getByRole('button', {
    name: 'Požádat správce fakturace o doplnění kreditů', exact: true,
  }).click()
  await page.getByText('Správce fakturace dostal upozornění.', { exact: true }).waitFor()
  assert.deepEqual(fundingRequests, [{ locale: 'cs', body: {} }])
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1))
  await page.screenshot({ path: resolve(output, 'billing-member-attention-funding-phone.png'), fullPage: true })
  console.log(JSON.stringify({
    case: 'member sees localized source attention and sends a funding request at 390px',
    fundingRequests: fundingRequests.length,
    passed: true,
    screenshot: resolve(output, 'billing-member-attention-funding-phone.png'),
  }))
} finally {
  await context?.close()
  await browser?.close()
  await stopProcess(server)
}
