import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  BILLING_CYCLES_DETAIL_PATH,
  BILLING_CYCLES_DOWNLOAD_PATH,
  BILLING_CYCLES_LIST_PATH,
  type BillingCycleDetailV2,
  type BillingCyclesListV2,
} from '@unlikeotherai/billing-statement-protocol'

import {
  createUoaBillingClient,
  createUoaBillingSubjectBody,
  invalidUoaBillingResponse,
  UoaBillingError,
  type UoaBillingClientDeps,
} from './uoa-billing-client.js'
import {
  parseBillingCycleDetailV2,
  parseBillingCyclesListV2,
} from './uoa-billing-protocol.js'

type BillingPrisma = Pick<PrismaClient, 'productAccountLink' | 'team'>

const matchesScope = (
  cycle: BillingCycleDetailV2 | BillingCyclesListV2['cycles'][number],
  subject: Record<string, string>,
): boolean => cycle.product.identifier === subject.product
  && cycle.scope.organisation_id === subject.organisation_id
  && (cycle.scope.cycle_scope === 'organisation'
    ? cycle.scope.team_id === null
    : cycle.scope.team_id === subject.team_id)

export const listUoaBillingCycles = async (
  prisma: BillingPrisma,
  actor: AuthorizedActionContext,
  cursor?: string,
  deps?: UoaBillingClientDeps,
): Promise<BillingCyclesListV2> => {
  const client = await createUoaBillingClient(prisma, actor, deps)
  const subject = createUoaBillingSubjectBody(client.subject)
  const value = parseBillingCyclesListV2(await client.post(BILLING_CYCLES_LIST_PATH, {
    ...subject, limit: 24, ...(cursor ? { cursor } : {}),
  }))
  if (!value) return invalidUoaBillingResponse('an invalid billing cycle list')
  if (Object.entries(subject).some(([key, expected]) =>
    value.subject[key as keyof typeof value.subject] !== expected)
    || !value.cycles.every((cycle) => matchesScope(cycle, subject))) {
    return invalidUoaBillingResponse('a billing cycle outside the selected team')
  }
  return value
}

export const getUoaBillingCycle = async (
  prisma: BillingPrisma,
  actor: AuthorizedActionContext,
  cycleId: string,
  deps?: UoaBillingClientDeps,
): Promise<BillingCycleDetailV2> => {
  const client = await createUoaBillingClient(prisma, actor, deps)
  const subject = createUoaBillingSubjectBody(client.subject)
  const value = parseBillingCycleDetailV2(await client.post(BILLING_CYCLES_DETAIL_PATH, {
    ...subject, cycle_id: cycleId,
  }))
  if (!value) return invalidUoaBillingResponse('an invalid billing cycle detail')
  if (value.cycle_id !== cycleId || !matchesScope(value, subject)
    || value.documents.some((document) => document.download_action !== null
      && (document.download_action.path !== BILLING_CYCLES_DOWNLOAD_PATH
        || Object.entries({ ...subject, cycle_id: cycleId, document_id: document.document_id })
          .some(([key, expected]) => document.download_action?.body[
            key as keyof typeof document.download_action.body] !== expected)))) {
    return invalidUoaBillingResponse('a billing cycle outside the selected team')
  }
  return value
}

export const downloadUoaBillingCycleDocument = async (
  prisma: BillingPrisma,
  actor: AuthorizedActionContext,
  cycleId: string,
  documentId: string,
  deps?: UoaBillingClientDeps,
): Promise<{ bytes: Buffer; contentType: 'application/pdf' | 'text/csv'; filename: string }> => {
  const detail = await getUoaBillingCycle(prisma, actor, cycleId, deps)
  const document = detail.documents.find((item) => item.document_id === documentId)
  if (!document || document.state !== 'available' || !document.download_action) {
    throw new UoaBillingError('UOA_BILLING_ACTION_UNAVAILABLE',
      'This billing document is not available yet.', 409)
  }
  const client = await createUoaBillingClient(prisma, actor, deps)
  const result = await client.postDocument(BILLING_CYCLES_DOWNLOAD_PATH,
    document.download_action.body)
  if (result.contentType !== (document.format === 'pdf' ? 'application/pdf' : 'text/csv')) {
    return invalidUoaBillingResponse('an incorrect billing document format')
  }
  return { ...result, filename: `billing-${detail.period.month}-${document.kind}.${document.format}` }
}
