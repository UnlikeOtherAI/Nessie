import type { PrismaClient } from '@prisma/client'
import {
  ExecutorSessionCatalogQuerySchema, NativeSessionCatalogRowSchema,
  decodeKeysetCursor,
  type AuthorizedActionContext, type ExecutorSessionCatalog, type ExecutorSessionCatalogQuery,
  type NativeSessionSource,
} from '@nessie/schemas'
import { catalogSessionPages } from './executor-session-list.js'
import { EXECUTOR_ERROR_CODES, ExecutorError } from './executor-errors.js'
import { listT3Environments } from './t3-session/environments/directory.js'

const catalogRow = NativeSessionCatalogRowSchema.strip()

const cursorScope = (actor: AuthorizedActionContext, query: ExecutorSessionCatalogQuery, source: NativeSessionSource) =>
  [1, actor.actor.actorId, actor.tenant.organizationId, actor.tenant.teamId ?? null, query.executorId ?? null, source]

/** A cursor is routing state, never authority. Every page re-admits the reader. */
const readCursor = (
  actor: AuthorizedActionContext, query: ExecutorSessionCatalogQuery, source: NativeSessionSource,
) => {
  if (!query.cursor || query.pageSource !== source) return undefined
  try {
    const value: unknown = JSON.parse(Buffer.from(query.cursor, 'base64url').toString('utf8'))
    if (Array.isArray(value) && (value.length === 2 || (value.length === 3
      && Number.isSafeInteger(value[2]) && value[2] > 0)) && typeof value[1] === 'string'
      && JSON.stringify(value[0]) === JSON.stringify(cursorScope(actor, query, source))) {
      const boundary = decodeKeysetCursor(value[1])
      const ids = boundary?.id.split(':') ?? []
      if (ids.length === 2 && ids.every(id => NativeSessionCatalogRowSchema.shape.executorId.safeParse(id).success)) {
        return { cursor: value[1], preceding: value[2] as number | undefined }
      }
    }
  } catch { /* Invalid continuations fail closed, never restart page one silently. */ }
  throw new ExecutorError(EXECUTOR_ERROR_CODES.SCOPE_INVALID, 'The session cursor belongs to another catalog.')
}

/** Finite, read-only canonical operation shared by browser and tool callers.
 * Reads require current selected-team session entitlement; neither computer
 * administration nor the actor's ambient project narrows or widens the result.
 * Retrying a page has no mutation receipt and rechecks authority.
 * Unless `otherSessions` says so, only T3 Code is listed.
 */
export const listExecutorSessionCatalog = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, input: ExecutorSessionCatalogQuery, publicOrigin: string,
  options: { otherSessions: boolean },
): Promise<ExecutorSessionCatalog> => {
  const query = ExecutorSessionCatalogQuerySchema.parse(input)
  const sources: NativeSessionSource[] = !options.otherSessions ? [] : query.pageSource ? [query.pageSource]
    : query.source === 'all' ? ['codex', 'claude', 'terminal'] : query.source === 't3' ? [] : [query.source]
  const [pages, directory] = await Promise.all([
    catalogSessionPages(prisma, actor, query.executorId, sources.map(source => ({
      source, ...readCursor(actor, query, source),
    })), query.limit),
    !query.pageSource && (query.source === 'all' || query.source === 't3')
      ? listT3Environments(prisma, actor, publicOrigin, new Date(), query.executorId) : undefined,
  ])
  const sections: ExecutorSessionCatalog['sections'] = []
  if (directory) {
    sections.push({ source: 't3', availability: 'directory', environments: directory.environments
      .map(({ executorId, environmentId, label, availability }) =>
        ({ executorId, environmentId, label, availability })) })
  }
  for (const { source, page, preceding } of pages) {
    const next: unknown[] = [cursorScope(actor, query, source), page.meta.nextCursor]
    if (preceding !== undefined) next.push(preceding + page.data.length)
    sections.push({ source, availability: 'reported',
      rows: page.data.map(row => catalogRow.parse({ ...row, source })),
      nextCursor: page.meta.nextCursor ? Buffer.from(JSON.stringify(next)).toString('base64url') : null })
  }
  return { sections }
}
