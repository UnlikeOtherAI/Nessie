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

type BillingPurchaseStatusPrisma = Pick<PrismaClient, 'productAccountLink' | 'team'>

export const getUoaBillingCreditPurchaseStatus = async (
  prisma: BillingPurchaseStatusPrisma,
  actorContext: AuthorizedActionContext,
  purchaseId: string,
  deps?: UoaBillingClientDeps,
): Promise<BillingCreditPurchaseStatusV1> => {
  const client = await createUoaBillingClient(prisma, actorContext, deps)
  const result = parseBillingCreditPurchaseStatusV1(await client.post(
    BILLING_CREDIT_PURCHASE_STATUS_PATH,
    { ...createUoaBillingSubjectBody(client.subject), purchase_id: purchaseId },
  ))
  if (!result || result.purchase_id !== purchaseId) {
    return invalidUoaBillingResponse('an invalid credit purchase status')
  }
  return result
}
