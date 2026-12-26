import type { Prisma, PrismaClient } from '@prisma/client'
import {
  AGENT_TOOL_POLICY_ERROR_CODES,
  AgentToolPolicyError,
  channelInTeamWhere,
  projectInTeamWhere,
} from '@nessie/team-admin'

type ScopeDb = PrismaClient | Prisma.TransactionClient

type RegistryInstanceScope = {
  audienceTeamId: string | null
  scopeId: string
  scopeType: string
}

/**
 * Ensures an MCP-backed registry entry belongs to the actor's selected team
 * (or the actor's own personal connector) before mutating agent tool policy.
 */
export const assertRegistryEntryInstanceInScope = async (
  prisma: ScopeDb,
  instance: RegistryInstanceScope | null,
  input: {
    actorTeamId?: string
    actorUserId?: string
    organizationId: string
  },
): Promise<void> => {
  if (!instance) return
  const notFound = () => new AgentToolPolicyError(
    AGENT_TOOL_POLICY_ERROR_CODES.TOOL_NOT_FOUND,
    'Tool registry entry not found.',
  )
  if (instance.scopeType === 'user') {
    if (input.actorUserId !== undefined && instance.scopeId !== input.actorUserId) {
      throw notFound()
    }
    return
  }
  if (!input.actorTeamId) return
  if (instance.scopeType === 'team') {
    if (instance.scopeId !== input.actorTeamId) throw notFound()
    return
  }
  if (instance.scopeType === 'custom') {
    if (instance.audienceTeamId !== input.actorTeamId) throw notFound()
    return
  }
  if (instance.scopeType === 'project') {
    const ok = await prisma.project.count({
      where: {
        id: instance.scopeId,
        organizationId: input.organizationId,
        deletedAt: null,
        ...projectInTeamWhere(input.actorTeamId, input.actorUserId ?? null),
      },
    })
    if (ok < 1) throw notFound()
    return
  }
  if (instance.scopeType === 'channel') {
    const ok = await prisma.channel.count({
      where: {
        id: instance.scopeId,
        organizationId: input.organizationId,
        deletedAt: null,
        ...channelInTeamWhere(input.actorTeamId, input.actorUserId ?? null),
      },
    })
    if (ok < 1) throw notFound()
  }
}
