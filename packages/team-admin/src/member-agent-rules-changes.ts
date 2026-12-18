import { randomUUID } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import { agentWorkingInTeamWhere, writeAuditEntryInTransaction } from '@nessie/db'
import {
  GUIDANCE_MAX_LINES,
  type AgentHours,
  type AuditAction,
  type GuidanceLine,
} from '@nessie/schemas'

import { writeMemberAgentRules, writeSupervisedMembersGuidance, type MemberRulesTarget } from './member-agent-rules.js'

/**
 * Every change to a member's agent rules, as the doorway and the Personal
 * Assistant's guidance tool make it (docs/standards/member-agent-rules.md).
 * The caller has already decided who may make the change
 * (`resolveSupervisionStanding`); each function here writes and audits it in
 * one transaction, so a failed audit rolls the change back. The audit names
 * a line's id and the agent it is for, never its text.
 */

export type RulesChangeAuthor = {
  userId: string
  /** The request (or run) the change was made in. */
  requestId: string
  ipAddress?: string | null
  userAgent?: string | null
}

export type MemberRulesChangeError = 'agent_not_found' | 'line_not_found' | 'too_many_lines'

export class MemberRulesChangeRefusedError extends Error {
  constructor(readonly reason: MemberRulesChangeError) {
    super(reason)
    this.name = 'MemberRulesChangeRefusedError'
  }
}

type Team = { organizationId: string; teamId: string }

/** Every named agent must be one this team works with and not deleted. */
const assertTeamAgents = async (prisma: PrismaClient, team: Team, agentIds: readonly (string | null | undefined)[]) => {
  const ids = [...new Set(agentIds.filter((id): id is string => typeof id === 'string'))]
  if (ids.length === 0) return
  const found = await prisma.agent.count({ where: {
    id: { in: ids }, organizationId: team.organizationId, deletedAt: null,
    AND: [agentWorkingInTeamWhere(team.teamId, null)],
  } })
  if (found !== ids.length) throw new MemberRulesChangeRefusedError('agent_not_found')
}

const audit = (
  tx: Parameters<typeof writeAuditEntryInTransaction>[0], team: Team, author: RulesChangeAuthor,
  action: AuditAction, resource: { type: string; id: string }, metadata: Record<string, unknown>,
) => writeAuditEntryInTransaction(tx, {
  organizationId: team.organizationId, teamId: team.teamId, actorType: 'user', actorId: author.userId,
  action, resourceType: resource.type, resourceId: resource.id, outcome: 'success',
  metadata: metadata as Prisma.InputJsonValue, requestId: author.requestId,
  ipAddress: author.ipAddress ?? null, userAgent: author.userAgent ?? null,
})

const newLine = (text: string, agentId: string | null, author: RulesChangeAuthor): GuidanceLine => ({
  id: randomUUID(), text, agentId, updatedAt: new Date().toISOString(), updatedByUserId: author.userId,
})

/** Which list a guidance change is for: one member's, or every supervised member's of the team. */
export type GuidanceListTarget =
  | { kind: 'member'; target: MemberRulesTarget }
  | { kind: 'supervised'; team: Team }

const teamOf = (list: GuidanceListTarget): Team =>
  list.kind === 'member' ? { organizationId: list.target.organizationId, teamId: list.target.teamId } : list.team

const changeLines = async (
  prisma: PrismaClient, list: GuidanceListTarget, author: RulesChangeAuthor,
  action: { member: AuditAction; supervised: AuditAction },
  change: (lines: GuidanceLine[]) => { lines: GuidanceLine[]; line: GuidanceLine },
): Promise<GuidanceLine> => prisma.$transaction(async (tx) => {
  let changed: GuidanceLine | null = null
  const apply = (lines: GuidanceLine[]) => {
    const next = change(lines)
    changed = next.line
    return next.lines
  }
  if (list.kind === 'member') {
    await writeMemberAgentRules(tx, { ...list.target, updatedByUserId: author.userId },
      (current) => ({ ...current, guidance: apply(current.guidance) }))
  } else {
    await writeSupervisedMembersGuidance(tx, { ...list.team, updatedByUserId: author.userId }, apply)
  }
  const line = changed as GuidanceLine | null
  if (!line) throw new MemberRulesChangeRefusedError('line_not_found')
  await audit(tx, teamOf(list), author, list.kind === 'member' ? action.member : action.supervised,
    list.kind === 'member' ? { type: 'member_guidance', id: list.target.userId } : { type: 'team', id: list.team.teamId },
    { lineId: line.id, agentId: line.agentId })
  return line
})

