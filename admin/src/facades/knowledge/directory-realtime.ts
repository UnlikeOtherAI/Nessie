import type { QueryClient, QueryFilters } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import { KnowledgeDirectoryPageSchema, KnowledgeDirectorySpaceSchema,
  type DirectoryUpdatedEvent } from '@nessie/schemas'
import type { ApiClient } from '../../lib/api-client'
import { isCurrentTeamContent, readTeamContentContext } from '../../lib/team-content-context'
import { settleDirectoryReads } from '../realtime/settle-reads'
import { knowledgeKeys } from './keys'
import { cacheKnowledgePage, cacheKnowledgeSpace, loadedKnowledgePages, sameKnowledgeVersion } from './directory-cache'
import type { KnowledgePageRecord } from './hooks'
import { finishDirectoryRecovery, scheduleDirectoryRecovery } from '../navigation-directory/recovery'

type KnowledgeEvent = Extract<DirectoryUpdatedEvent, { kind: 'knowledge-page' | 'knowledge-space' }>
const pending = new WeakMap<QueryClient, Map<string, { event: object; dirty: boolean; promise: Promise<void> }>>()
const recentlyArchived = new WeakMap<QueryClient, Map<string, number>>()
const ARCHIVED_ECHO_WINDOW_MS = 10_000

const archivedKey = (generation: string, id: string) => `${generation}:${id}`

const markRecentlyArchived = (cache: QueryClient, generation: string, ids: readonly string[]) => {
  let map = recentlyArchived.get(cache)
  if (!map) { map = new Map(); recentlyArchived.set(cache, map) }
  const expiresAt = Date.now() + ARCHIVED_ECHO_WINDOW_MS
  for (const id of ids) map.set(archivedKey(generation, id), expiresAt)
}

const isRecentlyArchived = (cache: QueryClient, generation: string, id: string): boolean => {
  const map = recentlyArchived.get(cache)
  if (!map) return false
  const key = archivedKey(generation, id)
  const expiresAt = map.get(key)
  if (expiresAt === undefined) return false
  if (expiresAt <= Date.now()) { map.delete(key); return false }
  return true
}

/**
 * Retire an archived page (and any loaded folder descendants) directly from the
 * client cache without issuing a guaranteed-404 `GET /directory/pages/:id`, and
 * absorb the immediate realtime echo from our own archive commit.
 */
export const retireArchivedKnowledgePage = async (
  cache: QueryClient, page: { id: string; spaceId: string },
): Promise<void> => {
  const content = readTeamContentContext()
  const descendants = loadedKnowledgePages(cache, page.spaceId, page.id)
  const targets = [page.id, ...descendants]
  markRecentlyArchived(cache, content.generation, targets)
  await Promise.all(targets.flatMap((id) => [
    cache.cancelQueries({ queryKey: knowledgeKeys.page(id), exact: true }),
    cache.cancelQueries({ queryKey: knowledgeKeys.itemAccess(id), exact: true }),
    cache.cancelQueries({ queryKey: knowledgeKeys.pageInfo(id), exact: true }),
    cache.cancelQueries({ queryKey: knowledgeKeys.packageRoutes(id), exact: true }),
  ]))
  if (!isCurrentTeamContent(content)) return
  for (const id of targets) cacheKnowledgePage(cache, id, null)
}

const spaceReads = (spaceId: string): QueryFilters[] => [
  { queryKey: knowledgeKeys.root }, { queryKey: knowledgeKeys.spaces },
  { queryKey: knowledgeKeys.pages(spaceId) }, { queryKey: knowledgeKeys.latestAll },
  { queryKey: knowledgeKeys.sharedWithMe }, { queryKey: knowledgeKeys.recentPagesAll },
  { queryKey: knowledgeKeys.pageAll, predicate: query => query.queryKey[2] === 'info' },
]

/** A successful archive is definitive for every page, unlike losing a space
 * membership, where a separately shared page can still be readable. */
export const retireArchivedKnowledgeSpace = async (cache: QueryClient, spaceId: string): Promise<void> => {
  const content = readTeamContentContext()
  markRecentlyArchived(cache, content.generation, [spaceId])
  await settleDirectoryReads(cache, spaceReads(spaceId))
  if (!isCurrentTeamContent(content)) return
  const ids = new Set(loadedKnowledgePages(cache, spaceId))
  await cache.cancelQueries({
    queryKey: knowledgeKeys.pageAll,
    predicate: query => typeof query.queryKey[1] === 'string' && ids.has(query.queryKey[1]),
  })
  if (!isCurrentTeamContent(content)) return
  cacheKnowledgeSpace(cache, spaceId, null)
  for (const id of ids) {
    if (cache.getQueryState(knowledgeKeys.pageDirectory(id))) cache.setQueryData(knowledgeKeys.pageDirectory(id), false)
    if (cache.getQueryState(knowledgeKeys.itemAccess(id))) cache.setQueryData(knowledgeKeys.itemAccess(id), null)
    if (cache.getQueryState(knowledgeKeys.page(id))) cache.setQueryData(knowledgeKeys.page(id), null)
  }
}

