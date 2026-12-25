/** The plan and payments of a family, in the billing service's own words, for whoever looks after them. */
import { readFileSync } from 'node:fs'
import { on, Refusal } from './routing.mjs'

/** What the billing service itself publishes as examples of its answers. */
const published = (name) => JSON.parse(readFileSync(
  new URL(`../../../packages/billing-statement-protocol/fixtures/${name}.example.json`, import.meta.url), 'utf8'))
const cycles = published('billing-cycles-v2')
const invoices = published('billing-customer-invoices-v1')

const money = (pence) => ({ amount_minor: pence, currency: 'GBP', display: `£${(pence / 100).toFixed(2)}` })
const credits = (count) => ({ credits: String(count), display: `${count.toLocaleString('en-GB')} credits` })
const confirmed = (data, message = '') => ({ state: 'confirmed', message, data })
const action = (id, label, option) => ({
  id, label, enabled: true, disabled_reason: null, request: { body: { billing_context: 'example', option_id: option } },
})
const offer = (id, pence, count) => ({
  id, available: true, unavailable_reason: null, description: '', payment_amount: money(pence),
  credits_received: credits(count), action: action('buy', `Pay ${money(pence).display}`),
})
const reload = (id, selected) => ({
  selected, threshold: { credits: '500' }, threshold_value: credits(500), refill_payment_amount: money(1000),
  refill_credits_received: credits(1000), monthly_cap: money(3000), setup_action: action('setup', 'Turn on', id),
})

const manages = (ctx) => {
  if (ctx.asker.role !== 'owner') throw new Refusal(403, 'FORBIDDEN')
}

on('GET /api/v1/billing-platform/billing/capability', (ctx) => {
  const allowed = ctx.asker.role === 'owner'
  return {
    canManageBilling: allowed, canReadStatement: allowed, canReadTeamUsage: allowed,
    scope: { organisationId: ctx.home.org, teamId: ctx.home.team, tokenVersion: 1, userId: ctx.asker.id },
  }
})
for (const [path, answer] of [
  ['cycles', cycles.list], ['cycles/detail', cycles.detail],
  ['invoices', invoices.list], ['invoices/detail', invoices.detail],
]) on(`GET /api/v1/billing-platform/billing/${path}`, (ctx) => {
  manages(ctx)
  return answer
})
on('GET /api/v1/billing-platform/billing/overview', (ctx) => {
  manages(ctx)
  const asOf = new Date().toISOString()
  return {
    financial_scope: { mode: 'live', epoch: 'example', organisation_id: ctx.home.org, revision: 1 },
    sections: {
      attention: confirmed([]),
      accrued_bill: confirmed({
        as_of: asOf, totals: [{ currency: 'GBP', total_due: money(900) }],
        lines: [
          { id: 'seats', label: 'Family plan, 4 people', amount: money(0) },
          { id: 'helpers', label: 'Helpers', amount: money(900) },
        ],
      }),
      credits: confirmed({
        as_of: asOf, spendable_balance: credits(1250), reserved_credits: credits(0),
        billing_status: { settlement_state: 'current', message: '' },
      }),
      funding: confirmed({
        capabilities: { can_top_up: true, can_manage_automatic_top_up: true },
        automatic_top_up: {
          state: 'disabled', display_status: 'Off', description: 'You top up yourself when credits run low.',
          options: [reload('small', true)], charged_this_month: money(0),
        },
        funding_policy: {
          title: 'Buy credits', description: 'Credits pay for what helpers do beyond the plan.',
          offers: [offer('small', 1000, 1000), offer('large', 2500, 2600)],
        },
        conversion: { credits_per_usd: '100' },
      }),
      subscription: confirmed({
        plan: { display_name: 'Family', monthly_subscription: { display: money(900).display, amount_role: 'total' } },
        subscription: { display_status: 'Active' }, actions: [action('manage', 'Manage payment')],
      }),
      history: confirmed({ captured_sources: [{ mode: 'live' }] }),
    },
  }
})
on('GET /api/v1/billing-platform/billing/recurring-addons', (ctx) => {
  manages(ctx)
  return { viewer: { role: 'billing_manager' }, subject: { team_id: ctx.home.team }, description: '', offers: [] }
})
