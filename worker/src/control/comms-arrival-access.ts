import type { PrismaClient } from '@prisma/client'
import { z } from 'zod'
import {
  extractTriggerEffectiveUserId,
  extractTriggerLaunchOrigin,
  soleReaderOfChannel,
} from '@nessie/runtime'

/** Recheck the personal source when its queued arrival reaches the dispatcher. */
export const loadEmailArrivalOwner = async (
  prisma: PrismaClient,
  input: { connectionId: unknown; organizationId: string; ownerUserId: string },
): Promise<string | null> => {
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
    select: { ownerUserId: true, organizationId: true },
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
  return member ? connection.ownerUserId : null
}

/** Personal arrival metadata stays in its owner's immutable private home. */
export const canReceiveEmailArrival = async (
  prisma: PrismaClient,
  input: {
    ownerUserId: string
    organizationId: string
    config: unknown
    targetChannelId: string | null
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
    },
  })
  return channel !== null && soleReaderOfChannel(channel) === input.ownerUserId
}
