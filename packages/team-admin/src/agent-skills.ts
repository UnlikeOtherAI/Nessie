import type { Prisma, PrismaClient } from '@prisma/client'
import { writeAuditEntryInTransaction } from '@nessie/db'
import { SkillPickerUpdateSchema, type SkillKind } from '@nessie/schemas'
import {
  assertAgentEditAuthority,
  resolveAgentEditAuthority,
  type AgentEditActor,
} from './agent-edit-authority.js'
import { ensureCuratedSkillsForOrganization } from './skill-seeding.js'
import { SkillServiceError } from './skills.js'

export type AgentSkillListItem = {
  description: string
  enabled: boolean
  id: string
  kind: SkillKind
  name: string
  referenceCount: number
  revision: number
  slug: string
  toolIds: string[]
}

const loadEditableAgent = async (
  tx: Prisma.TransactionClient,
  organizationId: string,
  agentId: string,
) => {
  const agent = await tx.agent.findFirst({
    select: {
      agentKind: true,
      id: true,
      name: true,
      organizationId: true,
      ownerUserId: true,
      skillPickerEnabled: true,
      systemManaged: true,
      systemSlug: true,
      visibility: true,
    },
    where: { deletedAt: null, id: agentId, organizationId },
  })
  if (!agent) throw new SkillServiceError('NOT_FOUND', 'Agent not found')
  return agent
}

export const listAgentSkills = async (
  prisma: PrismaClient,
  input: { agentId: string; organizationId: string },
): Promise<{ skillPickerEnabled: boolean; skills: AgentSkillListItem[] }> => {
  await ensureCuratedSkillsForOrganization(prisma, input.organizationId)

  const [agent, allSkills, enabledRows] = await Promise.all([
    prisma.agent.findFirst({
      select: { id: true, skillPickerEnabled: true },
      where: { deletedAt: null, id: input.agentId, organizationId: input.organizationId },
    }),
    prisma.skill.findMany({
      include: { _count: { select: { references: true } } },
      orderBy: [{ kind: 'asc' }, { name: 'asc' }],
      where: { archivedAt: null, organizationId: input.organizationId },
    }),
    prisma.agentSkill.findMany({
      select: { skillId: true },
      where: { agentId: input.agentId, organizationId: input.organizationId },
    }),
  ])
  if (!agent) throw new SkillServiceError('NOT_FOUND', 'Agent not found')

  const enabledSet = new Set(enabledRows.map((row) => row.skillId))
  return {
    skillPickerEnabled: agent.skillPickerEnabled,
    skills: allSkills.map((skill) => ({
      description: skill.description,
      enabled: enabledSet.has(skill.id),
      id: skill.id,
      kind: skill.kind as SkillKind,
      name: skill.name,
      referenceCount: skill._count.references,
      revision: skill.revision,
      slug: skill.slug,
      toolIds: skill.toolIds,
    })),
  }
}

