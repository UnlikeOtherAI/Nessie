import type { PrismaClient } from '@prisma/client'
import { BUILTIN_TOOL_DEFINITIONS, BUILTIN_TOOL_IDS, CAPABILITY_GRANT_DEFINITIONS, freshTeamAuthority } from '@nessie/runtime'
import { TeamScopeError } from '@nessie/db'
import { ensureBuiltinToolRegistered } from '@nessie/team-admin'
import type { RunContext } from './types.js'

// This cache records installation work only, after original admission is refreshed.
const seededBuiltinTeams = new Set<string>()

const seedBuiltinToolRegistry = async (prisma: PrismaClient, organizationId: string): Promise<void> => {
  const original = (await freshTeamAuthority()).scope
  if (original.organizationId !== organizationId) throw new TeamScopeError()
  const key = JSON.stringify([organizationId, original.teamId])
  if (seededBuiltinTeams.has(key)) return
  await Promise.all([...BUILTIN_TOOL_DEFINITIONS, ...CAPABILITY_GRANT_DEFINITIONS]
    .map((tool) => ensureBuiltinToolRegistered(prisma, organizationId, tool.id)))
  await freshTeamAuthority()
  seededBuiltinTeams.add(key)
}

export const loadToolSelection = async (
  prisma: PrismaClient,
  context: RunContext,
): Promise<{ allowedBuiltinIds: Set<string>; selectedOperationIds: Set<string> | null }> => {
  await seedBuiltinToolRegistry(prisma, context.channel.organizationId)

  const enabledRegistryEntries = await prisma.toolRegistryEntry.findMany({
    where: {
      builtin: true,
      enabled: true,
      organizationId: context.channel.organizationId,
    },
    select: { toolId: true },
  })

  const enabledToolIds = new Set(
    enabledRegistryEntries
      .map((entry) => entry.toolId)
      .filter((toolId) => BUILTIN_TOOL_IDS.has(toolId)),
  )

  const [runScopedSessions, threadScopedSessions, agentScopedSessions] = await Promise.all([
    prisma.temporaryContextSession.findMany({
      where: {
        organizationId: context.channel.organizationId,
        droppedAt: null,
        runId: context.run.id,
      },
      select: { toolIds: true },
      orderBy: [{ createdAt: 'desc' }],
    }),
    prisma.temporaryContextSession.findMany({
      where: {
        organizationId: context.channel.organizationId,
        droppedAt: null,
        threadId: context.run.threadId,
      },
      select: { toolIds: true },
      orderBy: [{ createdAt: 'desc' }],
    }),
    prisma.temporaryContextSession.findMany({
      where: {
        organizationId: context.channel.organizationId,
        droppedAt: null,
        agentId: context.agent.id,
      },
      select: { toolIds: true },
      orderBy: [{ createdAt: 'desc' }],
    }),
  ])

  const activeSessions =
    runScopedSessions.length > 0
      ? runScopedSessions
      : threadScopedSessions.length > 0
        ? threadScopedSessions
        : agentScopedSessions

  const sessionToolIds = new Set<string>()
  for (const session of activeSessions) {
    if (!Array.isArray(session.toolIds)) {
      continue
    }
    for (const value of session.toolIds) {
      if (typeof value === 'string') {
        sessionToolIds.add(value)
      }
    }
  }

  // A nonempty temporary session is an explicit catalog selection across all
  // provider families. The builtin registry remains an independent ceiling.
  if (sessionToolIds.size === 0) {
    return { allowedBuiltinIds: enabledToolIds, selectedOperationIds: null }
  }

  return { allowedBuiltinIds: new Set([...enabledToolIds].filter((toolId) => sessionToolIds.has(toolId))),
    selectedOperationIds: sessionToolIds }
}
