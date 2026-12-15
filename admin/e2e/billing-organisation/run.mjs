import { respondBillingShell, captureBillingState } from './shell.mjs'
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { createSidebarMenuFixtures, ids } from '../sidebar-menus/fixtures.mjs'
import { enforceHostedBillingPolicy } from '../billing-cycles/hosted-policy.mjs'
import { organisationOverview, organisationAddons, disableAutomaticTopUpFixture } from './fixtures.mjs'
import { verifyPaymentRecovery } from './payment-recovery.mjs'
import { verifyAuthorityRecovery } from './authority-recovery.mjs'
import { verifyEmptyTeamRecovery } from './empty-team-recovery.mjs'
import { verifyOverviewDoorways } from './overview-doorways.mjs'
import { verifyRegionRecovery } from './region-recovery.mjs'
import { verifyTeamReader } from './team-reader.mjs'

const output = process.env.BILLING_ORGANISATION_PROOF_DIR
assert.ok(output, 'Set BILLING_ORGANISATION_PROOF_DIR outside the checkout')
await mkdir(output, { recursive: true })
const root = new URL('../../../packages/billing-statement-protocol/fixtures/', import.meta.url)
const credits = JSON.parse(await readFile(new URL('billing-credits-v1.example.json', root), 'utf8'))
const statement = JSON.parse(await readFile(new URL('billing-statement-v2.example.json', root), 'utf8'))
const cycle = JSON.parse(await readFile(new URL('billing-cycles-v2.example.json', root), 'utf8')).detail
const subject = { product: 'nessie', organisation_id: ids.org, team_id: ids.team, user_id: ids.user }
const report = []
const server = await startAdmin({ reuseExisting: false })
let browser
try {
  assert.match(await (await fetch(ADMIN_URL)).text(), /@vite\/client/)
  browser = await launchBrowser()
  for (const [device, width] of [['desktop', 1280], ['phone', 390]]) {
    if (process.argv.includes('--team-reader-only')) {
      report.push(...await verifyTeamReader({ browser, device, width, output }))
      continue
    }
    if (process.argv.includes('--region-recovery-only')) {
      report.push(...await verifyRegionRecovery({ browser, device, width, output, credits, statement, subject }))
      continue
    }
    if (process.argv.includes('--payment-recovery-only')) {
      report.push(...await verifyPaymentRecovery({ browser, device, width, output, credits, statement, subject }))
      continue
    }
    if (process.argv.includes('--overview-doorways-only')) {
      report.push(...await verifyOverviewDoorways({ browser, device, width, output, credits, statement, subject }))
      continue
    }
    for (const scenario of process.argv.includes('--headlines-only') ? ['first-time', 'confirmed']
      : ['first-time', 'confirmed', 'held', 'metering-unavailable', 'funding-unavailable',
        'attention', 'addons', 'addons-unavailable', 'member', 'local-owner-refused', 'capability-unavailable']) {
      const member = scenario === 'member' || scenario === 'local-owner-refused'
      const context = await browser.newContext({ viewport: { width, height: device === 'phone' ? 844 : 900 },
        hasTouch: width < 500, locale: 'en-GB' })
      await enforceHostedBillingPolicy(context, ADMIN_URL)
      await context.addInitScript(() => {
        localStorage.setItem('nessie.admin.token', 'organisation-billing-fixture')
        localStorage.setItem('nessie.language', 'en-GB')
      })
      const shell = createSidebarMenuFixtures({ session: (account) => ({ ...account,
        auth: { ...account.auth, providerType: 'uoa', providerId: 'fixture-uoa' },
        uoaTeams: [{ organizationId: ids.org, teamId: ids.team, label: 'Delivery', active: true }],
        user: { ...account.user, roleIds: scenario === 'local-owner-refused' ? ['owner'] : ['member'],
          preferences: { ...account.user.preferences, theme: 'daylight' } },
      }) })
      const overview = organisationOverview({ credits, statement, subject,
        billingContext: 'fixture-original-displayed-context' })
      if (scenario === 'confirmed') {
        overview.financial_scope.mode = 'live'
        overview.sections.funding.data.collection.stripe_mode = 'live'
        overview.sections.subscription.data.collection.stripe_mode = 'live'
        for (const request of [overview.sections.history.data.cycles_request,
          overview.sections.history.data.invoices_request]) request.body.billing_mode = 'live'
        overview.sections.credits.data.billing_status = { settlement_state: 'current', message: 'Credits are up to date.' }
        // This synthetic settled case has a USD tariff and USD invoice sources.
        Object.assign(overview.sections.subscription.data.plan.monthly_subscription,
          { currency: 'USD', display: 'US$20.00' })
      }
      const subscribe = overview.sections.subscription.data.actions.find((action) => action.id === 'upgrade')
      assert.ok(subscribe)
      subscribe.enabled = true
      subscribe.disabled_reason = null
      if (scenario === 'first-time') {
        const creditData = overview.sections.credits.data
        for (const key of ['confirmed_balance', 'spendable_balance']) creditData[key] = {
          credits: '0', display: '0 credits', usd_equivalent: { amount: '0', currency: 'USD', display: 'US$0' },
        }
        creditData.billing_status = { settlement_state: 'current', message: 'Credits are up to date.' }
        overview.sections.subscription.data.subscription = null
        overview.sections.subscription.data.actions = [subscribe]
        subscribe.label = 'Subscribe'
        disableAutomaticTopUpFixture(overview.sections.funding.data.automatic_top_up)
      }
      if (scenario === 'confirmed') overview.sections.accrued_bill = { state: 'confirmed', message: 'Confirmed organisation bill.',
        data: { as_of: '2026-11-07T22:00:00.000Z', period: { month: '2026-11',
          starts_at: '2026-11-01T00:00:00.000Z', ends_at: '2026-12-01T00:00:00.000Z' },
        totals: cycle.totals, lines: [] } }
      if (scenario === 'metering-unavailable') overview.sections.accrued_bill = { state: 'unavailable',
        code: 'LEDGER_METERING_PORTFOLIO_RESPONSE_INVALID', message: 'Usage could not be confirmed. Retry to check again.' }
      if (scenario === 'funding-unavailable') overview.sections.funding = { state: 'unavailable',
        code: 'BILLING_FUNDING_UNAVAILABLE', message: 'Payment options could not be loaded.' }
      if (scenario === 'attention') overview.sections.attention = { state: 'confirmed', message: 'Payment needs attention.',
        data: [{ event_key: 'org-payment-card-expired', kind: 'card_expired' }] }
      let capabilityUnavailable = scenario === 'capability-unavailable'
      const addon = organisationAddons(subject, overview.financial_scope.mode,
        'fixture-original-displayed-context', scenario === 'addons')
      const subscribedAddon = structuredClone(addon.recurring_addons)
      let addonSubscribed = false
      for (const offer of addon.recurring_addons.offers) {
        offer.subscription = null
        offer.entitlement = { state: 'inactive', display_status: 'Private research is off',
          description: 'Subscribe to enable private research for this team.' }
        offer.actions = offer.actions.filter((action) => action.id === 'subscribe')
        Object.assign(offer.actions[0], { enabled: true, disabled_reason: null })
      }
      const financialReads = []
      const writes = []
      await context.route('https://checkout.stripe.com/**', (route) => route.fulfill({
        contentType: 'text/html', body: '<h1>Synthetic checkout</h1>',
      }))
      await context.route('**/api/**', async (route) => {
        const path = new URL(route.request().url()).pathname
        const json = (data) => route.fulfill({ json: { data } })
        if (path === '/api/v1/billing-platform/billing/capability') return capabilityUnavailable
          ? route.fulfill({ status: 503, json: { error: { code: 'UOA_BILLING_UPSTREAM_REJECTED' } } })
          : json({ canManageBilling: !member, canReadTeamUsage: false, canReadStatement: !member,
            scope: { organisationId: ids.org, teamId: ids.team, userId: ids.user, tokenVersion: 7 } })
        if (path === '/api/v1/billing-platform/billing/credits/funding-request') {
          writes.push({ path, body: route.request().postDataJSON() })
          return json({ delivered: true })
        }
        if (path.startsWith('/api/v1/billing-platform/billing/')) financialReads.push(path)
        if (path === '/api/v1/billing-platform/billing/overview') return json(overview)
        if (path === '/api/v1/billing-platform/billing/recurring-addons') return scenario === 'addons-unavailable'
          ? route.fulfill({ status: 503, json: { error: { code: 'BILLING_ADDONS_UNAVAILABLE', message: 'Unavailable' } } })
          : json(addonSubscribed ? subscribedAddon : addon.recurring_addons)
        if (path.startsWith('/api/v1/billing-platform/billing/recurring-addons/subscriptions/') && path.endsWith('/cancellation/preview')) {
          writes.push({ path, body: route.request().postDataJSON() })
          return json(addon.cancellation_preview)
        }
        if (path.endsWith('/recurring-addons/cancellation/confirm')) {
          writes.push({ path, body: route.request().postDataJSON() })
          return json(addon.cancellation_confirmation)
        }
        if (path === '/api/v1/billing-platform/billing/credits' || path === '/api/v1/billing-platform/billing/statement') {
          throw new Error('The retired team projection must not be requested')
        }
        if (path === '/api/v1/billing-platform/billing/region') return json({ region: 'US', currency: 'USD', can_set: false,
          suggested_region: null, suggested_currency: null, suggested_from: null })
        if (path.startsWith('/api/v1/billing-platform/billing/credits/top-ups/') || path === '/api/v1/billing-platform/billing/actions/upgrade'
          || (path.startsWith('/api/v1/billing-platform/billing/credits/auto-top-up/options/') && path.endsWith('/setup'))
          || (path.startsWith('/api/v1/billing-platform/billing/recurring-addons/offers/') && path.endsWith('/subscribe'))) {
          writes.push({ path, body: route.request().postDataJSON() })
          if (path.includes('/recurring-addons/')) addonSubscribed = true
          return json({ redirect_url: 'https://checkout.stripe.com/c/pay/organisation-fixture' })
        }
        return respondBillingShell(route, shell)
      })
      const page = await context.newPage()
      const errors = []
      page.on('pageerror', (error) => errors.push(error.message))
      await page.goto(`${ADMIN_URL}${scenario === 'first-time' ? '/admin' : '/admin/billing'}`,
        { waitUntil: 'domcontentloaded' })
      if (scenario === 'first-time') await page.getByRole('link', { name: 'Usage + Billing', exact: true }).click()
      if (scenario === 'capability-unavailable') {
        await page.getByRole('button', { name: 'Retry', exact: true }).waitFor()
        assert.deepEqual(financialReads, [], 'an unavailable authority admits no financial queries')
        await captureBillingState(page, resolve(output, `${device}-${scenario}.png`))
        capabilityUnavailable = false
        await page.getByRole('button', { name: 'Retry', exact: true }).click()
      }
      if (member) {
        await page.getByText('Only organisation owners and admins can view organisation billing.', { exact: true }).waitFor()
        assert.deepEqual(financialReads, [], 'a local owner cannot override the upstream member refusal')
        assert.equal(await page.getByTestId('organisation-billing-overview').count(), 0)
        await captureBillingState(page, resolve(output, `${device}-${scenario}.png`))
        await page.getByRole('button', { name: 'Ask for credits', exact: true }).click()
        await page.getByText('Your billing manager has been told.', { exact: true }).waitFor()
        assert.equal(financialReads.length, 0, 'Ask requires no financial read')
        assert.deepEqual(writes, [{ path: '/api/v1/billing-platform/billing/credits/funding-request', body: {} }])
      } else {
        await page.getByTestId('remaining-credits').waitFor()
        assert.match(await page.getByTestId('remaining-credits').innerText(), scenario === 'first-time' ? /0 credits/ : /34,125/)
        await page.getByText('All teams in this organisation', { exact: false }).waitFor()
        assert.equal(await page.getByRole('button', { name: 'View statement', exact: true }).count(), 0)
        if (scenario === 'confirmed') await page.getByTestId('accrued-bill').waitFor()
        else assert.equal(await page.getByTestId('accrued-bill').count(), 0, 'unconfirmed bills have no numeric total')
        if (scenario === 'held') assert.equal(await page.getByRole('button', { name: 'Retry', exact: true }).count(), 0,
          'a reconciliation hold does not promise that Retry will clear it')
        if (scenario === 'metering-unavailable') await page.getByText('Usage could not be confirmed. Retry to check again.').waitFor()
        if (scenario === 'funding-unavailable') await page.getByText('Payment options could not be loaded.').waitFor()
        else {
          await page.getByRole('button', { name: 'Buy credits', exact: true }).click()
          await page.getByRole('dialog').waitFor()
          if (scenario === 'confirmed' || scenario === 'first-time') {
            await page.getByRole('dialog').getByRole('button', { name: /Buy .*credits/u }).click()
            await page.getByRole('heading', { name: 'Synthetic checkout' }).waitFor()
            assert.equal(writes.length, 1)
            await page.goBack({ waitUntil: 'domcontentloaded' })
            await page.getByTestId('remaining-credits').waitFor()
          } else await page.keyboard.press('Escape')
          await page.getByRole('button', { name: 'Automatic top-up', exact: true }).click()
          await page.getByRole('dialog').waitFor()
          if (scenario === 'first-time') {
            await page.getByRole('dialog').getByRole('button', { name: 'Set up automatic top-up', exact: true }).click()
            await page.getByRole('heading', { name: 'Synthetic checkout' }).waitFor()
            assert.equal(writes.length, 2)
            await page.goBack({ waitUntil: 'domcontentloaded' })
            await page.getByTestId('remaining-credits').waitFor()
          } else await page.keyboard.press('Escape')
        }
        assert.ok(await page.getByTestId('uoa-billing-action-upgrade').isVisible(), 'subscription remains reachable')
        if (scenario === 'attention') await page.getByTestId('billing-credit-attention').waitFor()
        assert.ok(await page.getByRole('link', { name: 'View billing cycles', exact: true }).isVisible())
        if (scenario === 'confirmed' || scenario === 'first-time') {
          await page.getByTestId('uoa-billing-action-upgrade').click()
          await page.getByRole('heading', { name: 'Synthetic checkout' }).waitFor()
          assert.equal(writes.length, scenario === 'first-time' ? 3 : 2)
          await page.goBack({ waitUntil: 'domcontentloaded' })
          await page.getByTestId('remaining-credits').waitFor()
        }
        if (scenario === 'addons') {
          const panel = page.getByTestId('uoa-billing-recurring-addons')
          await panel.getByRole('heading', { name: 'Add-ons for Delivery', exact: true }).waitFor()
          assert.equal(await panel.getByRole('button', { name: 'Cancel private research', exact: true }).count(), 0)
          await captureBillingState(page, resolve(output, `${device}-addons-first-time.png`), panel)
          await panel.getByRole('button', { name: 'Subscribe for $50.00/month', exact: true }).click()
          await page.getByRole('heading', { name: 'Synthetic checkout' }).waitFor()
          await page.goBack({ waitUntil: 'domcontentloaded' })
          await panel.getByText('Private research is active', { exact: false }).waitFor()
          assert.equal(await panel.getByRole('button', { name: 'Subscribe for $50.00/month', exact: true }).count(), 0)
          await panel.getByRole('button', { name: 'Cancel private research', exact: true }).click()
          await page.getByRole('dialog').getByRole('button', { name: 'Confirm cancellation', exact: true }).click()
          await page.getByRole('dialog').getByText('Cancellation scheduled', { exact: true }).waitFor()
          await page.getByRole('dialog').getByText('Close', { exact: true }).click()
          assert.equal(writes.at(-1).body.preview_token, addon.cancellation_preview.preview_token)
          assert.equal(writes.at(-1).body.idempotency_key, addon.cancellation_preview.idempotency_key)
        }
        for (const write of writes.filter((write) => !write.path.endsWith('/cancellation/confirm'))) {
          assert.equal(write.body.billing_context, 'fixture-original-displayed-context')
        }
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
      assert.deepEqual(errors, [])
      const target = scenario.startsWith('addons') ? page.getByTestId('uoa-billing-recurring-addons')
        : scenario === 'attention' ? page.getByTestId('billing-credit-attention')
          : scenario === 'funding-unavailable' ? page.getByText('Payment options could not be loaded.', { exact: true })
            : page.getByRole('heading', { name: 'Credits and billing', exact: true })
      await captureBillingState(page, resolve(output, `${device}-${scenario}${scenario === 'capability-unavailable'
        ? '-recovered' : member ? '-ask-delivered' : ''}.png`), target)
      report.push({ device, scenario, financialReads, writes })
      await context.close()
    }
    if (process.argv.includes('--headlines-only') || process.argv.includes('--screens-only')) continue
    report.push(...await verifyTeamReader({ browser, device, width, output }))
    report.push(...await verifyRegionRecovery({ browser, device, width, output, credits, statement, subject }))
    report.push(...await verifyPaymentRecovery({ browser, device, width, output, credits, statement, subject }))
    report.push(...await verifyAuthorityRecovery({ browser, device, width, output, credits, statement, subject }))
    report.push(...await verifyEmptyTeamRecovery({ browser, device, width, output }))
    report.push(...await verifyOverviewDoorways({ browser, device, width, output, credits, statement, subject }))
  }
  await writeFile(resolve(output, 'evaluation.json'), JSON.stringify(report, null, 2))
  console.log(`Organisation billing passed ${report.length} desktop/phone cases: ${output}`)
} finally {
  await browser?.close()
  await stopProcess(server)
}
