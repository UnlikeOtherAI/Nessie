import { createHash } from 'node:crypto'
import { z } from 'zod'
import * as DateTime from 'effect/DateTime'
import type { AuthorizedActionContext, T3SessionList, T3ThreadOrganizeState } from '@nessie/schemas'
import { encodeExecutorT3LaneReply } from '@nessie/schemas/t3-session'
import { T3_CATALOG_PAGE_BRIDGE_MAX_BYTES, T3CatalogQuerySchema, decodeT3CatalogReply,
  t3CatalogThreads, t3CatalogSequence,
  type T3CatalogPage, type T3CatalogQuery, type T3CatalogResult } from '@nessie/schemas/t3-session/catalog'
import { consumeT3ActorReference } from './authorization/actor-operation-authority.js'
import { readT3CatalogPageInTransaction } from './source-index/publication-read.js'
import { openT3CatalogReader, type T3CatalogRead } from './broker/catalog-reader.js'
import type { T3CodingSessionToolGatewayServices } from './broker/tool-gateway.js'
import { requireT3 } from './broker/validation.js'
import { readT3Environment } from './environments/directory.js'
import { readT3SessionLists } from '../t3-local-sessions.js'

const CursorSchema = z.object({
  scope: z.string(), publicationId: z.string().uuid(), captureGeneration: z.string(),
  fence: z.string().length(64), snapshotSequence: z.number().int().nonnegative(),
  before: z.object({ settledAt: z.string(), threadId: z.string().optional() }).strict().optional(),
  offset: z.number().int().positive().safe().optional(),
}).strict()
const cursorScope = (actor: AuthorizedActionContext, query: T3CatalogQuery) => JSON.stringify([
  actor.actor.actorType, actor.actor.actorId, actor.tenant.organizationId, actor.tenant.teamId,
  actor.actionContext.agentCredentialId ?? null, query.executorId, query.environmentId, query.view,
  ...(query.view === 'family' ? [query.threadId] : []),
])
const readCursor = (actor: AuthorizedActionContext, query: T3CatalogQuery) => {
  if (!query.cursor) return undefined
  try {
    const cursor = CursorSchema.parse(JSON.parse(Buffer.from(query.cursor, 'base64url').toString('utf8')))
    requireT3(cursor.scope === cursorScope(actor, query), 'T3_CATALOG_STALE')
    requireT3(query.view === 'active' ? cursor.before !== undefined && cursor.offset === undefined
      : cursor.offset !== undefined && cursor.before === undefined, 'T3_CATALOG_STALE')
    return cursor
  } catch { requireT3(false, 'T3_CATALOG_STALE') }
}
const status = (error: unknown): Exclude<T3CatalogResult, { state: 'available' }> => {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined
  if (code === 'T3_ENVIRONMENT_SCOPE_DENIED' || code === 'SCOPE_ENTITLEMENT_DENIED'
    || code === 'T3_ENVIRONMENT_NOT_FOUND') return { state: 'denied' }
  if (code === 'T3_ENVIRONMENT_OFFLINE' || code === 'T3_RUNTIME_OFFLINE'
    || code === 'T3_TRANSPORT_OFFLINE') return { state: 'offline' }
  if (code === 'T3_CATALOG_STALE' || code === 'T3_ENVIRONMENT_AUTHORITY_CHANGED'
    || code === 'T3_DELIVERY_FENCED' || code === 'T3_CATALOG_INCOMPLETE'
    || code === 'T3_ENVIRONMENT_SOURCE_CONFLICT' || code === 'T3_TRANSPORT_STALE_GENERATION'
    || code === 'T3_TRANSPORT_STALE_EPOCH') return { state: 'stale' }
  return { state: 'unavailable' }
}

/** The retained source supplies lifecycle state. Only the owner feed supplies groups. */
export function t3CatalogOrganizeState(threads: ReturnType<typeof t3CatalogThreads>, environmentId: string,
  ownerSnapshot: T3SessionList['snapshot'] | undefined, now = Date.now()) {
  const groups = new Map(ownerSnapshot?.environmentId === environmentId
    ? ownerSnapshot.rows.map(row => [row.id, row.group] as const) : [])
  return new Map<string, T3ThreadOrganizeState>(threads.map(row => [String(row.id), {
    archived: row.archivedAt != null,
    archivedAt: row.archivedAt ? DateTime.formatIso(row.archivedAt) : null,
    settled: row.settledOverride === 'settled' || row.settledAt != null,
    settledAt: row.settledAt ? DateTime.formatIso(row.settledAt) : null,
    pinned: Boolean(row.pinnedAt),
    pinnedAt: row.pinnedAt ? DateTime.formatIso(row.pinnedAt) : null,
    snoozed: Boolean(row.snoozedUntil && DateTime.toEpochMillis(row.snoozedUntil) > now),
    snoozedUntil: row.snoozedUntil ? DateTime.formatIso(row.snoozedUntil) : null,
    group: groups.get(String(row.id)),
  }]))
}

