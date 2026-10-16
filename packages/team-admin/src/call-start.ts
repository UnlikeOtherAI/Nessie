import { Prisma, type PrismaClient } from '@prisma/client'
import { channelRoomTeamId, enqueueQueueJob } from '@nessie/db'
import type { UoaSessionIdentity } from '@nessie/schemas'

import {
  createCallLinkForTeamUser,
  type CreateCallLinkDependencies,
  type CallLinkProvider,
} from './call-links.js'
import { enqueueCallRingDispatch } from './call-push-jobs.js'
import { listLiveTeamPeopleWithNames } from './live-team-people.js'
import {
  consumePreparedLiveTeamPeople,
  PreparedLiveTeamPeopleError,
  prepareLiveTeamPeopleWithNames,
  type PreparedLiveTeamPeopleRead,
} from './prepared-live-team-people.js'
import type { UoaRosterDeps } from './uoa-org-roster.js'

const DEFAULT_RING_TIMEOUT_MS = 45_000

export class CallStartError extends Error {
  constructor(readonly code: 'ACTIVE_CALL_EXISTS' | 'CALL_REQUIRES_PARTICIPANTS' | 'CHANNEL_NOT_FOUND' | 'CHANNEL_SYSTEM_MANAGED') {
    super(code)
    this.name = 'CallStartError'
  }
}

const ringTimeoutMs = (env: Record<string, string | undefined>): number => {
  const configured = Number(env['NESSIE_CALL_RING_TIMEOUT_MS'])
  return Number.isFinite(configured) && configured > 0 ? configured : DEFAULT_RING_TIMEOUT_MS
}

export type StartCallForUserInput = {
  actingUserId: string
  channelId: string
  createdViaAgentId?: string
  expectedOrganizationId?: string
  expectedTeamId?: string
  provider?: CallLinkProvider
  uoaIdentity?: UoaSessionIdentity
}

export type StartCallForUserDependencies = {
  callLink?: CreateCallLinkDependencies
  env?: Record<string, string | undefined>
  now?: () => Date
  uoaRoster?: UoaRosterDeps
}

/**
 * Creates a channel call under the target channel's organisation. A session
 * caller supplies its expected organisation and selected team. Worker tools
 * supply the admitted run team and leave the organisation implicit.
 */
