import type { Prisma, PrismaClient } from '@prisma/client'
import { agentWorkingInTeamWhere, conversableSiteAgentFilter, selectedTeamIdOf } from '@nessie/db'
import { assertAgentEditAuthority, isAgentAccessibleToActor, type UoaAssuranceResolver } from '@nessie/runtime'
import {
  AGENT_PORTRAIT_CARD_STYLES,
  type AgentAvatarStyle,
  type AgentPortraitCardStyle,
  type AgentPortraitCardRequest,
  type AgentPortraitCardValues,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import { resolveAgentAvatarStyle } from './agent-avatar-style.js'

export const authorizeAgentPortraitTarget = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  agentId: string,
  assuranceResolver?: UoaAssuranceResolver,
) => {
  const { organizationId } = actor.tenant
  const teamId = selectedTeamIdOf(actor.tenant)
  const agent = await prisma.agent.findFirst({
    where: {
      id: agentId, organizationId, deletedAt: null,
      OR: [
        { agentKind: 'personal_assistant', systemManaged: true },
        { systemManaged: false, AND: [agentWorkingInTeamWhere(teamId, actor.actor.actorId)],
          siteAgentInstallation: conversableSiteAgentFilter() },
      ],
    },
    select: {
      id: true, name: true, role: true, systemPrompt: true, organizationId: true, agentKind: true,
      systemManaged: true, ownerUserId: true, visibility: true, avatarAttachmentId: true,
    },
  })
  if (!agent) return null
  const personal = agent.agentKind === 'personal_assistant'
  if (!personal) {
    if (!(await isAgentAccessibleToActor(prisma, actor, agentId))) return null
    await assertAgentEditAuthority(prisma, {
      organizationId, userId: actor.actor.actorId, sourceActor: actor, assuranceResolver,
      uoaIdentity: actor.actionContext.uoaIdentity,
    }, agent)
  }
  const policy = await resolveAgentAvatarStyle(prisma, { organizationId, teamId: personal ? null : teamId })
  return { agent, personal, lockedStyle: policy.lockedAtScope ? policy.style : undefined, teamId }
}

export const offeredPortraitStyles = (lockedStyle?: AgentAvatarStyle): AgentPortraitCardStyle[] => {
  if (!lockedStyle) return [...AGENT_PORTRAIT_CARD_STYLES]
  if (lockedStyle.preset === 'photo-professionals') return ['photo']
  if (lockedStyle.preset === 'friendly-professionals') return ['illustrated']
  return ['house']
}

export const lockAgentPortraitTarget = (
  tx: Prisma.TransactionClient,
  organizationId: string,
  request: AgentPortraitCardRequest,
  userId: string,
): Promise<number> => tx.$executeRaw`
  SELECT pg_advisory_xact_lock(hashtext(${organizationId}),
    hashtext(${request.personal ? `personal-assistant:${userId}` : `agent-portrait:${request.targetAgentId}`}))
`

export const portraitCardDrawing = (
  values: AgentPortraitCardValues,
  lockedStyle?: AgentAvatarStyle,
) => {
  switch (values.portraitStyle) {
    case 'photo':
    case 'illustrated': {
      const { gender, hairColour, skinColour, details } = values
      const style: AgentAvatarStyle = lockedStyle ?? {
        preset: values.portraitStyle === 'photo' ? 'photo-professionals' : 'friendly-professionals',
      }
      return {
        style,
        appearance: {
          ...(gender ? { gender } : {}), ...(hairColour ? { hairColour } : {}), ...(skinColour ? { skinColour } : {}),
        },
        ...(details ? { instructions: details } : {}),
      }
    }
    case 'character':
      return {
        style: { preset: 'custom', custom: 'A friendly non-human character with a clear silhouette and soft matte shading.' } as const,
        depiction: 'character' as const,
        ...(values.character ? { instructions: values.character } : {}),
      }
    case 'abstract':
      return {
        style: { preset: 'custom', custom: 'A simple sculpted abstract mark like a soft spark, with an expressive silhouette.' } as const,
        depiction: 'abstract' as const,
      }
    case 'house':
      if (!lockedStyle) throw new Error('The locked portrait style is unavailable.')
      return { style: lockedStyle }
  }
}
