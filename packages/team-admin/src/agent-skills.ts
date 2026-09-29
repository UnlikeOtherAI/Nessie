import type { Prisma, PrismaClient } from '@prisma/client'
import { writeAuditEntryInTransaction } from '@nessie/db'
import type { AgentSkillsView, AuthorizedActionContext } from '@nessie/schemas'

import { resolveAgentSkillSwitchAuthority, resolveSkillViewer, SkillError, type SkillViewer } from './skill-authority.js'
import { ensureCuratedSkills } from './skill-curated.js'

/**
 * An agent's skills: every skill in the directory with one switch each
 * (docs/standards/skills.md → "Authority"). A row on `agent_skills` means on.
 * Reading takes seeing the agent; switching takes editing it, or for the
 * Personal Assistant an organisation owner or admin. Turning a skill on is
 * the whole of it: no approval, no announcement — the agent page and the
 * audit trail show it.
 */

const agentSelect = {
  id: true, organizationId: true, ownerUserId: true, systemManaged: true, visibility: true, agentKind: true,
} satisfies Prisma.AgentSelect

const requireVisibleAgent = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  viewer: SkillViewer,
  agentId: string,
) => {
  const agent = await prisma.agent.findFirst({ where: { AND: [viewer.agentWhere], id: agentId }, select: agentSelect })
  if (!agent) throw new SkillError('AGENT_NOT_FOUND', 'Agent not found.', 404)
  return agent
}

const buildView = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  viewer: SkillViewer,
  agent: { id: string },
  authority: Awaited<ReturnType<typeof resolveAgentSkillSwitchAuthority>>,
): Promise<AgentSkillsView> => {
  const skills = await prisma.skill.findMany({
    where: { organizationId: viewer.actor.organizationId, archivedAt: null },
    orderBy: [{ name: 'asc' }, { createdAt: 'asc' }],
    select: {
      id: true, slug: true, name: true, description: true, kind: true,
      agentSkills: {
        where: { agentId: agent.id },
        select: { enabledAt: true, enabledByActorType: true, enabledByActorId: true },
      },
    },
  })
  return {
    agentId: agent.id,
    viewerCanSwitch: authority.canSwitch,
    switchAuthority: authority.authority,
    skills: skills.map((skill) => {
      const on = skill.agentSkills[0]
      return {
        skillId: skill.id,
        slug: skill.slug,
        name: skill.name,
        description: skill.description,
        kind: skill.kind,
        enabled: on !== undefined,
        enabledAt: on?.enabledAt.toISOString() ?? null,
        enabledBy: on ? { actorType: on.enabledByActorType, actorId: on.enabledByActorId } : null,
      }
    }),
  }
}

export const listAgentSkills = async (
  prisma: PrismaClient,
  context: AuthorizedActionContext,
  agentId: string,
): Promise<AgentSkillsView> => {
  const viewer = await resolveSkillViewer(prisma, context)
  const agent = await requireVisibleAgent(prisma, viewer, agentId)
  const authority = await resolveAgentSkillSwitchAuthority(prisma, viewer, agent)
  await ensureCuratedSkills(prisma, viewer.actor.organizationId)
  return buildView(prisma, viewer, agent, authority)
}

export const setAgentSkill = async (
  prisma: PrismaClient,
  context: AuthorizedActionContext,
  agentId: string,
  skillId: string,
  enabled: boolean,
): Promise<AgentSkillsView> => {
  const viewer = await resolveSkillViewer(prisma, context)
  const agent = await requireVisibleAgent(prisma, viewer, agentId)
  const authority = await resolveAgentSkillSwitchAuthority(prisma, viewer, agent)
  if (!authority.canSwitch) {
    throw new SkillError('AGENT_SKILL_SWITCH_FORBIDDEN', authority.refusal ?? 'You cannot change this agent’s skills.')
  }
  return prisma.$transaction(async (tx) => {
    const skill = await tx.skill.findFirst({
      where: { id: skillId, organizationId: viewer.actor.organizationId, archivedAt: null },
      select: { id: true, slug: true },
    })
    if (!skill) throw new SkillError('SKILL_NOT_FOUND', 'Skill not found.', 404)
    const existing = await tx.agentSkill.findUnique({
      where: { agentId_skillId: { agentId: agent.id, skillId: skill.id } }, select: { agentId: true },
    })
    const changes = enabled !== (existing !== null)
    if (changes && enabled) {
      await tx.agentSkill.create({
        data: {
          organizationId: viewer.actor.organizationId,
          agentId: agent.id,
          skillId: skill.id,
          enabledByActorType: 'user',
          enabledByActorId: viewer.actor.userId,
        },
      })
    } else if (changes) {
      await tx.agentSkill.delete({ where: { agentId_skillId: { agentId: agent.id, skillId: skill.id } } })
    }
    if (changes) {
      await writeAuditEntryInTransaction(tx, {
        organizationId: viewer.actor.organizationId,
        actorType: 'user',
        actorId: viewer.actor.userId,
        action: 'agent.skills.updated',
        resourceType: 'agent',
        resourceId: agent.id,
        outcome: 'success',
        requestId: context.actionContext.requestId,
        metadata: {
          agentId: agent.id, skillId: skill.id, slug: skill.slug, enabled,
          actor: { actorType: 'user', actorId: viewer.actor.userId },
        },
      })
    }
    return buildView(tx, viewer, agent, authority)
  }, { timeout: 30_000 })
}
