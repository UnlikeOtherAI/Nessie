import type { Prisma, PrismaClient } from '@prisma/client'
import { META_COMMENT_SCOPES, type MetaProvider } from '@nessie/comms-meta'
import { isAdminRole } from '@nessie/schemas'

/*
 * Who reaches a channel's public comments, and whether its connection allows
 * them (docs/plans/2026-09-28-comms/event-triggers.md §8). One predicate —
 * "manages the channel": a live `manager` grant on the endpoint, or an
 * organisation owner or admin, and in either case an active member — decides
 * who may put an agent on the comments, whose standing the wake re-checks,
 * who reads the trigger's page, and which channels a person's own request
 * reaches. Each reader takes the caller's client and adds no lock.
 */

type Client = PrismaClient | Prisma.TransactionClient

/** The sentence a comment tool and the install both refuse with when the connection lacks the scopes. */
export const RECONNECT_FOR_COMMENTS = 'Comments need permissions this channel was connected without. '
  + 'A manager reconnects the channel in Clients › Channels to allow them.'

/** Whether the permissions a connection was granted cover this provider's comments. */
export const connectionAllowsComments = (
  connection: { grantedScopes: readonly string[] },
  provider: MetaProvider,
): boolean => META_COMMENT_SCOPES[provider].every((scope) => connection.grantedScopes.includes(scope))

const META_PROVIDERS = ['facebook', 'instagram'] as const

const isMetaProvider = (provider: string): provider is MetaProvider =>
  (META_PROVIDERS as readonly string[]).includes(provider)

/** An active member who is an owner or admin of the organisation. */
const organisationAdministrator = async (
  client: Client,
  input: { organizationId: string; userId: string },
): Promise<{ active: boolean; administrator: boolean }> => {
  const member = await client.organizationMember.findUnique({
    where: { organizationId_userId: { organizationId: input.organizationId, userId: input.userId } },
    select: { role: true, deactivatedAt: true },
  })
  const active = member !== null && member.deactivatedAt === null
  return { active, administrator: active && isAdminRole(member.role) }
}

/**
 * Whether this person manages the channel: an active member holding its
 * `manager` grant, or an active owner or admin of its organisation — who may
 * connect and disconnect the channel already, so refusing them its agent
 * would be a detour, not a safeguard.
 */
export const managesCommsMetaEndpoint = async (
  client: Client,
  input: { organizationId: string; endpointId: string; userId: string },
): Promise<boolean> => {
  const [standing, grant] = await Promise.all([
    organisationAdministrator(client, input),
    client.commsEndpointGrant.findFirst({
      where: {
        endpointId: input.endpointId,
        userId: input.userId,
        role: 'manager',
        endpoint: { organizationId: input.organizationId },
      },
      select: { id: true },
    }),
  ])
  return standing.administrator || (standing.active && grant !== null)
}

/** One channel whose comments a run reaches, as every comment tool resolves it first. */
export type SocialCommentChannel = {
  endpointId: string
  organizationId: string
  teamId: string
  provider: MetaProvider
  label: string
  status: 'active' | 'read_only'
  externalAccountId: string
  roomChannelId: string | null
  monitorUserId: string | null
  connection: { id: string; status: string; commentsAllowed: boolean }
}

/**
 * What a run reaches: a comment's wake reaches the channel it woke on; a
 * person's request reaches the channels that person manages.
 */
export type SocialCommentReach =
  | { kind: 'wake'; endpointId: string }
  | { kind: 'person'; userId: string }

const CHANNEL_SELECT = {
  id: true, organizationId: true, teamId: true, provider: true, label: true, status: true,
  externalAccountId: true, roomChannelId: true, monitorUserId: true,
  metaPageConnection: { select: { id: true, status: true, grantedScopes: true } },
} as const

/** The connected Facebook and Instagram channels a run reaches inside its selected team, oldest first. */
export const listSocialCommentChannels = async (
  client: Client,
  input: { organizationId: string; teamId: string; reach: SocialCommentReach },
): Promise<SocialCommentChannel[]> => {
  const where: Prisma.CommsEndpointWhereInput = {
    organizationId: input.organizationId,
    teamId: input.teamId,
    provider: { in: [...META_PROVIDERS] },
    status: { not: 'disconnected' },
    metaPageConnectionId: { not: null },
  }
  if (input.reach.kind === 'wake') {
    where.id = input.reach.endpointId
  } else {
    const standing = await organisationAdministrator(client, {
      organizationId: input.organizationId, userId: input.reach.userId,
    })
    if (!standing.active) return []
    if (!standing.administrator) where.grants = { some: { userId: input.reach.userId, role: 'manager' } }
  }
  const rows = await client.commsEndpoint.findMany({
    where, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: CHANNEL_SELECT,
  })
  return rows.flatMap((row) => {
    const connection = row.metaPageConnection
    if (!isMetaProvider(row.provider) || row.status === 'disconnected' || !connection) return []
    return [{
      endpointId: row.id,
      organizationId: row.organizationId,
      teamId: row.teamId,
      provider: row.provider,
      label: row.label,
      status: row.status,
      externalAccountId: row.externalAccountId,
      roomChannelId: row.roomChannelId,
      monitorUserId: row.monitorUserId,
      connection: {
        id: connection.id,
        status: connection.status,
        commentsAllowed: connectionAllowsComments(connection, row.provider),
      },
    }]
  })
}

/** Whether a run reaches any channel's comments. */
export const hasSocialCommentReach = async (
  client: Client,
  input: { organizationId: string; teamId: string; reach: SocialCommentReach | null },
): Promise<boolean> =>
  input.reach !== null && (await listSocialCommentChannels(client, { ...input, reach: input.reach })).length > 0
