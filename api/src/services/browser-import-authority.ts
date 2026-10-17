import type { PrismaClient } from '@prisma/client'
import { prepareUoaEntitlementRead, UoaEntitlementAuthorizationError,
  type PreparedUoaEntitlementRead, type ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import type { UoaSessionIdentity } from '@nessie/schemas'

export type BrowserImportAuthority = {
  uoaIdentity?: UoaSessionIdentity
  preparedUoaRead: PreparedUoaEntitlementRead | null
}

/**
 * A signed daemon consumes a short-lived, human-authored import offer. Its
 * recorded actor and team are the delegation; ambient active-team metadata is
 * not. Prepare current authority outside the executor lock, then consume it
 * against that same offer and private home inside the transaction.
 */
export const prepareBrowserImportAuthority = async (
  prisma: Pick<PrismaClient, 'organization' | 'organizationPrincipal' | 'organizationMember'
    | 'productAccountLink' | 'team'>,
  input: { organizationId: string; actorId: string; teamId: string | null },
  entitlementDeps?: ResolveLiveEntitlementsDeps,
): Promise<BrowserImportAuthority | null> => {
  if (!input.teamId) return null
  const team = await prisma.team.findFirst({
    where: { id: input.teamId, project: { organizationId: input.organizationId } },
    select: { externalOrgId: true, externalTeamId: true,
      project: { select: { organization: { select: { externalOrgId: true } } } } },
  })
  if (!team) return null
  const externalOrgId = team.project.organization.externalOrgId
  if (externalOrgId === null) {
    return team.externalOrgId === null && team.externalTeamId === null
      ? { preparedUoaRead: null } : null
  }
  if (team.externalOrgId !== externalOrgId || !team.externalTeamId) return null
  const [principal, link] = await Promise.all([
    prisma.organizationPrincipal.findUnique({
      where: { organizationId_userId: { organizationId: input.organizationId, userId: input.actorId } },
      select: { uoaSub: true },
    }),
    prisma.productAccountLink.findUnique({
      where: { organizationId_userId_productSlug: {
        organizationId: input.organizationId, userId: input.actorId, productSlug: 'nessie',
      } },
      select: { uoaSub: true, uoaTokenVersion: true, status: true },
    }),
  ])
  if (!principal?.uoaSub || link?.status !== 'linked' || link.uoaSub !== principal.uoaSub
    || link.uoaTokenVersion === null) return null
  const uoaIdentity: UoaSessionIdentity = {
    organizationId: externalOrgId, teamId: team.externalTeamId,
    subject: principal.uoaSub, tokenVersion: link.uoaTokenVersion,
  }
  try {
    const preparedUoaRead = await prepareUoaEntitlementRead(prisma, {
      organizationId: input.organizationId, userId: input.actorId, uoaIdentity,
    }, entitlementDeps)
    return { uoaIdentity, preparedUoaRead }
  } catch (error) {
    if (error instanceof UoaEntitlementAuthorizationError && error.kind === 'denied') return null
    throw error
  }
}
