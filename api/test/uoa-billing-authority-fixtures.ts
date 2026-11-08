import { billingCapabilitiesV2ConformanceFixtures, billingTeamOverviewV1ConformanceFixture,
  type BillingCapabilitiesV2 } from '@unlikeotherai/billing-statement-protocol'
import { subjectBody } from './uoa-billing-statement-fixtures.js'

export const billingAuthority = (access: BillingCapabilitiesV2['access'] = 'organisation_manager') => {
  const result: BillingCapabilitiesV2 = structuredClone(billingCapabilitiesV2ConformanceFixtures[access])
  result.subject = { ...subjectBody }
  if (result.access === 'organisation_manager') result.financial_scope.organisation_id = subjectBody.organisation_id
  if (result.access === 'team_reader') {
    result.team_scope = { kind: 'team', product: 'nessie',
      organisation_id: subjectBody.organisation_id, team_id: subjectBody.team_id }
    result.overview_request.body = { ...subjectBody }
  }
  return result
}

export const teamOverview = () => {
  const result = structuredClone(billingTeamOverviewV1ConformanceFixture)
  result.subject = { ...subjectBody }
  result.team_scope = { kind: 'team', product: 'nessie',
    organisation_id: subjectBody.organisation_id, team_id: subjectBody.team_id }
  result.team.id = subjectBody.team_id
  return result
}
