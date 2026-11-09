import { billingOrganisationCapabilitiesV1ConformanceFixture,
  billingOrganisationOverviewV1ConformanceFixture,
  type BillingCreditsManagerV1, type BillingOrganisationOverviewV1, type BillingStatementV2,
} from '@unlikeotherai/billing-statement-protocol'
import { subjectBody } from './uoa-billing-statement-fixtures.js'

export const organisationCapabilities = () => ({
  ...structuredClone(billingOrganisationCapabilitiesV1ConformanceFixture), subject: { ...subjectBody },
  financial_scope: { ...billingOrganisationCapabilitiesV1ConformanceFixture.financial_scope!,
    organisation_id: subjectBody.organisation_id },
})

export const organisationOverview = (options: {
  credits?: BillingCreditsManagerV1; statement?: Pick<BillingStatementV2, 'plan' | 'collection' | 'subscription' | 'capabilities' | 'actions'>
} = {}): BillingOrganisationOverviewV1 => {
  const result = structuredClone(billingOrganisationOverviewV1ConformanceFixture)
  result.subject = { ...subjectBody }
  result.financial_scope.organisation_id = subjectBody.organisation_id
  const mode = options.credits?.collection.stripe_mode ?? options.statement?.collection.stripe_mode
  if (mode) result.financial_scope.mode = mode === 'live' ? 'live' : 'sandbox'
  if (options.credits) {
    const { capabilities, funding_policy, automatic_top_up, conversion, collection, region_rate } = options.credits
    result.sections.funding = { state: 'confirmed', message: 'Confirmed funding.', data: {
      capabilities, funding_policy, automatic_top_up, conversion, collection, ...(region_rate ? { region_rate } : {}),
    } }
  }
  if (options.statement) {
    const { plan, collection, subscription, capabilities, actions } = options.statement
    result.sections.subscription = { state: 'confirmed', message: 'Confirmed subscription.',
      data: structuredClone({ plan, collection, subscription, capabilities, actions }) }
  }
  for (const section of [result.sections.funding, result.sections.subscription]) {
    if (section.state === 'confirmed') section.data.collection.stripe_mode = result.financial_scope.mode === 'live' ? 'live' : 'test'
  }
  if (result.sections.history.state === 'confirmed') {
    const subject = { ...subjectBody, financial_scope: 'organisation' as const, billing_mode: result.financial_scope.mode }
    result.sections.history.data.cycles_request.body = subject
    result.sections.history.data.invoices_request.body = { ...subject, charge_month: '2026-11' }
  }
  return result
}
