import type { PrismaClient } from '@prisma/client'
import {
  ExecutorSessionCatalogQuerySchema, NativeSessionCatalogRowSchema,
  decodeKeysetCursor,
  type AuthorizedActionContext, type ExecutorSessionCatalog, type ExecutorSessionCatalogQuery,
  type NativeSessionSource,
} from '@nessie/schemas'
import { listExecutorHostSessions } from './executor-session-shares.js'
import { sessionAccessWhere } from './executor-session-access.js'
import { EXECUTOR_ERROR_CODES, ExecutorError } from './executor-errors.js'

const cursorScope = (actor: AuthorizedActionContext, query: ExecutorSessionCatalogQuery, source: NativeSessionSource) =>
  [1, actor.actor.actorId, actor.tenant.organizationId, actor.tenant.teamId ?? null, query.executorId ?? null, source]

/** A cursor is routing state, never authority. Every page re-admits the reader. */
const readCursor = (
  actor: AuthorizedActionContext, query: ExecutorSessionCatalogQuery, source: NativeSessionSource,
) => {
  if (!query.cursor || query.pageSource !== source) return undefined
  try {
    const value: unknown = JSON.parse(Buffer.from(query.cursor, 'base64url').toString('utf8'))
    if (Array.isArray(value) && value.length === 2 && typeof value[1] === 'string'
      && JSON.stringify(value[0]) === JSON.stringify(cursorScope(actor, query, source))) {
      const boundary = decodeKeysetCursor(value[1])
      const ids = boundary?.id.split(':') ?? []
      if (ids.length === 2 && ids.every(id => NativeSessionCatalogRowSchema.shape.executorId.safeParse(id).success)) {
        return value[1]
      }
    }
  } catch { /* Invalid continuations fail closed, never restart page one silently. */ }
  throw new ExecutorError(EXECUTOR_ERROR_CODES.SCOPE_INVALID, 'The session cursor belongs to another catalog.')
}

/** Finite, read-only canonical operation shared by browser and tool callers.
 * Reads require current selected-team session entitlement; neither computer
 * administration nor the actor's ambient project narrows or widens the result.
 * Retrying a page has no mutation receipt and rechecks authority.
 */
export const listExecutorSessionCatalog = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, input: ExecutorSessionCatalogQuery,
): Promise<ExecutorSessionCatalog> => {
  const query = ExecutorSessionCatalogQuerySchema.parse(input)
  // Even an unavailable-only read follows the canonical human admission path.
  await sessionAccessWhere(prisma, actor)
  const sections: ExecutorSessionCatalog['sections'] = []
  if (!query.pageSource && (query.source === 'all' || query.source === 't3')) {
    sections.push({ source: 't3', availability: 'unavailable', reason: 'required_retained_read_producers' })
  }
  const sources: NativeSessionSource[] = query.pageSource ? [query.pageSource]
    : query.source === 'all' ? ['codex', 'claude', 'terminal'] : query.source === 't3' ? [] : [query.source]
  for (const source of sources) {
    const page = await listExecutorHostSessions(prisma, actor, query.executorId, {
      limit: query.limit, cursor: readCursor(actor, query, source),
    }, source)
    sections.push({ source, availability: 'reported',
      rows: page.data.map(row => NativeSessionCatalogRowSchema.strip().parse({ ...row, source })),
      nextCursor: page.meta.nextCursor
      ? Buffer.from(JSON.stringify([cursorScope(actor, query, source), page.meta.nextCursor])).toString('base64url') : null })
  }
  return { sections }
}
