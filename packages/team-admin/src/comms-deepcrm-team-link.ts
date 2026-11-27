import type { Prisma, PrismaClient } from '@prisma/client'
import { DEEPCRM_CATALOG_ID, type AuthorizedActionContext } from '@nessie/schemas'
import { withCustomerAuthorityLock } from './comms-customer-authority-lock.js'

/** Optional caller admission, consumed after the canonical lock and before auto-link mutation. */
export type CustomerAuthorityTransactionGuard = (tx: Prisma.TransactionClient) => Promise<void>

/** Product-owned CRM references only; UOA remains the organisation/team authority. */
export const DEEPCRM_CUSTOMER_MAPPING = {
  objectType: 'person', displayNameAttribute: 'name', emailAttribute: 'emails', phoneAttribute: 'phones',
} as const

/**
 * Link an entitled team to its existing DeepCRM tenant without a provider choice.
 * The caller has already established that the actor is a live member of the
 * team (the API's `visibleCommsTeamIds`, a run's `resolveNewsletterPerson`).
 * Never reinterpret historical HubSpot record IDs as DeepCRM IDs. Those scopes
 * need a reviewed record/link migration; their stored references stay intact.
 */
export const ensureDeepCrmTeamLink = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  teamId: string,
  guard?: CustomerAuthorityTransactionGuard,
) => {
  const scope = { organizationId: actor.tenant.organizationId, teamId }
  const current = await prisma.commsCrmAuthority.findUnique({ where: { organizationId_teamId: scope } })
  if (current) return current
  const identity = actor.actionContext.uoaIdentity
  if (!identity || identity.tokenVersion === null) return null
  const team = await prisma.team.findFirst({
    where: { id: teamId, project: { organizationId: scope.organizationId } },
    select: { externalOrgId: true, externalTeamId: true },
  })
  if (!team?.externalOrgId || !team.externalTeamId || identity.organizationId !== team.externalOrgId
    || identity.teamId !== team.externalTeamId) return null
  return withCustomerAuthorityLock(prisma, scope, async (tx) => {
    const prior = await tx.commsCrmAuthority.findUnique({ where: { organizationId_teamId: scope } })
    await guard?.(tx)
    if (prior) return prior
    const created = await tx.commsCrmAuthority.create({ data: {
      ...scope, ...team, provider: 'deepcrm', connectionRef: DEEPCRM_CATALOG_ID,
      ...DEEPCRM_CUSTOMER_MAPPING,
    } })
    await guard?.(tx)
    return created
  })
}