/** Human UI and explicitly granted tool ingress use distinct canonical actors.
 * Metadata only joins original IDs to Watch UUIDs after real read admission.
 */
export const readExecutorT3Catalog = (deps: T3CodingSessionToolGatewayServices,
  actor: AuthorizedActionContext, input: T3CatalogQuery, signal: AbortSignal) =>
  readCatalog(deps, actor, input, signal, 'gateway')
export const readExecutorT3CatalogForTool = (deps: T3CodingSessionToolGatewayServices,
  actor: AuthorizedActionContext, input: T3CatalogQuery, signal: AbortSignal) =>
  readCatalog(deps, actor, input, signal, 'mcp')

async function readCatalog(deps: T3CodingSessionToolGatewayServices, actor: AuthorizedActionContext,
  input: T3CatalogQuery, caller: AbortSignal, entrypoint: 'gateway' | 'mcp'): Promise<T3CatalogResult> {
  const query = T3CatalogQuerySchema.parse(input)
  const signal = AbortSignal.any([caller, AbortSignal.timeout(30_000)])
  try {
    const cursor = readCursor(actor, query)
    const route = await deps.prisma.executorT3Environment.findUnique({ where: {
      executorId_environmentId: { executorId: query.executorId, environmentId: query.environmentId },
    }, select: { routeKey: true } })
    requireT3(route, 'T3_ENVIRONMENT_NOT_FOUND')
    const environment = await readT3Environment(deps.prisma, actor, deps.publicOrigin, route.routeKey)
    if (environment.availability === 'offline') return { state: 'offline' }
    const operation: T3CatalogRead = { executorId: query.executorId, environmentId: query.environmentId,
      method: query.view === 'archive' ? 'orchestration.getArchivedShellSnapshot'
        : query.view === 'family' ? 'orchestration.getThreadFamily'
        : cursor ? 'orchestration.getOlderSettledThreads' : 'orchestration.shellSnapshot',
      input: query.view === 'family' ? { threadId: query.threadId }
        : cursor?.before ? { before: cursor.before, limit: 50 } : {} }
    const reader = await openT3CatalogReader(deps, actor, operation, signal, entrypoint)
    try {
      const initial = reader.origin.source.admissions[0]!
      requireT3(initial.scope.kind === 'environment', 'T3_ENVIRONMENT_SCOPE_DENIED')
      const source = { executorId: initial.executorId, environmentId: initial.environmentId,
        physicalRootKey: initial.sourceGrant.physicalRootKey, selectionKey: initial.sourceGrant.selectionKey }
      // Locked canonical read admission surrounds both metadata observations.
      const publication = async () => {
        const current = await reader.current()
        return deps.prisma.$transaction(async tx => {
          await consumeT3ActorReference(tx, current.reference, { actor: current.actor, human: current.source.actor })
          return readT3CatalogPageInTransaction(tx, { ...source, limit: 1 })
        })
      }
      const before = await publication()
      requireT3(before.state === 'current' && before.captureGeneration === initial.sourceGrant.captureGeneration,
        'T3_CATALOG_STALE')
      if (cursor) requireT3(cursor.publicationId === before.publicationId
        && cursor.captureGeneration === before.captureGeneration, 'T3_CATALOG_STALE')
      const reply = decodeT3CatalogReply(encodeExecutorT3LaneReply(await reader.read()))
      const sequence = t3CatalogSequence(reply)
      const fence = createHash('sha256').update(JSON.stringify([initial.sourceBinding,
        initial.authorizationRevision, initial.connectionEpoch, reply.runtimeGeneration,
        before.publicationId, before.sourceHighWater, before.selectionKey])).digest('hex')
      if (cursor) requireT3(cursor.fence === fence && cursor.snapshotSequence === sequence, 'T3_CATALOG_STALE')
      const originalThreads = t3CatalogThreads(reply)
      const offset = cursor?.offset ?? 0
      const paged = reply.kind === 'result' && reply.method !== 'orchestration.getOlderSettledThreads'
      requireT3(offset === 0 || offset < originalThreads.length, 'T3_CATALOG_STALE')
      const threads = paged ? originalThreads.slice(offset, offset + 50) : originalThreads
      const [live] = await readT3SessionLists(deps.prisma, deps.encryptionKeyRing, actor, query.executorId)
      const organization = t3CatalogOrganizeState(threads, query.environmentId, live?.snapshot)
      const ids = [...organization.keys()]
      const current = await reader.current()
      const identities = await deps.prisma.$transaction(async tx => {
        await consumeT3ActorReference(tx, current.reference, { actor: current.actor, human: current.source.actor })
        const after = await readT3CatalogPageInTransaction(tx, { ...source, limit: 1 })
        requireT3(after.state === 'current' && after.publicationId === before.publicationId
          && after.captureGeneration === before.captureGeneration && after.sourceHighWater === before.sourceHighWater,
        'T3_CATALOG_STALE')
        const result: { threadId: string; sessionId: string; organize?: T3ThreadOrganizeState }[] = []
        // Bounded SQL batches, not a catalog limit. Every original row must map.
        for (let index = 0; index < ids.length; index += 100) {
          const batch = ids.slice(index, index + 100)
          const entries = await tx.executorT3CatalogEntry.findMany({ where: {
            publicationId: before.publicationId, threadId: { in: batch },
            source: { executorId: source.executorId, environmentId: source.environmentId,
              physicalRootKey: source.physicalRootKey, captureGeneration: before.captureGeneration,
              sourceState: { not: 'deleted' } },
          }, select: { threadId: true, source: { select: { sessionId: true } } } })
          requireT3(entries.length === batch.length, 'T3_CATALOG_INCOMPLETE')
          result.push(...entries.map(row => ({ threadId: row.threadId, sessionId: row.source.sessionId,
            organize: organization.get(row.threadId) })))
        }
        await consumeT3ActorReference(tx, current.reference, { actor: current.actor, human: current.source.actor })
        return result
      })
      let next: { settledAt: string; threadId?: string } | undefined
      if (reply.kind === 'http-result' && reply.body.olderSettled?.counts.some(row => row.count > 0)) {
        next = { settledAt: reply.body.olderSettled.before }
      } else if (reply.kind === 'result' && reply.method === 'orchestration.getOlderSettledThreads'
        && reply.result.threads.length === 50) {
        const last = reply.result.threads.at(-1)!
        requireT3(last.settledAt !== null, 'T3_CATALOG_INCOMPLETE')
        // The original payload uses an ISO cursor; the original shell retains DateTime.
        next = { settledAt: DateTime.formatIso(last.settledAt), threadId: last.id }
      }
      signal.throwIfAborted()
      const encodeCursor = (position: Pick<z.infer<typeof CursorSchema>, 'before' | 'offset'>) =>
        Buffer.from(JSON.stringify({
          scope: cursorScope(actor, query), publicationId: before.publicationId,
          captureGeneration: before.captureGeneration, fence, snapshotSequence: sequence, ...position,
        })).toString('base64url')
      const page: Omit<T3CatalogPage, 'reply'> = { state: 'available', executorId: query.executorId,
        environmentId: query.environmentId, publicationId: before.publicationId,
        captureGeneration: before.captureGeneration, selectionKey: before.selectionKey,
        fence, snapshotSequence: sequence, identities,
        nextCursor: next ? encodeCursor({ before: next }) : null }
      if (reply.kind !== 'result' || reply.method === 'orchestration.getOlderSettledThreads') {
        return { ...page, reply: encodeExecutorT3LaneReply(reply) }
      }

      // Size pages for the smaller WebMCP bridge as well as the server tool.
      // Retain the exact source ordering and project metadata for rows on each page.
      const mapped = new Map(identities.map(identity => [identity.threadId, identity]))
      const projects = reply.method === 'orchestration.getArchivedShellSnapshot'
        ? new Map(reply.result.projects.map(project => [project.id, project])) : undefined
      for (let count = threads.length; ; count = Math.ceil(count / 2)) {
        const rows = threads.slice(0, count)
        const boundedReply = reply.method === 'orchestration.getArchivedShellSnapshot'
          ? { ...reply, result: { ...reply.result, threads: rows,
            projects: [...new Set(rows.map(row => row.projectId))].flatMap(id => {
              const project = projects?.get(id)
              return project ? [project] : []
            }) } }
          : { ...reply, result: { ...reply.result, threads: rows } }
        const bounded: T3CatalogPage = { ...page, reply: encodeExecutorT3LaneReply(boundedReply),
          identities: rows.map(row => mapped.get(row.id)!),
          nextCursor: offset + count < originalThreads.length ? encodeCursor({ offset: offset + count }) : null }
        if (Buffer.byteLength(JSON.stringify(bounded), 'utf8') <= T3_CATALOG_PAGE_BRIDGE_MAX_BYTES) return bounded
        if (count <= 1) return { state: 'unavailable' }
      }
    } finally { await reader.close() }
  } catch (error) { caller.throwIfAborted(); return status(error) }
}
