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
const credits = JSON.parse(await readFile(resolve(
  REPO_ROOT, 'admin/e2e/billing-recovery/fixtures/cs/credits-member.json',
), 'utf8'))
credits.automatic_top_up.payment_method.status = 'expired'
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
      product: 'nessie',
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
  let delivered = true
  await context.route('**/api/**', async (route) => {
    const url = new URL(route.request().url())
    const json = (data) => route.fulfill({ json: { data } })
    if (url.pathname === '/api/v1/billing-platform/billing/capability') {
      return json({ canManageBilling: false, canReadTeamUsage: false, canReadStatement: false, scope: {
        organisationId: credits.subject.organisation_id,
        teamId: credits.subject.team_id,
        tokenVersion: 7,
        userId: credits.subject.user_id,
      } })
    }
    if (url.pathname === '/api/v1/billing-platform/billing/credits' && route.request().method() === 'GET') {
      assert.equal(url.searchParams.get('locale'), 'cs')
      return json(credits)
    }
    if (url.pathname === '/api/v1/billing-platform/billing/credits/funding-request' && route.request().method() === 'POST') {
      fundingRequests.push({ locale: url.searchParams.get('locale'), body: route.request().postDataJSON() })
      return json({ delivered })
    }
    if (url.pathname.startsWith('/api/v1/billing-platform/billing/')) {
      return route.fulfill({ status: 503, json: { error: { code: 'TEST_ONLY' } } })
    }
    return baseline.respond(route)
  })

  const page = await context.newPage()
  await page.goto(`${ADMIN_URL}/settings/usage`, { waitUntil: 'domcontentloaded' })
  await page.getByText('Platnost týmové platební karty skončila.', { exact: true }).waitFor()
  await page.getByText('Platbu týmu je potřeba zkontrolovat.', { exact: true }).waitFor()
  // One button in Nessie's words; undelivered it stays to ask again, delivered it becomes the sentence.
  const ask = page.getByRole('button', { name: 'Požádat o kredity', exact: true })
  delivered = false
  await ask.click()
  await page.getByText('Upozornění se nepodařilo doručit. Kontaktujte správce týmu.', { exact: true }).waitFor()
  delivered = true
  await ask.click()
  await page.getByText('Dali jsme vědět správci fakturace.', { exact: true }).waitFor()
  assert.equal(await ask.count(), 0, 'Asked: the button is gone')
  assert.deepEqual(fundingRequests, [{ locale: 'cs', body: {} }, { locale: 'cs', body: {} }])
  assert.doesNotMatch(await page.getByTestId('uoa-billing-credits').innerText(), /\b(?:UOA|SSO|Team credits|Member view)\b/)
  assert.ok(await page.getByTestId('uoa-billing-credits').evaluate((element) => {
    const bounds = element.getBoundingClientRect()
    return bounds.right <= window.innerWidth + 1 && element.scrollWidth <= element.clientWidth + 1
  }), 'member billing content must fit the viewport, even when its shell clips overflow')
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
