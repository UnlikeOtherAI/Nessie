import { captureApiFault } from '../lib/api-faults.js'
import { Prisma, type PrismaClient } from '@prisma/client'
import { writeAuditEntry, writeAuditEntryInTransaction } from '@nessie/db'
import { isSecretKey } from '@nessie/mcp-manage'
import { buildPage, decodeKeysetCursor, resolvePageLimit, type PaginationDirection } from '@nessie/schemas'
import type { AuthorizedActionContext, AuditAction, AuditOutcome } from '@nessie/schemas'
import { productOfCaller } from './product-delegation/caller.js'
import { auditLogProjectionWhere, isAuditUuid, readAuditLogProjection, type AuditLogFilters,
  type AuditLogRow } from './audit-log-projection.js'

/**
 * Keys the instance's shared "secret-shaped key" predicate does not name, but
 * the audit chain still refuses. A domain-verification challenge is published
 * in DNS, so it is not a secret in the connector sense — but it is the proof an
 * organisation controls a domain, so it never enters the audit chain.
 */
const AUDIT_ONLY_SECRET_KEYS = new Set(['challenge'])

const isAuditSecretKey = (key: string): boolean =>
  AUDIT_ONLY_SECRET_KEYS.has(key) || isSecretKey(key)

const redactValue = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(redactValue)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, entryValue]) =>
        isAuditSecretKey(key) ? [key, '[REDACTED]'] : [key, redactValue(entryValue)],
      ),
    )
  }
  return value
}

/**
 * Audit metadata is redacted against the same key predicate as an MCP catalog
 * response, and recurses into arrays.
 *
 * It used to match a hand-listed set of exact names and skip array values
 * entirely, which made the guard on *audit output* — the one
 * `docs/architecture.md` names first — the weakest of the instance's four
 * redactors: `clientSecret`, `webhookSecret` and `apiToken` all passed it, and
 * an array of credential objects passed unexamined. Every value is replaced,
 * not just strings: a secret handed in as a nested object is still a secret.
 */
export const redactMetadata = (
  metadata: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined => {
  if (!metadata) return undefined
  return redactValue(metadata) as Record<string, unknown>
}

export type AuditEmitInput = {
  actorContext: AuthorizedActionContext
  action: AuditAction
  resourceType: string
  resourceId?: string
  outcome: AuditOutcome
  reason?: string
  metadata?: Record<string, unknown>
  ipAddress?: string
  userAgent?: string
}

/**
 * Which program did this, when it was not the person themselves. A paired MCP credential and another
 * product both act as their person, so `actorId` alone cannot say so. Stamped here rather than per
 * tool: a marker every caller has to remember is a marker the next tool forgets, which is exactly how
 * board writes ended up unattributable while document writes were not.
 */
const programMarker = (callerId: string | undefined): Record<string, string> => {
  if (!callerId) return {}
  const product = productOfCaller(callerId)
  return product
    ? { product, via: 'product_delegation' }
    : { agentCredentialId: callerId, via: 'mcp_agent_credential' }
}

const auditEntryFor = (input: AuditEmitInput): Parameters<typeof writeAuditEntry>[1] => ({
  organizationId: input.actorContext.tenant.organizationId,
  projectId: input.actorContext.tenant.projectId ?? null,
  teamId: input.actorContext.tenant.teamId ?? null,
  channelId: input.actorContext.actionContext.channelId ?? null,
  actorType: input.actorContext.actor.actorType as 'user' | 'agent' | 'service' | 'system',
  actorId: input.actorContext.actor.actorId,
  action: input.action,
  resourceType: input.resourceType,
  resourceId: input.resourceId ?? null,
  outcome: input.outcome,
  reason: input.reason ?? null,
  metadata: (redactMetadata(
    input.actorContext.actionContext.agentCredentialId
      ? { ...input.metadata, ...programMarker(input.actorContext.actionContext.agentCredentialId) }
      : input.metadata,
  ) as Prisma.InputJsonValue | undefined) ?? null,
  requestId: input.actorContext.actionContext.requestId,
  ipAddress: input.ipAddress ?? null,
  userAgent: input.userAgent ?? null,
})

/**
 * The record a change may not commit without: it is written inside the
 * change's own transaction, and a failure to write it throws, so both are kept
 * or neither is.
 */
export const recordAuditEventInTransaction = async (
  tx: Prisma.TransactionClient,
  input: AuditEmitInput,
): Promise<void> => writeAuditEntryInTransaction(tx, auditEntryFor(input))

export const emitAuditEvent = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  input: AuditEmitInput,
): Promise<void> => {
  try {
    const entry = auditEntryFor(input)
    if ('$transaction' in prisma) await writeAuditEntry(prisma, entry)
    else await writeAuditEntryInTransaction(prisma, entry)
  } catch (error) {
    // Audit emission must never roll back the primary mutation.
    captureApiFault(error, 'audit', 'audit_write_failed')
    console.error('[audit] Failed to emit audit event:', input.action, input.resourceType)
  }
}

