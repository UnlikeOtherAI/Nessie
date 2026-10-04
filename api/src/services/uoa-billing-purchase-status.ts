import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  BILLING_CREDIT_PURCHASE_STATUS_PATH,
  type BillingCreditPurchaseStatusV1,
} from '@unlikeotherai/billing-statement-protocol'
import {
  createUoaBillingClient,
  createUoaBillingSubjectBody,
  invalidUoaBillingResponse,
  type UoaBillingClientDeps,
} from './uoa-billing-client.js'
import { parseBillingCreditPurchaseStatusV1 } from './uoa-billing-protocol.js'
import { parseUoaBillingHostedRedirect } from './uoa-billing-redirect.js'

type BillingPurchaseStatusPrisma = Pick<PrismaClient, 'productAccountLink' | 'team'>

export const getUoaBillingCreditPurchaseStatus = async (
  prisma: BillingPurchaseStatusPrisma,
  actorContext: AuthorizedActionContext,
  purchaseId: string,
  deps?: UoaBillingClientDeps,
): Promise<BillingCreditPurchaseStatusV1> => {
  const client = await createUoaBillingClient(prisma, actorContext, deps)
  const sourceValue = await client.post(
    BILLING_CREDIT_PURCHASE_STATUS_PATH,
    { ...createUoaBillingSubjectBody(client.subject), purchase_id: purchaseId },
  )
  const result = parseBillingCreditPurchaseStatusV1(sourceValue)
  if (!result || result.purchase_id !== purchaseId) {
    return invalidUoaBillingResponse('an invalid credit purchase status')
  }
  const continuationValue = sourceValue && typeof sourceValue === 'object' && !Array.isArray(sourceValue)
    ? (sourceValue as { continuation?: unknown }).continuation
    : undefined
  if (continuationValue === undefined) return result
  const continuation = parseUoaBillingHostedRedirect(continuationValue)
  if (continuation.purchase_id !== purchaseId
    || !['open', 'requires_action', 'failed'].includes(result.state)) {
    return invalidUoaBillingResponse('a continuation for another credit purchase')
  }
  return { ...result, continuation }
}
