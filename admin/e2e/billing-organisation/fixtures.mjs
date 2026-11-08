import { readFile } from 'node:fs/promises'
import { organisationPresentation } from './presentation.mjs'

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
  // Current UOA catalogue copy, not the public conformance fixture's developer prose.
  fixture.recurring_addons.description = 'These controls target the selected team or the shown subscribing user. '
    + 'The organisation is the payer. They do not list every add-on instance in the organisation.'
  for (const offer of fixture.recurring_addons.offers) {
    offer.description = 'Private research for this team.'
    offer.benefits = ['Private research for this team.']
    offer.entitlement.description = 'You can use this add-on.'
  }
  if (!offers) fixture.recurring_addons.offers = []
  for (const offer of fixture.recurring_addons.offers) for (const action of offer.actions) {
    Object.assign(action.request.body, subject, { billing_context: billingContext })
  }
  Object.assign(fixture.cancellation_preview.confirm_action.body, subject)
  return fixture
}

export const disableAutomaticTopUpFixture = (automatic) => {
  Object.assign(automatic, { state: 'disabled', display_status: 'Automatic top-up is off',
    description: 'Set up automatic top-up to keep this organisation funded.', threshold: null,
    refill_offer_id: null, monthly_cap: null, remaining_monthly_cap: null,
    payment_method: { status: 'missing', display: 'No payment method' },
    consent: { status: 'missing', version: null, consented_at: null, consented_by: null,
      description: 'Review the threshold, refill charge and monthly cap before consenting.' },
    disable_action: null, recover_action: null })
  for (const option of automatic.options) {
    option.selected = false
    Object.assign(option.setup_action, { enabled: true, disabled_reason: null })
    Object.assign(option.update_action, { enabled: false, disabled_reason: 'Set up a payment method first.' })
  }
}

/** Synthetic canonical organisation responses for the real browser boundary. */
export const organisationOverview = ({ credits, statement, subject, billingContext, locale = 'en-GB' }) => {
  const overview = structuredClone(source.overview)
  const [confirmed, pending, balance, balancePending] = organisationPresentation[locale]
  overview.sections.accrued_bill.message = pending
  overview.sections.credits.message = balance
  overview.sections.credits.data.billing_status.message = balancePending
  for (const section of [overview.sections.funding, overview.sections.subscription, overview.sections.history]) {
    section.message = confirmed
  }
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
  if (locale === 'en-GB' || locale === 'en-US') {
    const funding = overview.sections.funding.data
    if (funding.funding_policy) Object.assign(funding.funding_policy, {
      title: 'Add organisation credits',
      description: 'Credits pay for using connected services. Subscriptions are charged separately.',
    })
    if (funding.automatic_top_up.state === 'active') {
      funding.automatic_top_up.description = 'The saved balance threshold, refill amount, and monthly limit apply.'
    }
  }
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
