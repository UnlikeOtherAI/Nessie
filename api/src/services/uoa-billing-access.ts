import type { PrismaClient } from '@prisma/client'
import { BillingAccessSchema, type AuthorizedActionContext, type BillingAccess } from '@nessie/schemas'
import { createUoaOrganisationBillingClient, createUoaBillingSubjectBody, invalidUoaBillingResponse,
  type UoaBillingClientDeps } from './uoa-billing-client.js'

export const getUoaBillingAccess = async (
  prisma: Pick<PrismaClient, 'user' | 'team' | 'organization'>,
  actor: AuthorizedActionContext, deps: UoaBillingClientDeps = {},
): Promise<BillingAccess> => {
  const client = await createUoaOrganisationBillingClient(prisma, actor, deps)
  const subject = createUoaBillingSubjectBody(client.subject)
  const result = BillingAccessSchema.safeParse(await client.post('/billing/v1/organisation/access', subject))
  if (!result.success) return invalidUoaBillingResponse('an invalid access projection')
  const value = result.data
  const age = (deps.now?.() ?? Math.floor(Date.now() / 1000)) * 1000 - Date.parse(value.generated_at)
  if (value.subject.organisation_id !== subject.organisation_id || value.subject.team_id !== subject.team_id
    || value.subject.user_id !== subject.user_id || age < -5_000 || age > 30_000) {
    return invalidUoaBillingResponse('an access projection for another subject or time')
  }
  return value
}
