import type { PrismaClient } from '@prisma/client'
import { OPERATION_RECEIPT_SCOPE } from '@nessie/db'
import { BUILTIN_TOOL_DEFINITIONS, BUILTIN_TOOL_IDS, CAPABILITY_GRANT_DEFINITIONS,
  CODING_SESSION_GRANT_DEFINITIONS } from '@nessie/runtime'
import type { RunContext } from './types.js'

const BUILTIN_TOOL_SCOPE_KEY = 'builtin'

// Builtin registry entries only change on deploy, so seeding them on every run
// is N pointless writes. Seed each organisation at most once per worker process
// (lazily on its first run) and read enabled entries on every run thereafter.
const seededBuiltinOrganizations = new Set<string>()

const seedBuiltinToolRegistry = async (
  prisma: PrismaClient,
  organizationId: string,
): Promise<void> => {
  if (seededBuiltinOrganizations.has(organizationId)) {
    return
  }

  // The capability grants (`project_operator`) are registered beside the
  // builtins so the grant verbs and the Tools page can name them by registry
  // id; the selection below still offers only callable builtins.
  await Promise.all(
    [...BUILTIN_TOOL_DEFINITIONS, ...CAPABILITY_GRANT_DEFINITIONS, ...CODING_SESSION_GRANT_DEFINITIONS].map((tool) =>
      prisma.toolRegistryEntry.upsert({
        where: {
          organizationId_scopeKey_toolId: {
            organizationId,
            scopeKey: BUILTIN_TOOL_SCOPE_KEY,
            toolId: tool.id,
          },
        },
        create: {
          builtin: true,
          description: tool.description,
          // Builtins ship with short one-line descriptions that double as the
          // human-readable summary required by spec §3.1.
          overview: tool.description,
          enabled: true,
          handlerKind: 'builtin',
          label: tool.label,
          organizationId,
          scopeKey: BUILTIN_TOOL_SCOPE_KEY,
          safe: tool.safe,
          toolId: tool.id,
        },
        update: {
          builtin: true,
          description: tool.description,
          handlerKind: 'builtin',
          label: tool.label,
          scopeKey: BUILTIN_TOOL_SCOPE_KEY,
          safe: tool.safe,
        },
      }),
    ),
  )

  seededBuiltinOrganizations.add(organizationId)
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

  const activeReceiptRows = await prisma.operationReceipt.findMany({
    where: {
      scopeKind: OPERATION_RECEIPT_SCOPE.TEMPORARY_CONTEXT_SESSION,
      scopeId: context.channel.organizationId,
      status: 'active',
    },
    select: { payload: true },
    orderBy: [{ createdAt: 'desc' }],
  })
  const parsedSessions = activeReceiptRows.flatMap((row) => {
    if (!row.payload || typeof row.payload !== 'object' || Array.isArray(row.payload)) return []
    const p = row.payload as Record<string, unknown>
    if (p.droppedAt) return []
    return [{
      agentId: typeof p.agentId === 'string' ? p.agentId : null,
      runId: typeof p.runId === 'string' ? p.runId : null,
      threadId: typeof p.threadId === 'string' ? p.threadId : null,
      toolIds: p.toolIds,
    }]
  })
  const runScopedSessions = parsedSessions.filter((s) => s.runId === context.run.id)
  const threadScopedSessions = parsedSessions.filter((s) => s.threadId === context.run.threadId)
  const agentScopedSessions = parsedSessions.filter((s) => s.agentId === context.agent.id)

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
