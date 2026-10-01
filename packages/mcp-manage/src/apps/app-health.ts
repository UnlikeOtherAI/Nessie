import type { PrismaClient } from '@prisma/client'

/**
 * The only health fact the member-facing store reads: did the last probe reach
 * the app's server at all. Latency, failure counts, and probe errors are
 * owner-ops telemetry outside the member surface — a card shows an outcome,
 * never a diagnosis.
 */
export const loadUnreachableAppIds = async (
  prisma: PrismaClient,
  catalogEntryIds: readonly string[],
): Promise<Set<string>> => {
  if (catalogEntryIds.length === 0) return new Set()
  const rows = await prisma.mcpServerHealth.findMany({
    where: { catalogEntryId: { in: [...catalogEntryIds] }, reachable: false },
    select: { catalogEntryId: true },
  })
  return new Set(rows.map((row) => row.catalogEntryId))
}

/**
 * One capability-discovery outcome, in the shape the health table records.
 * Structurally satisfied by `AppCapabilityDiscovery`, so `persistAppCapabilities`
 * hands its result straight over without a mapping step to keep in sync.
 */
export type AppHealthSnapshot = {
  reachable: boolean
  initializationSuccessful: boolean
  latencyMs: number
  toolCount: number | null
  resourceCount: number | null
  promptCount: number | null
  error: string | null
}

/**
 * Record the last known health of an app's advertised endpoint.
 *
 * A failure persists one fixed code. Provider prose cannot enter a shared
 * health row, even when it echoes credentials or private response data.
 */
export const recordAppHealth = async (
  prisma: Pick<PrismaClient, 'mcpServerHealth'>,
  catalogEntryId: string,
  snapshot: AppHealthSnapshot,
  checkedAt: Date = new Date(),
): Promise<void> => {
  const row = {
    reachable: snapshot.reachable,
    initializationSuccessful: snapshot.initializationSuccessful,
    latencyMs: snapshot.latencyMs,
    toolCount: snapshot.toolCount,
    resourceCount: snapshot.resourceCount,
    promptCount: snapshot.promptCount,
    checkedAt,
    error: snapshot.error === null ? null : 'MCP_CAPABILITY_DISCOVERY_FAILED',
  }
  await prisma.mcpServerHealth.upsert({
    where: { catalogEntryId },
    create: { catalogEntryId, ...row },
    update: row,
  })
}
