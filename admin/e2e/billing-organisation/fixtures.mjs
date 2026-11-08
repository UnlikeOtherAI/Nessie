import { readFile } from 'node:fs/promises'

const source = JSON.parse(await readFile(new URL(
  '../../../packages/billing-statement-protocol/fixtures/billing-organisation-v1.example.json', import.meta.url), 'utf8'))
const addonSource = JSON.parse(await readFile(new URL(
  '../../../packages/billing-statement-protocol/fixtures/billing-recurring-addons-v1.example.json', import.meta.url), 'utf8'))

export const organisationAddons = (subject, mode, billingContext, offers = false) => {
  const fixture = structuredClone(addonSource)
  fixture.recurring_addons.product.identifier = 'nessie'
  fixture.recurring_addons.subject = { user_id: subject.user_id,
    organisation_id: subject.organisation_id, team_id: subject.team_id }
  fixture.recurring_addons.collection.stripe_mode = mode === 'live' ? 'live' : 'test'
  if (!offers) fixture.recurring_addons.offers = []
  for (const offer of fixture.recurring_addons.offers) for (const action of offer.actions) {
    Object.assign(action, { enabled: true, disabled_reason: null })
    Object.assign(action.request.body, subject, { billing_context: billingContext })
  }
  Object.assign(fixture.cancellation_preview.confirm_action.body, subject)
  return fixture
}

/** Synthetic canonical organisation responses for the real browser boundary. */
export const organisationOverview = ({ credits, statement, subject, billingContext }) => {
  const overview = structuredClone(source.overview)
  overview.subject = { ...subject }
  overview.financial_scope.organisation_id = subject.organisation_id
  const mode = credits?.collection.stripe_mode ?? statement?.collection.stripe_mode
  if (mode) overview.financial_scope.mode = mode === 'live' ? 'live' : 'sandbox'
  if (credits) {
    overview.sections.funding.data = Object.fromEntries(['capabilities', 'funding_policy', 'automatic_top_up',
      'conversion', 'collection', 'region_rate'].filter((key) => credits[key] !== undefined)
      .map((key) => [key, structuredClone(credits[key])]))
    const { credits: amount, display, usd_equivalent } = credits.credit_balance
    const balance = { credits: amount, display, usd_equivalent }
    overview.sections.credits.data.confirmed_balance = balance
    overview.sections.credits.data.spendable_balance = balance
  }
  if (statement) overview.sections.subscription.data = Object.fromEntries(
    ['plan', 'collection', 'subscription', 'capabilities', 'actions'].map((key) => [key, structuredClone(statement[key])]))
  for (const section of [overview.sections.funding, overview.sections.subscription]) {
    section.data.collection.stripe_mode = overview.financial_scope.mode === 'live' ? 'live' : 'test'
  }
  const bind = (value) => {
    if (!value || typeof value !== 'object') return
    if (value.request?.body) Object.assign(value.request.body, subject,
      billingContext ? { billing_context: billingContext } : {})
    for (const child of Object.values(value)) bind(child)
  }
  bind(overview)
  const historySubject = { ...subject, financial_scope: 'organisation', billing_mode: overview.financial_scope.mode }
  overview.sections.history.data.cycles_request.body = historySubject
  overview.sections.history.data.invoices_request.body = { ...historySubject, charge_month: '2026-11' }
  return overview
}
