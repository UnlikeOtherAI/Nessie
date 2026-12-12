import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  BILLING_CYCLES_DETAIL_PATH,
  BILLING_CYCLES_DOWNLOAD_PATH,
  BILLING_CYCLES_LIST_PATH,
  type BillingOrganisationFinancialTypes,
} from '@unlikeotherai/billing-statement-protocol'

import {
  createUoaOrganisationBillingClient,
  invalidUoaBillingResponse,
  UoaBillingError,
  type UoaBillingClientDeps,
} from './uoa-billing-client.js'
import { parseOrganisationFinancial } from './uoa-billing-organisation-protocol.js'
import { organisationHistorySubject, matchesHistorySubject, type BillingHistoryMode } from './uoa-billing-history.js'

type BillingPrisma = Pick<PrismaClient, 'user' | 'team' | 'organization'>
type BillingCycleDetail = BillingOrganisationFinancialTypes['cycle_detail_response']
type BillingCyclesList = BillingOrganisationFinancialTypes['cycles_list_response']

const matchesScope = (cycle: BillingCycleDetail | BillingCyclesList['cycles'][number], organisationId: string): boolean =>
  cycle.scope.organisation_id === organisationId
  && (cycle.scope.cycle_scope === 'organisation' ? cycle.scope.team_id === null : cycle.scope.team_id !== null)

export const listUoaBillingCycles = async (
  prisma: BillingPrisma,
  actor: AuthorizedActionContext,
  cursor?: string,
  deps?: UoaBillingClientDeps,
  mode?: BillingHistoryMode,
): Promise<BillingCyclesList> => {
  const client = await createUoaOrganisationBillingClient(prisma, actor, deps)
  const subject = organisationHistorySubject(client, mode)
  const value = parseOrganisationFinancial('cycles_list_response', await client.post(BILLING_CYCLES_LIST_PATH, {
    ...subject, limit: 24, ...(cursor ? { cursor } : {}),
  }))
  if (!matchesHistorySubject(value.subject, subject)
    || !value.cycles.every((cycle) => matchesScope(cycle, subject.organisation_id))) {
    return invalidUoaBillingResponse('a billing cycle outside the organisation billing scope')
  }
  return value
}

export const getUoaBillingCycle = async (
  prisma: BillingPrisma,
  actor: AuthorizedActionContext,
  cycleId: string,
  deps?: UoaBillingClientDeps,
  mode?: BillingHistoryMode,
): Promise<BillingCycleDetail> => {
  const client = await createUoaOrganisationBillingClient(prisma, actor, deps)
  const subject = organisationHistorySubject(client, mode)
  const value = parseOrganisationFinancial('cycle_detail_response', await client.post(BILLING_CYCLES_DETAIL_PATH, {
    ...subject, cycle_id: cycleId,
  }))
  if (value.cycle_id !== cycleId || !matchesScope(value, subject.organisation_id)
    || value.documents.some((document) => document.download_action !== null
      && (document.download_action.path !== BILLING_CYCLES_DOWNLOAD_PATH
        || !matchesHistorySubject(document.download_action.body, subject, true)
        || document.download_action.body.cycle_id !== cycleId
        || document.download_action.body.document_id !== document.document_id))) {
    return invalidUoaBillingResponse('a billing cycle outside the organisation billing scope')
  }
  return value
}

export const downloadUoaBillingCycleDocument = async (
  prisma: BillingPrisma,
  actor: AuthorizedActionContext,
  cycleId: string,
  documentId: string,
  deps?: UoaBillingClientDeps,
  mode?: BillingHistoryMode,
): Promise<{ bytes: Buffer; contentType: 'application/pdf' | 'text/csv'; filename: string }> => {
  const detail = await getUoaBillingCycle(prisma, actor, cycleId, deps, mode)
  const document = detail.documents.find((item) => item.document_id === documentId)
  if (!document || document.state !== 'available' || !document.download_action) {
    throw new UoaBillingError('UOA_BILLING_ACTION_UNAVAILABLE',
      'This billing document is not available yet.', 409)
  }
  const client = await createUoaOrganisationBillingClient(prisma, actor, deps)
  const result = await client.postDocument(BILLING_CYCLES_DOWNLOAD_PATH,
    document.download_action.body)
  if (result.contentType !== (document.format === 'pdf' ? 'application/pdf' : 'text/csv')) {
    return invalidUoaBillingResponse('an incorrect billing document format')
  }
  return { ...result, filename: `billing-${detail.period.month}-${document.kind}.${document.format}` }
}