/** Adds one line. The text is kept exactly as written. */
export const addGuidanceLine = async (
  prisma: PrismaClient, list: GuidanceListTarget, author: RulesChangeAuthor,
  input: { text: string; agentId?: string | null },
): Promise<GuidanceLine> => {
  await assertTeamAgents(prisma, teamOf(list), [input.agentId])
  return changeLines(prisma, list, author,
    { member: 'member.guidance.added', supervised: 'supervision.guidance.added' },
    (lines) => {
      if (lines.length >= GUIDANCE_MAX_LINES) throw new MemberRulesChangeRefusedError('too_many_lines')
      const line = newLine(input.text, input.agentId ?? null, author)
      return { lines: [...lines, line], line }
    })
}

export const updateGuidanceLine = async (
  prisma: PrismaClient, list: GuidanceListTarget, author: RulesChangeAuthor,
  lineId: string, input: { text?: string; agentId?: string | null },
): Promise<GuidanceLine> => {
  await assertTeamAgents(prisma, teamOf(list), [input.agentId])
  return changeLines(prisma, list, author,
    { member: 'member.guidance.updated', supervised: 'supervision.guidance.updated' },
    (lines) => {
      const current = lines.find((line) => line.id === lineId)
      if (!current) throw new MemberRulesChangeRefusedError('line_not_found')
      const line: GuidanceLine = {
        ...current,
        ...(input.text !== undefined ? { text: input.text } : {}),
        ...(input.agentId !== undefined ? { agentId: input.agentId } : {}),
        updatedAt: new Date().toISOString(), updatedByUserId: author.userId,
      }
      return { lines: lines.map((entry) => entry.id === lineId ? line : entry), line }
    })
}

export const removeGuidanceLine = async (
  prisma: PrismaClient, list: GuidanceListTarget, author: RulesChangeAuthor, lineId: string,
): Promise<GuidanceLine> => changeLines(prisma, list, author,
  { member: 'member.guidance.removed', supervised: 'supervision.guidance.removed' },
  (lines) => {
    const line = lines.find((entry) => entry.id === lineId)
    if (!line) throw new MemberRulesChangeRefusedError('line_not_found')
    return { lines: lines.filter((entry) => entry.id !== lineId), line }
  })

/** Sets or clears (`null`, always) when the member's agents answer. */
export const setMemberAgentHours = async (
  prisma: PrismaClient, target: MemberRulesTarget, author: RulesChangeAuthor, hours: AgentHours | null,
): Promise<AgentHours | null> => prisma.$transaction(async (tx) => {
  const { before, after } = await writeMemberAgentRules(tx, { ...target, updatedByUserId: author.userId },
    (current) => ({ ...current, hours }))
  await audit(tx, target, author, 'member.agent_hours.updated', { type: 'member_agent_hours', id: target.userId },
    { hours: after.hours, previous: before.hours })
  return after.hours
})

/** Sets the agents a supervised member may use; empty is every agent. */
export const setMemberAllowedAgents = async (
  prisma: PrismaClient, target: MemberRulesTarget, author: RulesChangeAuthor, agentIds: readonly string[],
): Promise<string[]> => {
  await assertTeamAgents(prisma, target, agentIds)
  return prisma.$transaction(async (tx) => {
    const { before, after } = await writeMemberAgentRules(tx, { ...target, updatedByUserId: author.userId },
      (current) => ({ ...current, allowedAgentIds: [...agentIds] }))
    await audit(tx, target, author, 'member.allowed_agents.updated',
      { type: 'member_allowed_agents', id: target.userId },
      { agentIds: after.allowedAgentIds, previous: before.allowedAgentIds })
    return after.allowedAgentIds
  })
}
