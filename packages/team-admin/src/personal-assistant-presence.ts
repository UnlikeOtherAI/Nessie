import { Prisma, type PrismaClient } from '@prisma/client'
import { channelInTeamWhere } from '@nessie/db'
import { captureHumanAuthorityReference, consumeActorHumanAuthority, prepareActorHumanAuthority,
  type HumanAuthorityAdmission } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { canModifyChannel } from './resource-authority.js'

type TransactionClient = PrismaClient | Prisma.TransactionClient

export type PersonalAssistantPresence = {
  agentId: string
  channelId: string
  principalUserId: string
}

export type PersonalAssistantPresenceMutation =
  | { kind: 'created'; presence: PersonalAssistantPresence }
  | { kind: 'deleted' }
  | { kind: 'forbidden' }
  | { kind: 'unavailable' }
  | { kind: 'not_found' }

const personalAssistantForOrganization = async (
  prisma: TransactionClient,
  organizationId: string,
): Promise<{ id: string } | null> =>
  prisma.agent.findFirst({
    where: {
      agentKind: 'personal_assistant',
      organizationId,
      systemManaged: true,
    },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  })

/**
 * Put the caller's organization-singleton PA in a non-system channel they are
 * actively a member of. This is deliberately separate from bindAgentToChannel:
 * a principal-bearing binding is the PA exception, never an ordinary binding.
 */
export const addPersonalAssistantPresence = async (
  prisma: PrismaClient,
  input: { channelId: string; organizationId: string; teamId: string; userId: string },
  placement?: { actor: AuthorizedActionContext; admission: HumanAuthorityAdmission },
): Promise<PersonalAssistantPresenceMutation> => {
  let owner: AuthorizedActionContext | undefined
  if (placement) {
    const { actor } = placement
    if (actor.actor.actorType !== 'user' || actor.actor.actorId !== input.userId
      || actor.tenant.teamId !== input.teamId || actor.tenant.organizationId !== input.organizationId
      || (actor.actionContext.uoaIdentity && !actor.actionContext.uoaIdentity.assuranceCredentialId)) {
      return { kind: 'forbidden' }
    }
    const prepared = await prepareActorHumanAuthority(placement.admission, actor, { fresh: true })
    if (prepared.decision.status === 'unavailable') return { kind: 'unavailable' }
    if (prepared.decision.status !== 'allowed' || !prepared.actorContext) return { kind: 'forbidden' }
    owner = prepared.actorContext
  }
  return prisma.$transaction(async (tx) => {
    const channel = await tx.channel.findFirst({
      where: {
        id: input.channelId,
        organizationId: input.organizationId,
        ...channelInTeamWhere(input.teamId, input.userId),
        systemChannelType: null,
        dashboardId: null,
        members: { some: { userId: input.userId } },
      },
      select: { id: true },
    })
    if (!channel) return { kind: 'not_found' }

    const [activeOwner, assistant] = await Promise.all([
      owner?.actionContext.uoaIdentity ? true : tx.organizationMember.findFirst({
        where: {
          deactivatedAt: null,
          organizationId: input.organizationId,
          userId: input.userId,
        },
        select: { id: true },
      }),
      personalAssistantForOrganization(tx, input.organizationId),
    ])
    if (!activeOwner || !assistant) return { kind: 'not_found' }
    const key = { agentId: assistant.id, channelId: channel.id, principalUserId: input.userId }
    if (owner) {
      const current = await consumeActorHumanAuthority(tx, owner)
      if (current.status === 'unavailable' || current.status === 'expired') return { kind: 'unavailable' }
      if (current.status !== 'allowed') return { kind: 'forbidden' }
      if (current.entitlements.kind === 'local' && !await tx.teamMember.findUnique({
        where: { teamId_userId: { teamId: input.teamId, userId: input.userId } }, select: { id: true },
      })) return { kind: 'forbidden' }
      // Explicit owner placement can replace a legacy row. Its old turns never
      // acquire the new binding ID, even if dispatch was delayed until now.
      await tx.agentBinding.deleteMany({ where: { ...key, placementAuthorizer: { equals: Prisma.DbNull } } })
    }

    await tx.agentBinding.createMany({
      data: [{
        ...key,
        ...(owner ? { placementAuthorizer: captureHumanAuthorityReference(owner) } : {}),
      }],
      skipDuplicates: true,
    })

    return {
      kind: 'created',
      presence: {
        agentId: assistant.id,
        channelId: channel.id,
        principalUserId: input.userId,
      },
    }
  })
}

/**
 * A principal may remove their own presence; a channel manager may remove any
 * presence. The check lives beside placement so the PA tool and HTTP route
 * cannot diverge in either direction.
 */
export const removePersonalAssistantPresence = async (
  prisma: PrismaClient,
  input: {
    actorUserId: string
    channelId: string
    organizationId: string
    principalUserId: string
    /** See `ChannelModifier.teamId`. */
    teamId: string
    /** See `ChannelModifier.isOrganizationAdmin`. */
    isOrganizationAdmin?: boolean
  },
): Promise<PersonalAssistantPresenceMutation> => {
  const [assistant, channel] = await Promise.all([
    personalAssistantForOrganization(prisma, input.organizationId),
    prisma.channel.findFirst({
      where: {
        id: input.channelId,
        organizationId: input.organizationId,
        systemChannelType: null,
        ...channelInTeamWhere(input.teamId, input.actorUserId),
      },
      select: { id: true },
    }),
  ])
  if (!assistant || !channel) return { kind: 'not_found' }

  if (input.actorUserId === input.principalUserId) {
    const membership = await prisma.channelMember.findUnique({
      where: {
        channelId_userId: {
          channelId: input.channelId,
          userId: input.actorUserId,
        },
      },
      select: { id: true },
    })
    if (!membership) return { kind: 'not_found' }
  } else if (!await canModifyChannel(prisma, {
    channelId: input.channelId,
    isOrganizationAdmin: input.isOrganizationAdmin,
    organizationId: input.organizationId,
    teamId: input.teamId,
    userId: input.actorUserId,
  })) {
    return { kind: 'forbidden' }
  }

  await prisma.agentBinding.deleteMany({
    where: {
      agentId: assistant.id,
      channelId: input.channelId,
      principalUserId: input.principalUserId,
    },
  })
  return { kind: 'deleted' }
}
