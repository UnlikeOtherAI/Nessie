import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  BILLING_CREDIT_PURCHASE_STATUS_PATH,
  type BillingOrganisationFinancialTypes,
} from '@unlikeotherai/billing-statement-protocol'
import {
  createUoaOrganisationBillingClient,
  createUoaBillingSubjectBody,
  invalidUoaBillingResponse,
  type UoaBillingClientDeps,
} from './uoa-billing-client.js'
import { parseOrganisationFinancial } from './uoa-billing-organisation-protocol.js'
import { parseUoaBillingHostedRedirect } from './uoa-billing-redirect.js'

type BillingPurchaseStatusPrisma = Pick<PrismaClient, 'user' | 'team' | 'organization'>

export const getUoaBillingCreditPurchaseStatus = async (
  prisma: BillingPurchaseStatusPrisma,
  actorContext: AuthorizedActionContext,
  purchaseId: string,
  deps?: UoaBillingClientDeps,
): Promise<BillingOrganisationFinancialTypes['purchase_status_response']> => {
  const client = await createUoaOrganisationBillingClient(prisma, actorContext, deps)
  const sourceValue = await client.post(
    BILLING_CREDIT_PURCHASE_STATUS_PATH,
    { ...createUoaBillingSubjectBody(client.subject), purchase_id: purchaseId },
  )
  const result = parseOrganisationFinancial('purchase_status_response', sourceValue)
  if (!result || result.purchase_id !== purchaseId) {
    return invalidUoaBillingResponse('an invalid credit purchase status')
  }
  if (!result.continuation) return result
  const continuation = parseUoaBillingHostedRedirect(result.continuation)
  if (continuation.purchase_id !== purchaseId
    || !['open', 'requires_action', 'failed'].includes(result.state)) {
    return invalidUoaBillingResponse('a continuation for another credit purchase')
  }
  return { ...result, continuation }
}
