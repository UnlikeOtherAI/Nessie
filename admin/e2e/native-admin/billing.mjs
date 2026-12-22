import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { organisationOverview, organisationAddons } from '../billing-organisation/fixtures.mjs'

const fixture = async name => JSON.parse(await readFile(new URL(
  '../../../packages/billing-statement-protocol/fixtures/billing-' + name + '-v1.example.json', import.meta.url)))
const { team_overview: team } = await fixture('authority')
const actions = await fixture('consumer-actions')

export async function checkBilling({ page, platform, tap, visible, notice, base, fixtures }) {
  const root = '/api/v1/billing-platform/billing/'
  const enter = () => page.goto(base + '/admin/billing')
  const subject = { user_id: 'member', organisation_id: 'studio', team_id: 'current' }
  const context = 'fixture-financial-binding'
  const account = organisationOverview({ subject, billingContext: context })
  const addon = organisationAddons(subject, account.financial_scope.mode, context, true)
  const calls = []
  const writes = []
  let role = 'member'
  const items = () => page.evaluate(() => window.probe.screen.items.map(item => item.id))
  const noBinding = async () => {
    const screen = await page.evaluate(() => JSON.stringify(window.probe.screen))
    assert.ok(!screen.includes(context))
    assert.ok(!screen.includes(actions.cancellation_preview.preview_token))
    assert.ok(!screen.includes(addon.cancellation_preview.idempotency_key))
  }
  await page.route('**' + root + '**', route => {
    const request = route.request()
    const path = new URL(request.url()).pathname.slice(root.length)
    const reply = data => route.fulfill({ json: { data } })
    calls.push(path)
    if (request.method() !== 'GET') writes.push(path)
    if (path === 'capability') return reply({ canManageBilling: role === 'manager', canReadTeamUsage: role === 'reader',
      scope: { teamId: fixtures.teamId, organisationId: subject.organisation_id,
        userId: subject.user_id, tokenVersion: 1 } })
    if (path === 'credits/funding-request') return reply({ delivered: true })
    if (path === 'team-overview') return reply(team)
    if (path === 'overview') return reply(account)
    if (path === 'recurring-addons') return reply(addon.recurring_addons)
    if (path === 'region') return reply({ region: 'UK', currency: 'GBP', can_set: false })
    if (path === 'cancellation/preview') return reply(actions.cancellation_preview)
    if (path.endsWith('/cancellation/preview')) return reply(addon.cancellation_preview)
    return route.fulfill({ status: 403, json: { error: { code: 'UOA_BILLING_FORBIDDEN', message: 'Billing access denied.' } } })
  })
  await enter()
  await tap('ask')
  await visible('sent')
  for (const pageName of ['cycles', 'invoices']) {
    await page.goto(base + '/admin/billing/' + pageName)
    await visible('denied')
  }
  assert.ok(calls.every(path => ['capability', 'credits/funding-request'].includes(path)))
  role = 'reader'
  await enter()
  await visible('retained')
  assert.ok(calls.includes('team-overview'))
  assert.ok(!calls.includes('overview') && !calls.includes('recurring-addons'))
  assert.ok(!(await items()).includes('buy'))
  role = 'manager'
  await enter()
  await visible('addon-0-cancel')
  await visible('cycles-' + account.financial_scope.mode)
  await visible('invoices-' + account.financial_scope.mode)
  if (platform === 'ios') {
    await visible('support')
    const rows = await items()
    for (const id of ['buy', 'automatic', 'plan-portal', 'plan-upgrade', 'addon-0-subscribe']) assert.ok(!rows.includes(id))
  } else {
    await tap('buy')
    await notice('offer-0')
    await noBinding()
    await tap('close')
    await tap('automatic')
    await notice('option-0')
    await noBinding()
    await tap('close')
  }
  await tap('plan-cancel')
  await notice('confirm')
  await noBinding()
  await tap('close')
  await tap('addon-0-cancel')
  await notice('ends')
  await noBinding()
  await tap('close')
  assert.deepEqual(writes.slice(0, 2), ['credits/funding-request', 'cancellation/preview'])
  assert.equal(writes.length, 3)
  assert.match(writes[2], /^recurring-addons\/subscriptions\/[^/]+\/cancellation\/preview$/)
}
