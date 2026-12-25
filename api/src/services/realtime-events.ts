import type { PrismaClient } from '@prisma/client'
import { channelInTeamWhere } from '@nessie/db'
import {
  isDelegatedSystemDmChannelType, parseChannelId, parseOrganizationId, parseTeamId, parseUserId, type WsScope,
} from '@nessie/schemas'

export type { RealtimeReplayEvent } from '@nessie/runtime'

type ChannelRealtimeScopeInput = {
  channelId: string
  organizationId: string
  systemChannelType: string | null
  visibility?: string
}

type BuildChannelRealtimeScopes = (input: {
  channelId: string
  organizationId: string
  systemChannelType?: string | null
  visibility?: string
}) => WsScope[]

/** One scope descriptor for channel publishers and their subscribers. */
export const buildChannelRealtimeScopes: BuildChannelRealtimeScopes = (input) =>
  input.visibility !== 'public' || input.systemChannelType === 'client_channel'
    || isDelegatedSystemDmChannelType(input.systemChannelType)
    ? [{ kind: 'channel', channelId: parseChannelId(input.channelId) }]
    : [
      { kind: 'organization', organizationId: parseOrganizationId(input.organizationId) },
      { kind: 'channel', channelId: parseChannelId(input.channelId) },
    ]

/**
 * The team half of authorising a subscription, before its organisation is
 * checked. Team content with no channel to gate it (tickets, boards) is
 * published on the `team` scope: a connection subscribing to an organisation
 * gets its own session's team scope with it, and a `team` scope naming any
 * other team is dropped.
 */
export const withSessionTeamScope = (scopes: WsScope[], teamId: string): WsScope[] =>
  scopes.flatMap((scope): WsScope[] => {
    if (scope.kind === 'organization') {
      return [scope, { kind: 'team', organizationId: scope.organizationId, teamId: parseTeamId(teamId) }]
    }
    if (scope.kind === 'team') return scope.teamId === teamId ? [scope] : []
    return [scope]
  })

export const buildUserChannelRealtimeScopes = (
  channels: ChannelRealtimeScopeInput[],
  buildChannelRealtimeScopes: BuildChannelRealtimeScopes,
): WsScope[] => {
  const scopeKeys = new Set<string>()
  const scopes: WsScope[] = []

  for (const channel of channels) {
    if (channel.systemChannelType === 'client_channel') continue
    for (const scope of buildChannelRealtimeScopes({
      channelId: channel.channelId,
      organizationId: channel.organizationId,
      systemChannelType: channel.systemChannelType,
      visibility: channel.visibility,
    })) {
      if (scope.kind !== 'channel') {
        continue
      }

      const key = JSON.stringify(scope)
      if (scopeKeys.has(key)) {
        continue
      }

      scopeKeys.add(key)
      scopes.push(scope)
    }
  }

  return scopes
}

export const resolveUserChannelRealtimeScopes = async (
  prisma: PrismaClient,
  input: {
    buildChannelRealtimeScopes: BuildChannelRealtimeScopes
    organizationId: string
    /** The session's selected team: another team's rooms are not subscribed. */
    teamId: string
    userId: string
  },
): Promise<WsScope[]> => {
  const memberships = await prisma.channelMember.findMany({
    where: {
      userId: input.userId,
      channel: {
        organizationId: input.organizationId,
        ...channelInTeamWhere(input.teamId, input.userId),
      },
    },
    orderBy: { channelId: 'asc' },
    select: {
      channel: {
        select: {
          id: true,
          organizationId: true,
          systemChannelType: true,
          visibility: true,
        },
      },
    },
  })

  // Public channels do not have ChannelMember rows. A person who follows a
  // reply conversation there is nevertheless entitled to its activity and
  // must receive the same live/replayed events as a member; otherwise the
  // Threads badge changes only on polling.
  const followedPublicRoots = await prisma.messageThreadFollow.findMany({
    where: {
      userId: input.userId,
      rootMessage: {
        thread: {
          channel: { organizationId: input.organizationId, visibility: 'public', ...channelInTeamWhere(input.teamId, input.userId) },
        },
      },
    },
    select: {
      rootMessage: {
        select: {
          thread: { select: { channel: { select: {
            id: true, organizationId: true, systemChannelType: true, visibility: true,
          } } } },
        },
      },
    },
  })

  // TODO: mid-stream channel join/leave is not reflected until reconnect.
  const teamScopes: WsScope[] = input.teamId
    ? [{ kind: 'team', organizationId: parseOrganizationId(input.organizationId), teamId: parseTeamId(input.teamId) }]
    : []
  return [
    {
      kind: 'user',
      organizationId: parseOrganizationId(input.organizationId),
      userId: parseUserId(input.userId),
    },
    ...teamScopes,
    ...buildUserChannelRealtimeScopes(
      [
      ...memberships.map((membership) => ({
      channelId: membership.channel.id,
      organizationId: membership.channel.organizationId,
      systemChannelType: membership.channel.systemChannelType,
      visibility: membership.channel.visibility,
      })),
      ...followedPublicRoots.map((follow) => ({
        channelId: follow.rootMessage.thread.channel.id,
        organizationId: follow.rootMessage.thread.channel.organizationId,
        systemChannelType: follow.rootMessage.thread.channel.systemChannelType,
        visibility: follow.rootMessage.thread.channel.visibility,
      })),
      ],
      input.buildChannelRealtimeScopes,
    ),
  ]
}
