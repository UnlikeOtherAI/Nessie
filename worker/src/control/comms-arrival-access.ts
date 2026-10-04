import type { PrismaClient } from '@prisma/client'
import { channelRoomTeamId } from '@nessie/db'
import { z } from 'zod'
import {
  extractTriggerEffectiveUserId,
  extractTriggerLaunchOrigin,
  soleReaderOfChannel,
} from '@nessie/runtime'

/**
 * Recheck the personal source when its queued arrival reaches the dispatcher:
 * its owner, and the team the account belongs to — an arrival wakes only that
 * team's triggers (docs/standards/team-model.md).
 */
export const loadEmailArrivalOwner = async (
  prisma: PrismaClient,
  input: { connectionId: unknown; organizationId: string; ownerUserId: string },
): Promise<{ ownerUserId: string; teamId: string } | null> => {
  const { connectionId } = input
  const parsedId = z.string().uuid().safeParse(connectionId)
  if (!parsedId.success) return null
  const connection = await prisma.commsConnection.findFirst({
    where: {
      id: parsedId.data,
      organizationId: input.organizationId,
      ownerUserId: input.ownerUserId,
      status: 'active',
      provider: { in: ['google', 'microsoft'] },
    },
    select: { ownerUserId: true, organizationId: true, teamId: true },
  })
  if (!connection) return null
  const member = await prisma.organizationMember.findFirst({
    where: {
      organizationId: connection.organizationId,
      userId: connection.ownerUserId,
      deactivatedAt: null,
    },
    select: { id: true },
  })
  return member ? { ownerUserId: connection.ownerUserId, teamId: connection.teamId } : null
}

/** Personal arrival metadata stays in its owner's immutable private home. */
export const canReceiveEmailArrival = async (
  prisma: PrismaClient,
  input: {
    ownerUserId: string
    organizationId: string
    config: unknown
    targetChannelId: string | null
    /** The team of the account the mail arrived in: the target room must be in it. */
    teamId: string
    workflow: boolean
  },
): Promise<boolean> => {
  if (input.workflow || !input.targetChannelId) return false
  const origin = extractTriggerLaunchOrigin(input.config)
  if (extractTriggerEffectiveUserId(input.config) !== input.ownerUserId
    || origin?.userId !== input.ownerUserId
    || origin.organizationId !== input.organizationId) return false
  const channel = await prisma.channel.findFirst({
    where: {
      id: input.targetChannelId,
      organizationId: input.organizationId,
      deletedAt: null,
    },
    select: {
      dmKey: true,
      organizationId: true,
      systemChannelType: true,
      members: { select: { userId: true }, take: 2 },
      project: { select: { teamId: true } },
      teamId: true,
    },
  })
  return channel !== null
    && channelRoomTeamId(channel) === input.teamId
    && soleReaderOfChannel(channel) === input.ownerUserId
}