export const setAgentSkill = async (
  prisma: PrismaClient,
  input: {
    actor: AgentEditActor
    actorId: string
    actorType: 'user' | 'agent' | 'system'
    agentId: string
    enabled: boolean
    organizationId: string
    skillId: string
  },
): Promise<{ enabled: boolean; skillId: string }> => {
  return prisma.$transaction(async (tx) => {
    const agent = await loadEditableAgent(tx, input.organizationId, input.agentId)
    if (agent.systemManaged && agent.agentKind !== 'personal_assistant') {
      throw new SkillServiceError('FORBIDDEN', 'System-managed agents have read-only skills')
    }
    if (agent.agentKind === 'personal_assistant') {
      const authority = await resolveAgentEditAuthority(tx, input.actor, {
        ...agent,
        ownerUserId: null,
        systemManaged: false,
        visibility: 'team',
      })
      if (!authority.isOrgAdmin) {
        throw new SkillServiceError('FORBIDDEN', 'Only organisation owners or admins may change Personal Assistant skills')
      }
    } else {
      await assertAgentEditAuthority(tx, input.actor, agent)
    }

    const skill = await tx.skill.findFirst({
      select: { archivedAt: true, id: true, slug: true },
      where: { id: input.skillId, organizationId: input.organizationId },
    })
    if (!skill || skill.archivedAt) {
      throw new SkillServiceError('NOT_FOUND', 'Skill not found or archived')
    }

    if (input.enabled) {
      await tx.agentSkill.upsert({
        create: {
          agentId: agent.id,
          enabledByActorId: input.actorId,
          enabledByActorType: input.actorType,
          organizationId: input.organizationId,
          skillId: skill.id,
        },
        update: {},
        where: { agentId_skillId: { agentId: agent.id, skillId: skill.id } },
      })
    } else {
      await tx.agentSkill.deleteMany({
        where: { agentId: agent.id, organizationId: input.organizationId, skillId: skill.id },
      })
    }

    await writeAuditEntryInTransaction(tx, {
      action: 'agent.skills.updated',
      actorId: input.actorId,
      actorType: input.actorType,
      metadata: { agentId: agent.id, enabled: input.enabled, skillId: skill.id, skillSlug: skill.slug },
      organizationId: input.organizationId,
      outcome: 'success',
      requestId: `agent.skills.updated:${agent.id}:${skill.id}`,
      resourceId: agent.id,
      resourceType: 'agent',
    })

    return { enabled: input.enabled, skillId: skill.id }
  })
}

export const setAgentSkillPicker = async (
  prisma: PrismaClient,
  input: {
    actor?: AgentEditActor
    actorId: string
    actorKind: 'person' | 'agent' | 'designer'
    agentId: string
    cause: 'asked' | 'own_judgement' | 'proposal'
    enabled: boolean
    organizationId: string
    reason?: string
    runId?: string
  },
): Promise<{ skillPickerEnabled: boolean }> => {
  const parsed = SkillPickerUpdateSchema.safeParse({ enabled: input.enabled, reason: input.reason })
  if (!parsed.success) {
    throw new SkillServiceError('VALIDATION', parsed.error.issues[0]?.message ?? 'Invalid skill picker update')
  }

  return prisma.$transaction(async (tx) => {
    const agent = await loadEditableAgent(tx, input.organizationId, input.agentId)
    if (input.actorKind === 'agent') {
      const enabledCount = await tx.agentSkill.count({
        where: { agentId: agent.id, organizationId: input.organizationId },
      })
      if (enabledCount < 2) {
        throw new SkillServiceError(
          'VALIDATION',
          'At least two enabled skills are required before an agent may toggle its own skill picker',
        )
      }
    } else if (input.actor) {
      if (agent.systemManaged && agent.agentKind !== 'personal_assistant') {
        throw new SkillServiceError('FORBIDDEN', 'System-managed agents have read-only skill picker settings')
      }
      if (agent.agentKind === 'personal_assistant') {
        const authority = await resolveAgentEditAuthority(tx, input.actor, {
          ...agent,
          ownerUserId: null,
          systemManaged: false,
          visibility: 'team',
        })
        if (!authority.isOrgAdmin) {
          throw new SkillServiceError('FORBIDDEN', 'Only organisation owners or admins may change the Personal Assistant picker')
        }
      } else {
        await assertAgentEditAuthority(tx, input.actor, agent)
      }
    }

    await tx.agent.update({
      data: { skillPickerEnabled: parsed.data.enabled },
      where: { id: agent.id },
    })

    await writeAuditEntryInTransaction(tx, {
      action: 'agent.skill_picker.updated',
      actorId: input.actorId,
      actorType: input.actorKind === 'agent' ? 'agent' : 'user',
      metadata: {
        actorKind: input.actorKind,
        agentId: agent.id,
        cause: input.cause,
        enabled: parsed.data.enabled,
        ...(parsed.data.reason ? { reason: parsed.data.reason } : {}),
        ...(input.runId ? { runId: input.runId } : {}),
      },
      organizationId: input.organizationId,
      outcome: 'success',
      requestId: input.runId ?? `agent.skill_picker.updated:${agent.id}`,
      resourceId: agent.id,
      resourceType: 'agent',
    })

    return { skillPickerEnabled: parsed.data.enabled }
  })
}