export type AuditLogQuery = AuditLogFilters & {
  cursor?: string
  direction?: PaginationDirection
  limit?: number
}

export const listAuditLogs = async (
  prisma: PrismaClient,
  query: AuditLogQuery,
) => {
  const limit = resolvePageLimit(query.limit)
  const where = auditLogProjectionWhere(query)
  const cursor = decodeKeysetCursor(query.cursor)
  const parsed = cursor && isAuditUuid(cursor.id) ? cursor : null
  const [counts, entries] = await prisma.$transaction(tx => Promise.all([
    tx.$queryRaw<Array<{ count: bigint }>>`SELECT COUNT(*) AS count FROM audit_logs a WHERE ${where}`,
    readAuditLogProjection(tx, where, limit + 1, parsed, query.direction),
  ]), { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })

  const page = buildPage({
    direction: query.direction,
    hasCursor: Boolean(parsed),
    limit,
    rows: entries,
    total: Number(counts[0]?.count ?? 0),
  })

  return {
    data: page.data.map(toAuditLogRecord),
    meta: page.meta,
  }
}

/**
 * One entry as every reader serves it — the list, the entry, the export. The
 * chain columns stay out: they are the verifier's, and `GET /verify` answers
 * whether they hold.
 */
export const toAuditLogRecord = (entry: AuditLogRow) => ({
  id: entry.id,
  organizationId: entry.organizationId,
  projectId: entry.projectId,
  teamId: entry.teamId,
  channelId: entry.channelId,
  actorType: entry.actorType,
  actorId: entry.actorId,
  action: entry.action,
  resourceType: entry.resourceType,
  resourceId: entry.resourceId,
  outcome: entry.outcome,
  reason: entry.reason,
  metadata: redactValue(entry.metadata) as Record<string, unknown> | null,
  requestId: entry.requestId,
  ipAddress: entry.ipAddress,
  userAgent: entry.userAgent,
  createdAt: entry.createdAt.toISOString(),
})

export type AuditLogRecord = ReturnType<typeof toAuditLogRecord>

export const getAuditLogEntry = async (
  prisma: PrismaClient,
  entryId: string,
  organizationId: string,
  selectedTeamId: string,
) => {
  if (!isAuditUuid(entryId)) return null
  const where = auditLogProjectionWhere({ organizationId, selectedTeamId })
  const [entry] = await readAuditLogProjection(prisma, Prisma.sql`${where} AND a.id = ${entryId}::uuid`, 1)
  return entry ? toAuditLogRecord(entry) : null
}

export const getAuditLogSummary = async (
  prisma: PrismaClient,
  organizationId: string,
  groupBy: 'action' | 'actorId' | 'resourceType' | 'outcome',
  from: Date | undefined,
  to: Date | undefined,
  selectedTeamId: string,
) => {
  const columns = {
    action: Prisma.sql`a.action`,
    actorId: Prisma.sql`a.actor_id`,
    resourceType: Prisma.sql`a.resource_type`,
    outcome: Prisma.sql`a.outcome`,
  }
  const column = columns[groupBy] ?? columns.action
  const where = auditLogProjectionWhere({ organizationId, selectedTeamId, from, to })
  const result = await prisma.$queryRaw<Array<{ key: string; count: bigint }>>`
    SELECT (${column})::text AS key, COUNT(*) AS count FROM audit_logs a WHERE ${where}
    GROUP BY ${column} ORDER BY count DESC
  `

  return {
    groupBy,
    entries: result.map((row) => ({
      key: row.key,
      count: Number(row.count),
    })),
  }
}