/** Every subscriber shares a single read; later writes during that read schedule one more. */
export const refreshKnowledgeDirectory = (cache: QueryClient, api: ApiClient, event: KnowledgeEvent): Promise<void> => {
  const content = readTeamContentContext()
  if (!content.key) return Promise.resolve()
  let reads = pending.get(cache)
  if (!reads) { reads = new Map(); pending.set(cache, reads) }
  const key = `${content.generation}:${event.kind}:${event.id}`
  const current = reads.get(key)
  if (current) {
    if (current.event !== event) { current.event = event; current.dirty = true }
    return current.promise
  }
  const entry = { event, dirty: false, promise: Promise.resolve() }
  entry.promise = (async () => {
    do {
      entry.dirty = false
      try {
        const spaceId = event.kind === 'knowledge-page' ? event.spaceId : event.id
        await settleDirectoryReads(cache, [
          ...spaceReads(spaceId),
          ...(event.kind === 'knowledge-page' ? [
            { queryKey: knowledgeKeys.page(event.id), exact: true },
            { queryKey: knowledgeKeys.itemAccess(event.id), exact: true },
            { queryKey: knowledgeKeys.pageInfo(event.id), exact: true },
            ...(event.previousSpaceId ? [{ queryKey: knowledgeKeys.pages(event.previousSpaceId) }] : []),
          ] : []),
        ])
        if (!isCurrentTeamContent(content) || isRecentlyArchived(cache, content.generation, spaceId)) return
        if (event.kind === 'knowledge-page') {
          if (isRecentlyArchived(cache, content.generation, event.id)) {
            cacheKnowledgePage(cache, event.id, null)
            continue
          }
          const routes = { queryKey: knowledgeKeys.packageRoutes(event.id), exact: true }
          // An in-flight index may predate this write or access change.
          await cache.cancelQueries(routes)
          if (!isCurrentTeamContent(content)) return
          void cache.invalidateQueries(routes)
          const row = await api.get(`/api/v1/knowledge/directory/pages/${event.id}`, KnowledgeDirectoryPageSchema)
          if (!isCurrentTeamContent(content) || isRecentlyArchived(cache, content.generation, spaceId)) return
          if (row.page.spaceId !== event.spaceId) {
            await settleDirectoryReads(cache, [{ queryKey: knowledgeKeys.pages(row.page.spaceId) }])
            if (!isCurrentTeamContent(content)) return
          }
          const previous = cache.getQueryData<KnowledgePageRecord | null>(knowledgeKeys.page(event.id))
          const contentChanged = previous && (
            !sameKnowledgeVersion(previous.latestVersion, row.page.latestVersion)
            || previous.publishedVersionId !== row.page.publishedVersionId
            || (previous.publishedReadOnly === true) !== (row.page.publishedReadOnly === true)
          )
          cacheKnowledgePage(cache, event.id, row)
          if (contentChanged) {
            await Promise.all([
              cache.invalidateQueries({ queryKey: knowledgeKeys.page(event.id), exact: true }),
              cache.invalidateQueries({ queryKey: knowledgeKeys.versions(event.id), exact: true }),
            ])
          }
          // Restored access needs the exact mounted view, whose body/info was retired.
          for (const queryKey of [knowledgeKeys.page(event.id), knowledgeKeys.pageInfo(event.id)]) {
            if (cache.getQueryData(queryKey) === null) await cache.invalidateQueries({ queryKey, exact: true })
          }
        } else {
          const row = await api.get(`/api/v1/knowledge/directory/spaces/${event.id}`, KnowledgeDirectorySpaceSchema)
          if (!isCurrentTeamContent(content) || isRecentlyArchived(cache, content.generation, spaceId)) return
          cacheKnowledgeSpace(cache, event.id, row)
        }
      } catch (error) {
        if (!isCurrentTeamContent(content)) return
        if (error instanceof ApiClientError && [403,404].includes(error.status)) {
          const pages = loadedKnowledgePages(cache, event.kind === 'knowledge-page' ? event.spaceId : event.id,
            event.kind === 'knowledge-page' ? event.id : undefined)
          if (event.kind === 'knowledge-page') cacheKnowledgePage(cache, event.id, null)
          else cacheKnowledgeSpace(cache, event.id, null, true)
          // A separate page grant can outlive the space/folder grant. Only an exact page refusal retires its body.
          for (const id of pages) {
            await refreshKnowledgeDirectory(cache, api, {
              kind: 'knowledge-page', id, spaceId: event.kind === 'knowledge-page' ? event.spaceId : event.id,
            })
            if (!isCurrentTeamContent(content)) return
          }
        } else throw error
      }
    } while (entry.dirty && isCurrentTeamContent(content))
  })().then(() => { finishDirectoryRecovery(cache, key) }, error => {
    if (isCurrentTeamContent(content)) {
      scheduleDirectoryRecovery(cache, key,
        () => refreshKnowledgeDirectory(cache, api, entry.event as KnowledgeEvent), error)
    }
    throw error
  }).finally(() => reads.delete(key))
  reads.set(key, entry)
  return entry.promise
}
