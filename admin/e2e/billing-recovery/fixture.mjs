import { respondBillingShell } from '../billing-organisation/shell.mjs'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { REPO_ROOT } from '../navigation/lib/config.mjs'
import { createSidebarMenuFixtures, ids } from '../sidebar-menus/fixtures.mjs'
import { organisationOverview } from '../billing-organisation/fixtures.mjs'

export const sourceFixtures = {}
for (const locale of ['cs', 'de']) {
  sourceFixtures[locale] = {}
  for (const name of ['credits-manager', 'credits-member', 'statement', 'addons', 'purchase-status']) {
    sourceFixtures[locale][name] = JSON.parse(await readFile(resolve(
      REPO_ROOT, 'admin/e2e/billing-recovery/fixtures', locale, `${name}.json`,
    ), 'utf8'))
  }
}
const scope = { organisationId: ids.org, teamId: ids.team, tokenVersion: 7, userId: ids.user }

export const fixtureContext = async (browser, {
  width = 1280, touch = false, native = false, canManage = true, nativeOutcome = 'opened', locale = 'cs',
} = {}) => {
  const context = await browser.newContext({ viewport: { width, height: 900 }, locale, hasTouch: touch })
  await context.addInitScript(({ nativeShell, outcome, language }) => {
    localStorage.setItem('nessie.admin.token', 'synthetic-billing-ux')
    if (!localStorage.getItem('nessie.language')) localStorage.setItem('nessie.language', language)
    if (nativeShell) {
      window.__nessieNativeShell = {
        connectorAuthorizationAcknowledgement: outcome !== 'unsupported', formFactor: 'phone', platform: 'android',
      }
      window.__billingOpened = []
      window.ReactNativeWebView = { postMessage: (raw) => {
        const message = JSON.parse(raw)
        if (message.type === 'nessie:connector-authorization') {
          window.__billingOpened.push(message)
          window.dispatchEvent(new CustomEvent('nessie:native-connector-authorization-result', {
            detail: { requestId: message.requestId, outcome: Array.isArray(outcome) ? outcome.shift() : outcome },
          }))
        }
      } }
    }
  }, { nativeShell: native, outcome: nativeOutcome, language: locale })
  const baseline = createSidebarMenuFixtures()
  const initialLocale = locale
  const state = {
    capabilityError: false,
    credits: structuredClone(sourceFixtures[locale][canManage ? 'credits-manager' : 'credits-member']),
    statement: structuredClone(sourceFixtures[locale].statement),
    addons: structuredClone(sourceFixtures[locale].addons),
    creditsFailure: false,
    purchaseStatusReads: [],
    purchaseStatusSequence: [],
    purchaseStatusFailure: false,
    purchaseStatusContinuations: false,
    reads: 0,
    creditReadTimes: [],
    purchases: 0,
    billingRequests: [],
    financialReads: [],
    retiredReads: [],
    notifications: [],
  }
  await context.route('**/api/**', async (route) => {
    const url = new URL(route.request().url())
    const path = url.pathname
    const json = (data) => route.fulfill({ json: { data } })
    if (path === '/api/v1/identity/themes') return json({ themes: [], organizationDefault: null, teamDefault: null,
      effectiveDefault: 'nessie', canManageOrganization: true, canManageTeam: true })
    if (path.startsWith('/api/v1/billing-platform/billing/')) state.billingRequests.push(url)
    if (path === '/api/v1/billing-platform/billing/capability') {
      if (state.capabilityError) return route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE' } } })
      return json({ canManageBilling: canManage, canReadTeamUsage: false, canReadStatement: canManage, scope })
    }
    if (path === '/api/v1/billing-platform/billing/credits/funding-request') {
      state.notifications.push(route.request().postDataJSON())
      return json({ delivered: true })
    }
    if (['/api/v1/billing-platform/billing/credits', '/api/v1/billing-platform/billing/statement'].includes(path)) {
      state.retiredReads.push(path)
      return route.fulfill({ status: 410, json: { error: { code: 'RETIRED_FIXTURE' } } })
    }
    if (path.startsWith('/api/v1/billing-platform/billing/')) {
      state.financialReads.push(path)
      if (!canManage) return route.fulfill({ status: 403, json: { error: { code: 'BILLING_MANAGER_REQUIRED' } } })
    }
    if (path === '/api/v1/billing-platform/billing/region') return json({ region: 'US', currency: 'USD', can_set: false,
      suggested_region: null, suggested_currency: null, suggested_from: null })
    if (path === '/api/v1/agents/designer/chat') return route.fulfill({
      contentType: 'text/event-stream',
      body: 'event: error\ndata: {"code":"CREDITS_EXHAUSTED"}\n\n',
    })
    if (path === '/api/v1/inference/tiers') return json({ referenceCredits: null, residency: 'global', tiers: [] })
    if (path === '/api/v1/billing-platform/billing/overview') {
      state.reads += 1
      state.creditReadTimes.push(Date.now())
      const locale = url.searchParams.get('locale')
      assert.ok(sourceFixtures[locale], 'overview must use a supported selected language')
      const source = locale === initialLocale ? state : {
        credits: sourceFixtures[locale]['credits-manager'], statement: sourceFixtures[locale].statement,
      }
      const overview = organisationOverview({ credits: source.credits, statement: source.statement, locale,
        subject: { product: 'nessie', organisation_id: ids.org, team_id: ids.team, user_id: ids.user } })
      if (state.creditsFailure) overview.sections.credits = {
        state: 'unavailable', code: 'UOA_BILLING_UPSTREAM_REJECTED', message: 'Credits are unavailable.',
      }
      return json(overview)
    }
    if (path === '/api/v1/billing-platform/billing/credits/purchase-status') {
      state.purchaseStatusReads.push({ locale: url.searchParams.get('locale'), purchaseId: url.searchParams.get('purchase_id') })
      if (state.purchaseStatusFailure) return route.fulfill({
        status: 503, json: { error: { code: 'UOA_BILLING_UPSTREAM_REJECTED' } },
      })
      const next = state.purchaseStatusSequence.shift() ?? 'succeeded'
      const locale = url.searchParams.get('locale') ?? 'en-US'
      const sourceCopy = sourceFixtures[locale]?.['purchase-status'].states[next]
      assert.ok(sourceCopy, 'purchase state must have source-authored copy in the selected language')
      return json({
        awaiting_confirmation: next === 'processing',
        message: sourceCopy.message,
        purchase_id: 'synthetic-purchase-123',
        schema_version: 1,
        state: next,
        title: sourceCopy.title,
        ...(state.purchaseStatusContinuations && ['open', 'requires_action', 'failed'].includes(next) ? {
          continuation: {
            purchase_id: 'synthetic-purchase-123',
            redirect_url: 'https://checkout.stripe.com/c/pay/synthetic-billing-test',
          },
        } : {}),
      })
    }
    if (path === '/api/v1/billing-platform/billing/recurring-addons') return json(url.searchParams.get('locale') === initialLocale
      ? state.addons : sourceFixtures[url.searchParams.get('locale')].addons)
    if (path.startsWith('/api/v1/billing-platform/billing/credits/top-ups/')) {
      state.purchases += 1
      return json({
        purchase_id: 'synthetic-purchase-123',
        redirect_url: 'https://checkout.stripe.com/c/pay/synthetic-billing-test',
      })
    }
    // Any unmodelled money action fails closed at the synthetic HTTP boundary.
    if (path.startsWith('/api/v1/billing-platform/billing/')) return route.fulfill({ status: 503, json: { error: { code: 'TEST_ONLY' } } })
    return respondBillingShell(route, baseline)
  })
  await context.route('https://checkout.stripe.com/**', (route) => route.fulfill({
    contentType: 'text/html', body: '<main>Synthetic hosted checkout. No payment.</main>',
  }))
  const page = await context.newPage()
  return { context, page, state }
}
