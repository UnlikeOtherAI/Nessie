import { Prisma, type PrismaClient } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { UoaAssuranceResolver } from '@nessie/runtime'
import { consumeCallActorAuthority } from './call-authority.js'
import { prepareTeamMembershipSnapshot, consumeTeamMembershipSnapshot } from './team-membership-snapshot.js'

import {
  createCallLinkForTeamUser,
  type CreateCallLinkDependencies,
  type CallLinkProvider,
} from './call-links.js'
import { enqueueCallRingDispatch } from './call-push-jobs.js'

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
  sourceActor?: AuthorizedActionContext
  actingUserId: string
  channelId: string
  createdViaAgentId?: string
  expectedOrganizationId?: string
  provider?: CallLinkProvider
}

export type StartCallForUserDependencies = {
  assuranceResolver?: UoaAssuranceResolver
  callLink?: CreateCallLinkDependencies
  env?: Record<string, string | undefined>
  now?: () => Date
}

/**
 * Creates a channel call under the original caller's selected team. Provider
 * work runs before locks; original custody and the canonical audience are
 * consumed again in the creation transaction.
 */
export const startCallForUser = async (
  prisma: PrismaClient,
  input: StartCallForUserInput,
  dependencies: StartCallForUserDependencies = {},
) => {
  const channel = await prisma.channel.findUnique({
    where: { id: input.channelId },
    select: { id: true, organizationId: true, systemChannelType: true, teamId: true },
  })
  if (!channel || (input.expectedOrganizationId && channel.organizationId !== input.expectedOrganizationId)) {
    throw new CallStartError('CHANNEL_NOT_FOUND')
  }

  const scope = { organizationId: channel.organizationId, teamId: channel.teamId,
    userId: input.actingUserId, sourceActor: input.sourceActor }
  const authority = await consumeCallActorAuthority(prisma, scope)

  const channelMembership = await prisma.channelMember.findFirst({
    where: { channelId: channel.id, userId: input.actingUserId },
    select: { id: true },
  })
  if (!channelMembership) throw new CallStartError('CHANNEL_NOT_FOUND')
  if (channel.systemChannelType === 'personal_assistant') {
    throw new CallStartError('CHANNEL_SYSTEM_MANAGED')
  }

  const audience = authority === 'uoa' && input.sourceActor
    ? await prepareTeamMembershipSnapshot(prisma, input.sourceActor, dependencies.assuranceResolver) : undefined
  const eligible = audience ? await consumeTeamMembershipSnapshot(prisma, audience, scope) : undefined

  const humanMembers = await prisma.channelMember.findMany({
    where: {
      channelId: channel.id,
      ...(eligible ? { userId: { in: eligible.map(member => member.userId) } } : {
        user: { uoaSub: null, organizationMembers: {
          some: { organizationId: channel.organizationId, deactivatedAt: null, role: { not: null } },
        } },
      }),
    },
    select: { userId: true },
  })
  if (humanMembers.length < 2) throw new CallStartError('CALL_REQUIRES_PARTICIPANTS')

  const link = await createCallLinkForTeamUser(
    prisma,
    {
      // Channel grants remain product-owned. Bound callers additionally need
      // their original canonical selected-team authority, consumed by the link seam.
      entitlement: 'channel_member',
      sourceActor: input.sourceActor,
      organizationId: channel.organizationId,
      provider: input.provider,
      teamId: channel.teamId,
      userId: input.actingUserId,
    },
    dependencies.callLink,
  )
  const now = dependencies.now?.() ?? new Date()
  const timeoutMs = ringTimeoutMs(dependencies.env ?? process.env)
  const ringExpiresAt = new Date(now.getTime() + timeoutMs)

  try {
    return await prisma.$transaction(async (tx) => {
      if (!await tx.channel.findFirst({ where: { id: channel.id, organizationId: scope.organizationId,
        teamId: scope.teamId, deletedAt: null }, select: { id: true } })) throw new CallStartError('CHANNEL_NOT_FOUND')
      await consumeCallActorAuthority(tx, scope)
      const currentAudience = audience ? await consumeTeamMembershipSnapshot(tx, audience, scope) : undefined
      const liveChannelMembership = await tx.channelMember.findFirst({
        where: { channelId: channel.id, userId: input.actingUserId },
        select: { id: true },
      })
      if (!liveChannelMembership) throw new CallStartError('CHANNEL_NOT_FOUND')

      const liveMembers = await tx.channelMember.findMany({
        where: {
          channelId: channel.id,
          ...(currentAudience ? { userId: { in: currentAudience.map(member => member.userId) } } : {
            user: { uoaSub: null, organizationMembers: {
              some: { organizationId: channel.organizationId, deactivatedAt: null, role: { not: null } },
            } },
          }),
        },
        select: { userId: true },
      })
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
          participants: {
            create: liveMembers
              .filter((member) => member.userId !== input.actingUserId)
              .map((member) => ({ userId: member.userId, inviteState: 'ringing' })),
          },
        },
        include: {
          channel: { select: { label: true } },
          startedBy: { select: { id: true } },
          participants: { include: { user: { select: { id: true } } } },
        },
      })

      await enqueueQueueJob(tx, {
        delayMs: timeoutMs,
        idempotencyKey: `call:ring-timeout:${call.id}`,
        payload: { callId: call.id },
        topic: 'call.ring-timeout',
      })
      const invites = call.participants
        .filter((participant): participant is typeof participant & { inviteState: string } => participant.inviteState !== null)
        .map((participant) => ({ ...participant, state: participant.inviteState }))
      for (const invite of invites) {
        await enqueueCallRingDispatch(tx, { callId: call.id, userId: invite.userId })
      }
      return { ...call, invites }
    })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new CallStartError('ACTIVE_CALL_EXISTS')
    }
    throw error
  }
}
