import Ajv2020 from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  BILLING_ORGANISATION_CAPABILITIES_PATH,
  BILLING_ORGANISATION_OVERVIEW_PATH,
  billingOrganisationCapabilitiesV1JsonSchema,
  billingOrganisationOverviewV1JsonSchema,
  type BillingOrganisationCapabilitiesV1,
  type BillingOrganisationOverviewV1,
} from '@unlikeotherai/billing-statement-protocol'
import {
  createUoaOrganisationBillingClient, createUoaBillingSubjectBody, invalidUoaBillingResponse, UoaBillingError,
  type UoaOrganisationBillingClient, type UoaBillingClientDeps, type UoaOrganisationBillingSubject,
} from './uoa-billing-client.js'

const ajv = new Ajv2020.default({ allErrors: true, strict: true })
addFormats.default(ajv)
const capabilityValidator = ajv.compile<BillingOrganisationCapabilitiesV1>(billingOrganisationCapabilitiesV1JsonSchema)
const overviewValidator = ajv.compile<BillingOrganisationOverviewV1>(billingOrganisationOverviewV1JsonSchema)
type BillingPrisma = Pick<PrismaClient, 'user' | 'team' | 'organization'>

const exactSubject = (body: { product: string; organisation_id: string; team_id: string | null; user_id: string },
  subject: UoaOrganisationBillingSubject) => body.product === 'nessie'
  && body.organisation_id === subject.organizationId && body.team_id === subject.teamId
  && body.user_id === subject.userId

export const loadUoaBillingOrganisationCapabilities = async (
  client: UoaOrganisationBillingClient,
): Promise<BillingOrganisationCapabilitiesV1> => {
  const result = await client.post(BILLING_ORGANISATION_CAPABILITIES_PATH, createUoaBillingSubjectBody(client.subject))
  if (!capabilityValidator(result) || !exactSubject(result.subject, client.subject)
    || (result.financial_scope && result.financial_scope.organisation_id !== client.subject.organizationId)) {
    return invalidUoaBillingResponse('an invalid organisation billing capability')
  }
  return result
}

export const getUoaBillingOrganisationCapabilities = async (
  prisma: BillingPrisma, actorContext: AuthorizedActionContext, deps?: UoaBillingClientDeps,
): Promise<BillingOrganisationCapabilitiesV1> => loadUoaBillingOrganisationCapabilities(
  await createUoaOrganisationBillingClient(prisma, actorContext, deps),
)

export const loadUoaBillingOrganisationOverview = async (
  client: UoaOrganisationBillingClient, billingMonth?: string,
): Promise<BillingOrganisationOverviewV1> => {
  const result = await client.post(BILLING_ORGANISATION_OVERVIEW_PATH, {
    ...createUoaBillingSubjectBody(client.subject), ...(billingMonth ? { billing_month: billingMonth } : {}),
  })
  if (!overviewValidator(result) || !exactSubject(result.subject, client.subject)
    || result.financial_scope.organisation_id !== client.subject.organizationId) {
    return invalidUoaBillingResponse('an invalid organisation billing overview')
  }
  const { accrued_bill: bill, history } = result.sections
  const expectedMode = result.financial_scope.mode === 'live' ? 'live' : 'test'
  for (const section of [result.sections.funding, result.sections.subscription]) {
    if (section.state === 'confirmed' && section.data.collection.stripe_collection_enabled
      && section.data.collection.stripe_mode !== expectedMode) {
      return invalidUoaBillingResponse('financial controls for another billing mode')
    }
  }
  if ((billingMonth && bill.state === 'confirmed' && bill.data.period.month !== billingMonth)
    || (history.state === 'confirmed' && (!exactSubject(history.data.cycles_request.body, client.subject)
      || !exactSubject(history.data.invoices_request.body, client.subject)))) {
    return invalidUoaBillingResponse('an organisation billing overview for another subject or month')
  }
  if (history.state === 'confirmed') {
    const sources = [{ mode: result.financial_scope.mode, ...history.data }, ...(history.data.captured_sources ?? [])]
    if (sources.some((source) => [source.cycles_request, source.invoices_request].some(({ body }) =>
      !exactSubject(body, client.subject) || body.financial_scope !== 'organisation'
      || (body.billing_mode !== undefined && body.billing_mode !== source.mode)))) {
      return invalidUoaBillingResponse('organisation history for another actor or billing mode')
    }
  }
  return result
}

export const getUoaBillingOrganisationOverview = async (
  prisma: BillingPrisma, actorContext: AuthorizedActionContext, billingMonth?: string, deps?: UoaBillingClientDeps,
): Promise<BillingOrganisationOverviewV1> =>
  loadUoaBillingOrganisationOverview(await createUoaOrganisationBillingClient(prisma, actorContext, deps), billingMonth)

export const confirmedOrganisationSection = <T>(
  section: { state: 'confirmed'; data: T } | { state: 'unavailable' | 'pending_reconciliation'; message: string },
): T => {
  if (section.state !== 'confirmed') {
    throw new UoaBillingError('UOA_BILLING_ACTION_UNAVAILABLE', section.message, 409)
  }
  return section.data
}
