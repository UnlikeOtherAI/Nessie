import { Prisma, type PrismaClient } from '@prisma/client'
import { privateAgentHomeKey, type UoaSessionIdentity } from '@nessie/schemas'
import { buildOwnedAgentWhere } from '@nessie/db'
import {
  hasLiveTeamEntitlement,
  resolveLiveEntitlementDecision,
  UoaEntitlementAuthorizationError,
  type ResolveLiveEntitlementsDeps,
} from '@nessie/runtime'
import {
  channelTeamInclude,
  ensurePrivateAgentHome,
  mapChannelRecord,
} from '@nessie/team-admin'

import {
  resolveSystemAgentConversation,
  type SystemAgentConversationOutcome,
} from './system-agent-conversations.js'

/**
 * Creation provisions a private agent's home atomically, but nothing backfilled
 * one for a private agent older than homes. This re-provisions it through the
 * one provisioner — in a transaction, because the home's owner-only member
 * check is deferred to commit — rather than refuse an agent its owner can see.
 *
 * Two first addresses at once (a double tap on a mention, a delegation waking
 * the agent) both miss the caller's read, and the provisioner's upsert is a
 * read-then-insert, so the loser meets the winner's key. The winner's home is
 * the home.
 */
const provisionHome = async (
  prisma: PrismaClient,
  dmKey: string,
  home: Parameters<typeof ensurePrivateAgentHome>[1],
): Promise<string> => {
  try {
    return await prisma.$transaction((tx) => ensurePrivateAgentHome(tx, home))
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) {
      throw error
    }
    return (await prisma.channel.findUniqueOrThrow({ where: { dmKey }, select: { id: true } })).id
  }
}

/**
 * Addressing your own private agent from "New message".
 *
 * A private agent already has the one conversation it may ever have: its
 * owner-only home DM (`agent:{org}:{owner}:{agent}`), created with it. The
 * database refuses to bind it anywhere else (`reject_private_agent_binding`),
 * so the ordinary path — a new per-person DM with the agent bound in — could
 * only ever fail, and it failed after committing the empty channel, which is
 * how a first message to a private agent turned into "Could not start chat."
 * and a stray room nobody could post in. Addressing it resolves to the home
 * instead, exactly as addressing a DM-homed system agent does, and for the same
 * reason it is member-level: opening your own agent's home is not placement.
 *
 * Only the agent's live owner resolves it — the same stewardship arm every
 * agent list reads (`buildOwnedAgentWhere`) — so anyone else, an organisation
 * owner included, gets `none` and the ordinary path's refusal, which is what an
 * agent they cannot see has always answered.
 */
export const resolvePrivateAgentConversation = async (
  prisma: PrismaClient,
  input: {
    agentIds: string[]
    organizationId: string
    /** The caller's session team: where a home missing its channel is re-provisioned. */
    teamId: string
    /** Current admitted identity; required to prove bound owner membership live. */
    uoaIdentity?: UoaSessionIdentity
    userId: string
    userIds: string[]
  },
  entitlementDeps: ResolveLiveEntitlementsDeps = {},
): Promise<SystemAgentConversationOutcome> => {
  const agentIds = Array.from(new Set(input.agentIds))
  if (agentIds.length === 0) {
    return { kind: 'none' }
  }
  const entitlement = await resolveLiveEntitlementDecision(prisma, {
    organizationId: input.organizationId,
    userId: input.userId,
    ...(input.uoaIdentity ? { uoaIdentity: input.uoaIdentity } : {}),
  }, entitlementDeps)
  if (entitlement.status === 'unavailable') {
    throw new UoaEntitlementAuthorizationError('unavailable')
  }
  if (entitlement.status !== 'allowed') return { kind: 'none' }
  const uoaMembershipVerified = entitlement.entitlements.kind === 'uoa'
  const ownerIsCurrentTeamMember = entitlement.entitlements.kind === 'uoa'
    ? entitlement.entitlements.teamIds.includes(input.teamId)
    : await hasLiveTeamEntitlement(prisma, {
      organizationId: input.organizationId,
      teamId: input.teamId,
      userId: input.userId,
      ...(input.uoaIdentity ? { uoaIdentity: input.uoaIdentity } : {}),
    }, entitlementDeps)
  if (!ownerIsCurrentTeamMember) return { kind: 'none' }

  const agent = await prisma.agent.findFirst({
    where: {
      ...buildOwnedAgentWhere({
        organizationId: input.organizationId,
        userId: input.userId,
        // Only a resolved provider-bound entitlement may skip the local membership predicate.
        uoaMembershipVerified,
      }),
      deletedAt: null,
      id: { in: agentIds },
      organizationId: input.organizationId,
      teamId: input.teamId,
      systemManaged: false,
      visibility: 'private',
    },
    // Oldest first, so naming two of them always refuses in the same name.
    orderBy: { createdAt: 'asc' },
    select: { id: true, name: true, teamId: true },
  })
  if (!agent) {
    return { kind: 'none' }
  }

  // Its home holds exactly its owner and no other agent may join the owner's
  // private agent there, so it cannot share a conversation with anyone.
  const otherUserIds = input.userIds.filter((userId) => userId !== input.userId)
  if (agentIds.length > 1 || otherUserIds.length > 0) {
    return { agentName: agent.name, kind: 'exclusive' }
  }

  const dmKey = privateAgentHomeKey({
    agentId: agent.id,
    organizationId: input.organizationId,
    ownerUserId: input.userId,
  })
  const existing = await prisma.channel.findUnique({ where: { dmKey }, include: channelTeamInclude })
  // A deleted home is not a conversation: deleting its project soft-deletes it
  // with every other room there, a send into it cannot find its thread, and
  // nothing here may revive what a deletion took away. `none` hands the caller
  // to the ordinary path's refusal instead of a room that cannot be written in.
  if (existing?.deletedAt) {
    return { kind: 'none' }
  }
  const channel = existing ?? await prisma.channel.findUniqueOrThrow({
    where: {
      id: await provisionHome(prisma, dmKey, {
        agentId: agent.id,
        label: agent.name,
        organizationId: input.organizationId,
        ownerUserId: input.userId,
        teamId: agent.teamId ?? input.teamId,
      }),
    },
    include: channelTeamInclude,
  })
  return { channel: await mapChannelRecord(prisma, channel, input.userId), kind: 'channel' }
}

/**
 * Addressing an agent that already has a home DM with this person: a DM-homed
 * system agent (`resolveSystemAgentConversation`) or their own private agent.
 * `none` means neither was named, and the caller takes the ordinary path.
 */
export const resolveHomeAgentConversation = async (
  prisma: PrismaClient,
  input: Parameters<typeof resolvePrivateAgentConversation>[1],
  entitlementDeps: ResolveLiveEntitlementsDeps = {},
): Promise<SystemAgentConversationOutcome> => {
  const system = await resolveSystemAgentConversation(prisma, input)
  return system.kind === 'none' ? resolvePrivateAgentConversation(prisma, input, entitlementDeps) : system
}
