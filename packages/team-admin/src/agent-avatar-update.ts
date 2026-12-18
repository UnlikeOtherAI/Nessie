import { Prisma, type PrismaClient } from '@prisma/client'
import { agentWorkingInTeamWhere, conversableSiteAgentFilter, selectedTeamIdOf } from '@nessie/db'
import type {
  AgentAvatarBackgroundColor,
  AgentAvatarOrigin,
  AgentAvatarStyle,
  AgentRecord,
} from '@nessie/schemas'

import {
  AGENT_EDIT_AUTHORITY_ERROR_CODES,
  AgentEditAuthorityError,
  assertAgentEditAuthority,
  type AgentEditActor,
} from './agent-edit-authority.js'
import { agentOwnerPrincipalSelect, mapAgentRecord } from './agent-record.js'

/**
 * An agent's portrait follows the same edit authority as the rest of its
 * configuration — the live owner of a private or person-owned agent, anyone
 * entitled to a team-owned one, plus organization owners and admins — inside
 * the team the actor stands in. Another team's agent is not found, exactly as
 * a missing id (docs/standards/team-model.md → "The team is the data
 * boundary"); a system agent is found and refused with its own code.
 */
export const updateAgentAvatar = async (
  prisma: PrismaClient,
  agentId: string,
  actor: AgentEditActor & { teamId: string | null },
  avatarAttachmentId: string | null,
  avatarBackgroundColor?: AgentAvatarBackgroundColor,
  /**
   * How the picture was made. A generated preview names the style it was drawn
   * in; a picture with no provenance is the person's own upload.
   */
  provenance?: { origin: AgentAvatarOrigin; style?: AgentAvatarStyle | null },
): Promise<AgentRecord | null> => {
  const existing = await prisma.agent.findUnique({
    where: {
      id: agentId,
      organizationId: actor.organizationId,
      deletedAt: null,
      AND: [agentWorkingInTeamWhere(selectedTeamIdOf(actor), null)],
      siteAgentInstallation: conversableSiteAgentFilter(),
    },
    select: {
      id: true,
      organizationId: true,
      ownerUserId: true,
      systemManaged: true,
      visibility: true,
    },
  })
  if (!existing) {
    return null
  }
  // Refused in the service, not merely hidden by the route: a blueprint-managed
  // agent's face is part of its blueprint.
  if (existing.systemManaged) {
    throw new AgentEditAuthorityError(
      AGENT_EDIT_AUTHORITY_ERROR_CODES.SYSTEM_IMMUTABLE,
      'This agent is managed by Nessie itself and cannot be edited.',
    )
  }
  await assertAgentEditAuthority(prisma, actor, existing)

  const agent = await prisma.agent.update({
    where: {
      id: agentId, organizationId: actor.organizationId, deletedAt: null,
      AND: [agentWorkingInTeamWhere(selectedTeamIdOf(actor), null)],
      siteAgentInstallation: conversableSiteAgentFilter(),
    },
    data: {
      avatarAttachmentId,
      ...(avatarBackgroundColor !== undefined ? { avatarBackgroundColor } : {}),
      avatarOrigin: avatarAttachmentId ? provenance?.origin ?? 'uploaded' : null,
      avatarStyle: avatarAttachmentId && provenance?.style ? provenance.style : Prisma.DbNull,
    },
    include: {
      ownerPrincipal: agentOwnerPrincipalSelect(actor.organizationId),
      bindings: {
        orderBy: { createdAt: 'asc' },
        select: { channelId: true },
      },
      messages: {
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true },
        take: 1,
      },
      runs: {
        include: {
          toolCalls: {
            orderBy: { startedAt: 'desc' },
            select: {
              endedAt: true,
              startedAt: true,
              toolName: true,
            },
            take: 1,
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 1,
      },
    },
  }).catch((error: unknown) => {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') return null
    throw error
  })

  return agent ? mapAgentRecord(agent) : null
}