export const startCallForUser = async (
  prisma: PrismaClient,
  input: StartCallForUserInput,
  dependencies: StartCallForUserDependencies = {},
) => {
  const channel = await prisma.channel.findUnique({
    where: { id: input.channelId },
    select: {
      id: true,
      organizationId: true,
      systemChannelType: true,
      teamId: true,
      project: { select: { teamId: true } },
    },
  })
  if (!channel || (input.expectedOrganizationId && channel.organizationId !== input.expectedOrganizationId)) {
    throw new CallStartError('CHANNEL_NOT_FOUND')
  }

  const teamId = channelRoomTeamId(channel)
  if (input.expectedTeamId && teamId !== input.expectedTeamId) {
    throw new CallStartError('CHANNEL_NOT_FOUND')
  }
  const channelMembership = await prisma.channelMember.findFirst({
    where: { channelId: channel.id, userId: input.actingUserId },
    select: { id: true },
  })
  if (!channelMembership) throw new CallStartError('CHANNEL_NOT_FOUND')
  if (channel.systemChannelType === 'personal_assistant') {
    throw new CallStartError('CHANNEL_SYSTEM_MANAGED')
  }

  const roster = await listLiveTeamPeopleWithNames(prisma, {
    organizationId: channel.organizationId,
    teamId,
    userId: input.actingUserId,
    uoaIdentity: input.uoaIdentity,
  }, dependencies.uoaRoster)
  const channelMembers = await prisma.channelMember.findMany({
    where: { channelId: channel.id }, select: { userId: true },
  })
  const channelMemberIds = new Set(channelMembers.map(({ userId }) => userId))
  const eligibleMembers = roster.filter(({ userId }) => channelMemberIds.has(userId))
  if (!eligibleMembers.some(({ userId }) => userId === input.actingUserId)) {
    throw new CallStartError('CHANNEL_NOT_FOUND')
  }
  if (eligibleMembers.length < 2) throw new CallStartError('CALL_REQUIRES_PARTICIPANTS')

  const link = await createCallLinkForTeamUser(
    prisma,
    {
      // The canonical live roster authorizes the selected team; ChannelMember
      // is the product-owned placement that makes a person an invitee here.
      entitlement: 'channel_member',
      channelId: channel.id,
      organizationId: channel.organizationId,
      provider: input.provider,
      teamId,
      userId: input.actingUserId,
      uoaIdentity: input.uoaIdentity,
    },
    dependencies.callLink,
  )
  // The provider call may take longer than the prepared-roster receipt's
  // freshness window, so capture the transaction receipt immediately after it.
  let preparedRoster: PreparedLiveTeamPeopleRead
  try {
    preparedRoster = await prepareLiveTeamPeopleWithNames(prisma, {
      organizationId: channel.organizationId,
      teamId,
      userId: input.actingUserId,
      uoaIdentity: input.uoaIdentity,
    }, dependencies.uoaRoster)
  } catch (error) {
    if (error instanceof PreparedLiveTeamPeopleError) throw new CallStartError('CHANNEL_NOT_FOUND')
    throw error
  }
  const now = dependencies.now?.() ?? new Date()
  const timeoutMs = ringTimeoutMs(dependencies.env ?? process.env)
  const ringExpiresAt = new Date(now.getTime() + timeoutMs)

  try {
    return await prisma.$transaction(async (tx) => {
      const liveChannel = await tx.channel.findFirst({
        where: { id: channel.id, organizationId: channel.organizationId },
        select: {
          id: true,
          systemChannelType: true,
          teamId: true,
          project: { select: { teamId: true } },
        },
      })
      if (!liveChannel || liveChannel.systemChannelType === 'personal_assistant'
        || channelRoomTeamId(liveChannel) !== teamId) {
        throw new CallStartError('CHANNEL_NOT_FOUND')
      }
      const livePeople = await consumePreparedLiveTeamPeople(tx, preparedRoster, {
        organizationId: channel.organizationId,
        teamId,
        userId: input.actingUserId,
        uoaIdentity: input.uoaIdentity,
      })
      const authorizedIds = new Set(livePeople.map(({ userId }) => userId))
      const liveChannelMembership = await tx.channelMember.findFirst({
        where: { channelId: channel.id, userId: input.actingUserId },
        select: { id: true },
      })
      if (!liveChannelMembership) throw new CallStartError('CHANNEL_NOT_FOUND')

      const liveMembers = await tx.channelMember.findMany({
        where: { channelId: channel.id, userId: { in: [...authorizedIds] } },
        select: { userId: true },
      })
      if (!liveMembers.some(({ userId }) => userId === input.actingUserId)) {
        throw new CallStartError('CHANNEL_NOT_FOUND')
      }
      if (liveMembers.length < 2) throw new CallStartError('CALL_REQUIRES_PARTICIPANTS')

      const call = await tx.call.create({
        data: {
          channelId: channel.id,
          provider: link.provider,
          meetingUri: link.meetingUri,
          status: 'ringing',
          startedById: input.actingUserId,
          ...(input.createdViaAgentId ? { createdViaAgentId: input.createdViaAgentId } : {}),
          startedAt: now,
          ringExpiresAt,
          revision: 0,
          invites: {
            create: liveMembers
              .filter((member) => member.userId !== input.actingUserId)
              .map((member) => ({ userId: member.userId, state: 'ringing' })),
          },
        },
        include: {
          channel: { select: { label: true } },
          startedBy: { select: { id: true } },
          invites: { include: { user: { select: { id: true } } } },
          participants: { include: { user: { select: { id: true } } } },
        },
      })

      await enqueueQueueJob(tx, {
        delayMs: timeoutMs,
        idempotencyKey: `call:ring-timeout:${call.id}`,
        payload: { callId: call.id },
        topic: 'call.ring-timeout',
      })
      for (const invite of call.invites) {
        await enqueueCallRingDispatch(tx, { callId: call.id, userId: invite.userId })
      }
      return call
    })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new CallStartError('ACTIVE_CALL_EXISTS')
    }
    throw error
  }
}
