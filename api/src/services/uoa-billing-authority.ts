import Ajv2020 from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  BILLING_ORGANISATION_CAPABILITIES_PATH,
  billingCapabilitiesV2JsonSchema, billingTeamOverviewV1JsonSchema,
  type BillingCapabilitiesV2, type BillingTeamOverviewV1,
} from '@unlikeotherai/billing-statement-protocol'
import {
  createUoaOrganisationBillingClient, createUoaBillingSubjectBody, requestUoaBillingTeamOverview,
  invalidUoaBillingResponse, UoaBillingError, type UoaBillingClientDeps,
} from './uoa-billing-client.js'

type BillingPrisma = Pick<PrismaClient, 'user' | 'team' | 'organization'>
const ajv = new Ajv2020.default({ allErrors: true, strict: true })
addFormats.default(ajv)
const authorityValidator = ajv.compile<BillingCapabilitiesV2>(billingCapabilitiesV2JsonSchema)
const overviewValidator = ajv.compile<BillingTeamOverviewV1>(billingTeamOverviewV1JsonSchema)
type Subject = BillingCapabilitiesV2['subject']
const sameSubject = (left: Subject, right: Subject) => left.product === right.product
  && left.organisation_id === right.organisation_id && left.team_id === right.team_id && left.user_id === right.user_id
const sameTeam = (scope: { product: string; organisation_id: string; team_id: string }, subject: Subject) =>
  scope.product === subject.product && scope.organisation_id === subject.organisation_id
  && scope.team_id === subject.team_id

export const getUoaBillingAuthority = async (
  prisma: BillingPrisma, actor: AuthorizedActionContext, deps: UoaBillingClientDeps = {},
): Promise<BillingCapabilitiesV2> => {
  const client = await createUoaOrganisationBillingClient(prisma, actor, { ...deps, authorityProtocol: true })
  const subject = createUoaBillingSubjectBody(client.subject)
  const result = await client.post(BILLING_ORGANISATION_CAPABILITIES_PATH, subject)
  if (!authorityValidator(result) || !sameSubject(result.subject, subject)) {
    return invalidUoaBillingResponse('an invalid billing authority')
  }
  if (result.access === 'organisation_manager' && result.financial_scope.organisation_id !== subject.organisation_id) {
    return invalidUoaBillingResponse('billing authority for another organisation')
  }
  if (result.access === 'team_reader' && (!sameTeam(result.team_scope, subject)
    || !sameSubject(result.overview_request.body, subject)
    || result.overview_request.body.billing_month !== undefined)) {
    return invalidUoaBillingResponse('billing authority for another team or period')
  }
  return result
}

export const getUoaBillingTeamOverview = async (
  prisma: BillingPrisma, actor: AuthorizedActionContext, billingMonth?: string, deps: UoaBillingClientDeps = {},
): Promise<BillingTeamOverviewV1> => {
  const admission = await getUoaBillingAuthority(prisma, actor, deps)
  if (admission.access !== 'team_reader') {
    throw new UoaBillingError('BILLING_TEAM_ACCESS_REQUIRED', 'Team usage access is required.', 403)
  }
  const result = await requestUoaBillingTeamOverview(prisma, actor, billingMonth, deps)
  if (!overviewValidator(result) || !sameSubject(result.subject, admission.subject)
    || !sameTeam(result.team_scope, admission.subject) || result.team.id !== admission.subject.team_id
    || result.product.identifier !== admission.subject.product
    || (billingMonth && result.period.month !== billingMonth)) {
    return invalidUoaBillingResponse('team usage for another subject or period')
  }
  const current = await getUoaBillingAuthority(prisma, actor, deps)
  if (current.access !== 'team_reader' || !sameSubject(current.subject, admission.subject)) {
    throw new UoaBillingError('BILLING_TEAM_ACCESS_REQUIRED', 'Team usage access is required.', 403)
  }
  return result
}
