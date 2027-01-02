import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { resolveChannelOwningTeamId } from '@nessie/db'
import type { HumanAuthorityAdmission } from './uoa-human-admission.js'
import { prepareSavedActorAuthority } from './saved-actor-authority.js'
import type { BasisScopeRow, DisclosureViewer } from './disclosure-predicate.js'
import { resolveDisclosureViewer, type DisclosureAccessPrisma } from './disclosure-viewer.js'

export type DisclosureGranterSource = { id?: string; grantedByUserId: string; grantActorContext?: unknown }
export type DisclosureOriginalAuthority = { sourceActor?: AuthorizedActionContext;
  humanAuthorityAdmission?: HumanAuthorityAdmission
  /** A required source may defer instead of treating a missing decision as a refusal. */
  onGranterProofUnavailable?: () => never }
const sourceKey = (grant: DisclosureGranterSource): string => grant.id
  ?? JSON.stringify([grant.grantedByUserId, grant.grantActorContext ?? null])
export const disclosureGranterSourceKey = sourceKey

/** Each grant retains its own original, even when several grants name the same person. */
export const resolveGranterViewers = async (
  prisma: DisclosureAccessPrisma, organizationId: string, channelId: string,
  grants: readonly DisclosureGranterSource[], requiredScopes: readonly BasisScopeRow[],
  authority: DisclosureOriginalAuthority = {},
): Promise<Map<string, DisclosureViewer>> => {
  const distinct = new Map(grants.map(grant => [sourceKey(grant), grant]))
  if (!distinct.size) return new Map()
  const teamId = await resolveChannelOwningTeamId(prisma, { channelId, organizationId })
  const organization = await prisma.organization.findUnique({ where: { id: organizationId },
    select: { externalOrgId: true } })
  const resolved = await Promise.all([...distinct].map(async ([key, grant]): Promise<[string, DisclosureViewer]> => {
    if (!organization?.externalOrgId) return [key, await resolveDisclosureViewer(prisma,
      organizationId, grant.grantedByUserId, { requiredScopes, teamId })]
    // A transaction cannot start remote admission. Callers prepare grant reads
    // before taking product locks; missing originals remain held.
    if (!teamId || !grant.grantActorContext || !('$transaction' in prisma)) return [key, { kind: 'denied' }]
    const prepared = await prepareSavedActorAuthority(prisma as PrismaClient,
      { organizationId, teamId, userId: grant.grantedByUserId, origin: grant.grantActorContext },
      authority.humanAuthorityAdmission, authority.sourceActor)
    const current = await prepared.consume(prisma as PrismaClient, grant.grantActorContext)
    if (current.status === 'unavailable' || current.status === 'expired') authority.onGranterProofUnavailable?.()
    return [key, current.status === 'allowed' ? await resolveDisclosureViewer(prisma,
      organizationId, grant.grantedByUserId, { requiredScopes, teamId, liveEntitlements: current.entitlements })
      : { kind: 'denied' }]
  }))
  return new Map(resolved)
}
