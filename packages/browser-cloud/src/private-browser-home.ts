import type { Prisma, PrismaClient } from '@prisma/client'
import { hasLiveTeamEntitlement, prepareUoaEntitlementRead, type PreparedUoaEntitlementRead,
  type UoaLiveEntitlementsPrisma,
  type ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import { parseSystemHomeKey, privateAgentHomeKey, type UoaSessionIdentity } from '@nessie/schemas'

/**
 * The only home surfaces that can carry a person's temporary browser state.
 *
 * A non-null AgentBinding principal is a Personal Assistant presence, not a
 * private-home marker. Home bindings are deliberately principal-null and the
 * channel's canonical key, sole membership, and binding prove the audience.
 */
export type PrivateBrowserHomeDatabase = Pick<
  PrismaClient,
  'agent' | 'agentBinding' | 'channelMember' | 'organization' | 'organizationMember'
  | 'productAccountLink' | 'team' | 'teamMember' | 'thread'
>

export type PrivateBrowserHome = {
  agentId: string
  organizationId: string
  threadId: string
  userId: string
  /** When supplied, the caller's selected team must own this home. */
  teamId?: string | null
  uoaIdentity?: UoaSessionIdentity
  preparedUoaRead?: PreparedUoaEntitlementRead | null
  entitlementDeps?: ResolveLiveEntitlementsDeps
}

export type BrowserTeamAuthorityInput = {
  organizationId: string
  teamId: string
  userId: string
  uoaIdentity?: UoaSessionIdentity
  preparedUoaRead?: PreparedUoaEntitlementRead | null
  entitlementDeps?: ResolveLiveEntitlementsDeps
}

type BrowserTeamAuthorityDatabase = UoaLiveEntitlementsPrisma & Pick<PrismaClient, 'teamMember'>

/**
 * Current exact-team authority for browser state. A bound human request must
 * carry its admitted UOA identity; a prepared receipt is accepted only when a
 * caller has deliberately prepared it before entering a transaction/lock.
 */
export const hasBrowserCloudTeamAuthority = async (
  prisma: BrowserTeamAuthorityDatabase | Prisma.TransactionClient,
  input: BrowserTeamAuthorityInput,
): Promise<boolean> => {
  const team = await prisma.team.findFirst({
    where: { id: input.teamId, project: { organizationId: input.organizationId } },
    select: { externalOrgId: true, externalTeamId: true,
      project: { select: { organization: { select: { externalOrgId: true } } } } },
  })
  if (!team) return false
  const externalOrgId = team.project.organization.externalOrgId
  const hasTeamBinding = team.externalOrgId !== null || team.externalTeamId !== null
  if ((!externalOrgId && hasTeamBinding)
    || (externalOrgId && (team.externalOrgId !== externalOrgId || !team.externalTeamId))) return false
  if (input.uoaIdentity && (!externalOrgId || input.uoaIdentity.organizationId !== externalOrgId
    || input.uoaIdentity.teamId !== team.externalTeamId)) return false
  if (externalOrgId && !input.uoaIdentity) return false
  const isTransaction = !('$transaction' in prisma)
  let preparedUoaRead = input.preparedUoaRead
  if (externalOrgId && input.uoaIdentity && !preparedUoaRead && !isTransaction) {
    preparedUoaRead = await prepareUoaEntitlementRead(prisma, {
      organizationId: input.organizationId, userId: input.userId, uoaIdentity: input.uoaIdentity,
    }, input.entitlementDeps)
  }
  if (externalOrgId && !preparedUoaRead && isTransaction) return false
  return hasLiveTeamEntitlement(prisma, {
    organizationId: input.organizationId, teamId: input.teamId, userId: input.userId,
    ...(input.uoaIdentity ? { uoaIdentity: input.uoaIdentity } : {}),
  }, {
    ...input.entitlementDeps,
    ...(preparedUoaRead ? { preparedUoaRead } : {}),
  })
}


/**
 * Rechecks live membership and the canonical one-person home at each personal
 * browser boundary. Shared DMs, PA presences, and team channels fail closed.
 */
export const isPrivateBrowserHome = async (
  prisma: PrivateBrowserHomeDatabase | Prisma.TransactionClient,
  input: PrivateBrowserHome,
): Promise<boolean> => {
  const [thread, identity] = await Promise.all([
    prisma.thread.findFirst({
      where: { id: input.threadId, channel: { organizationId: input.organizationId } },
      select: {
        channel: {
          select: {
            dmKey: true,
            id: true,
            project: { select: { teamId: true } },
            systemChannelType: true,
            type: true,
            visibility: true,
            _count: { select: { members: true } },
          },
        },
      },
    }),
    prisma.agent.findFirst({
      where: { id: input.agentId, organizationId: input.organizationId },
      select: { agentKind: true, ownerUserId: true, systemManaged: true, systemSlug: true, visibility: true },
    }),
  ])
  if (!thread || thread.channel.type !== 'dm'
    || thread.channel.visibility !== 'private' || thread.channel._count.members !== 1) return false

  const teamId = thread.channel.project?.teamId
  if (!teamId || (input.teamId !== undefined && input.teamId !== teamId)) return false
  if (!await hasBrowserCloudTeamAuthority(prisma, {
    organizationId: input.organizationId, teamId, userId: input.userId,
    ...(input.uoaIdentity ? { uoaIdentity: input.uoaIdentity } : {}),
    ...(input.preparedUoaRead ? { preparedUoaRead: input.preparedUoaRead } : {}),
    ...(input.entitlementDeps ? { entitlementDeps: input.entitlementDeps } : {}),
  })) return false

  const [member, binding] = await Promise.all([
    prisma.channelMember.count({ where: { channelId: thread.channel.id, userId: input.userId } }),
    prisma.agentBinding.count({
      where: { agentId: input.agentId, channelId: thread.channel.id, principalUserId: null },
    }),
  ])
  if (member !== 1 || binding !== 1) return false


  if (!identity) return false
  const channel = thread.channel
  if (identity.visibility === 'private' && identity.ownerUserId === input.userId) {
    return channel.systemChannelType === null && channel.dmKey === privateAgentHomeKey({
      agentId: input.agentId, organizationId: input.organizationId, ownerUserId: input.userId,
    })
  }
  // A system home is this person's in the team its channel root is in.
  const home = parseSystemHomeKey(channel.dmKey)
  if (!home || home.organizationId !== input.organizationId || home.userId !== input.userId
    || home.teamId !== channel.project?.teamId) return false
  if (identity.agentKind === 'personal_assistant') {
    return channel.systemChannelType === 'personal_assistant' && home.kind === 'personal_assistant'
  }
  return identity.systemManaged && identity.systemSlug !== null
    && channel.systemChannelType === 'system_agent'
    && home.kind === 'global_agent' && home.slug === identity.systemSlug
}
