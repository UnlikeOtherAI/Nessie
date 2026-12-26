import { teamKeys } from '../team/keys'
import type { Query, QueryClient } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import { ChannelDirectoryEntrySchema, ProjectDirectoryEntrySchema, isProjectOwnedChannelRecord,
  type DirectoryUpdatedEvent } from '@nessie/schemas'
import type { ApiClient, ChannelRecord, ProjectRecord, TeamRecord } from '../../lib/api-client'
import { isCurrentTeamContent, readTeamContentContext } from '../../lib/team-content-context'
import { channelKeys } from '../channels/keys'
import { refreshKnowledgeDirectory } from '../knowledge/directory-realtime'
import { projectKeys } from '../projects/keys'
import { settleDirectoryReads } from '../realtime/settle-reads'
import { finishDirectoryRecovery, scheduleDirectoryRecovery } from './recovery'

export const cacheDirectoryChannel = (cache: QueryClient, id: string, row: ChannelRecord | null): void => {
  cache.setQueryData<ChannelRecord[]>(channelKeys.all, (rows) => {
    if (!rows) return rows
    const listed = row && !row.archivedAt && !row.dashboardId && isProjectOwnedChannelRecord(row)
      && (row.visibility === 'public' || row.viewerIsMember)
    if (!listed) return rows.filter((item) => item.id !== id)
    return rows.some((item) => item.id === id)
      ? rows.map((item) => item.id === id ? row : item) : [...rows, row]
  })
  // A room that has just been archived or restored moves in or out of the archived list too.
  void cache.invalidateQueries({ queryKey: channelKeys.archived, exact: true })
  // Unlike the list, an open channel can show the archived state.
  cache.setQueryData(channelKeys.detail(id), row)
}

export const cacheDirectoryProject = (cache: QueryClient, id: string, row: ProjectRecord | null): void => {
  cache.setQueryData<ProjectRecord[]>(projectKeys.all, (rows) => {
    if (!rows) return rows
    if (!row) return rows.filter((item) => item.id !== id)
    return rows.some((item) => item.id === id)
      ? rows.map((item) => item.id === id ? row : item) : [...rows, row]
  })
  if (!row || row.teamId) cache.setQueryData<TeamRecord[]>(teamKeys.all, (teams) => teams?.map((team) => {
    const ids = (team.projectIds ?? [team.projectId]).filter((projectId) => projectId !== id)
    return { ...team, projectIds: row?.teamId === team.id ? [...ids, row.id] : ids }
  }))
  if (row) {
    cache.setQueryData<ChannelRecord[]>(channelKeys.all, (rows) => rows?.map((channel) =>
      channel.projectId === id ? { ...channel, projectName: row.name } : channel))
    cache.setQueriesData<ChannelRecord>({ queryKey: channelKeys.all,
      predicate: (query) => query.queryKey[1] === 'detail',
    }, (channel) => channel?.projectId === id ? { ...channel, projectName: row.name } : channel)
  }
  // Directory pages have server-side keyset and visibility filters. Only
  // mounted bounded pages refetch, never the menu's whole project collection.
  void cache.invalidateQueries({ queryKey: projectKeys.directory })
}

const pending = new WeakMap<QueryClient, Map<string, { event: object; dirty: boolean; promise: Promise<void> }>>()

/** Read precisely the changed row, through the existing viewer-specific endpoint. */
export const refreshDirectoryRecord = (
  cache: QueryClient, api: ApiClient, event: DirectoryUpdatedEvent,
): Promise<void> => {
  if (event.kind === 'knowledge-page' || event.kind === 'knowledge-space') {
    return refreshKnowledgeDirectory(cache, api, event)
  }
  if (event.kind !== 'channel' && event.kind !== 'project') return Promise.resolve()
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
        await settleDirectoryReads(cache, [
          { queryKey: event.kind === 'channel' ? channelKeys.all : projectKeys.all, exact: true },
          ...(event.kind === 'channel' ? [{ queryKey: channelKeys.detail(event.id), exact: true }]
            : [{ queryKey: teamKeys.all, exact: true }, { queryKey: channelKeys.all, exact: true },
              { queryKey: channelKeys.all, predicate: (query: Query) => query.queryKey[1] === 'detail' }]),
        ])
        if (!isCurrentTeamContent(content)) return
        if (event.kind === 'channel') {
          const row = await api.get(`/api/v1/messaging/channels/${event.id}`, ChannelDirectoryEntrySchema)
          if (!isCurrentTeamContent(content)) return
          cacheDirectoryChannel(cache, event.id, row.access === 'full' ? row.channel : null)
          if (row.access === 'limited') cache.setQueryData(channelKeys.detail(event.id), row)
        } else {
          const row = await api.get(`/api/v1/tasks/projects/${event.id}`, ProjectDirectoryEntrySchema)
          if (!isCurrentTeamContent(content)) return
          cacheDirectoryProject(cache, event.id, row.access === 'full' ? row.project : null)
        }
      } catch (error) {
        if (!isCurrentTeamContent(content)) return
        if (error instanceof ApiClientError && [403, 404].includes(error.status)) {
          if (event.kind === 'channel') cacheDirectoryChannel(cache, event.id, null)
          else cacheDirectoryProject(cache, event.id, null)
        } else throw error
      }
    } while (entry.dirty && isCurrentTeamContent(content))
  })().then(() => { finishDirectoryRecovery(cache, key) }, error => {
    if (event.kind === 'channel' && isCurrentTeamContent(content)) {
      scheduleDirectoryRecovery(cache, key,
        () => refreshDirectoryRecord(cache, api, entry.event as DirectoryUpdatedEvent), error)
    }
    throw error
  }).finally(() => { reads.delete(key) })
  reads.set(key, entry)
  return entry.promise
}
