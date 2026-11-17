import { cachePersonReferences, personReferenceReadFilters } from './person-reference-cache'
import type { QueryClient } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import { UserRecordSchema, type DirectoryUpdatedEvent } from '@nessie/schemas'
import type { ApiClient, ThreadMessageRecord, UserRecord } from '../../lib/api-client'
import { isCurrentTeamContent, readTeamContentContext } from '../../lib/team-content-context'
import type { ThreadMessagePages } from '../threads/queries'
import { settleDirectoryReads } from '../realtime/settle-reads'
import { peopleKeys, userKeys } from './keys'

type PersonEvent = Extract<DirectoryUpdatedEvent, { kind: 'person' }>
type PersonRead = { dirty: boolean; promise: Promise<UserRecord | null | undefined> }
const pending = new WeakMap<QueryClient, Map<string, PersonRead>>()

export const cachePersonRecord = (
  cache: QueryClient, subject: string, row: UserRecord | null, teamId?: string,
): void => {
  const previous = (cache.getQueryData<UserRecord[]>(userKeys.all)
    ?? cache.getQueryData<UserRecord[]>(userKeys.display))?.find((person) =>
    person.uoaSub === subject || person.id === subject)
  const id = row?.id ?? previous?.id
  cache.setQueryData<UserRecord[]>(userKeys.all, (rows) => {
    if (!rows) return rows
    const remaining = rows.filter((person) => person.uoaSub !== subject && person.id !== id)
    return row ? [...remaining, row] : remaining
  })
  cache.setQueryData<UserRecord[]>(userKeys.display, rows => {
    if (!rows) return rows
    const prior = rows.find(person => person.id === id || person.uoaSub === subject)
    const remaining = rows.filter(person => person.id !== id && person.uoaSub !== subject)
    if (!row || row.deactivatedAt) return remaining
    // A current admin read may contain management fields/private channel ids.
    // Repair identities without copying those into the display projection.
    return [...remaining, { id: row.id, uoaSub: row.uoaSub, email: row.email, displayName: row.displayName,
      role: row.role, channelIds: prior?.channelIds ?? [], activeStatus: row.activeStatus, avatarUrl: row.avatarUrl,
      avatarAttachmentId: row.avatarAttachmentId, createdAt: row.createdAt, updatedAt: row.updatedAt }]
  })
  for (const key of [subject, ...(id ? [id] : [])]) {
    cache.setQueryData<number>(userKeys.avatarRevision(key), (revision) => (revision ?? 0) + 1)
  }
  // Roster ordering and status filters belong to the bounded server page.
  void cache.invalidateQueries({ queryKey: peopleKeys.all })
  if (!id) return
  cachePersonReferences(cache, id, row, subject, teamId)
  const patch = (message: ThreadMessageRecord): ThreadMessageRecord => message.userId === id
    ? { ...message, author: { id, displayName: row?.displayName ?? null,
      avatarUrl: null, avatarAttachmentId: null } } : message
  cache.setQueriesData<ThreadMessagePages>({ predicate: (query) => query.queryKey[0] === 'threads'
    && (query.queryKey[2] === 'messages' || query.queryKey[2] === 'replies'),
  }, (data) => data && { ...data, pages: data.pages.map((page) => ({ ...page, data: page.data.map(patch) })) })
  cache.setQueriesData<{ message: ThreadMessageRecord }>({ predicate: (query) =>
    query.queryKey[0] === 'threads' && query.queryKey[2] === 'message',
  }, (data) => data && { ...data, message: patch(data.message) })
}

/** One exact authorized read; a later event received during that read runs again. */
export const refreshPersonDirectory = (
  cache: QueryClient, api: ApiClient, event: PersonEvent, teamId?: string,
): Promise<UserRecord | null | undefined> => {
  const content = readTeamContentContext()
  if (!content.key) return Promise.resolve(undefined)
  let reads = pending.get(cache)
  if (!reads) { reads = new Map(); pending.set(cache, reads) }
  const key = `${content.generation}:${event.source ?? 'uoa'}:${event.id}`
  const existing = reads.get(key)
  if (existing) { existing.dirty = true; return existing.promise }
  const entry = { dirty: false, promise: Promise.resolve<UserRecord | null | undefined>(undefined) }
  entry.promise = (async () => {
    let latest: UserRecord | null | undefined
    do {
      entry.dirty = false
      await settleDirectoryReads(cache, [...personReferenceReadFilters(teamId),
        { queryKey: userKeys.all, exact: true }, { queryKey: userKeys.display, exact: true },
        { queryKey: peopleKeys.all }, {
        predicate: (query) => query.queryKey[0] === 'threads'
          && ['messages', 'replies', 'message'].includes(String(query.queryKey[2])),
      }])
      if (!isCurrentTeamContent(content)) return
      try {
        const path = event.source === 'local' ? `/api/users/${encodeURIComponent(event.id)}/directory`
          : `/api/users/by-subject/${encodeURIComponent(event.id)}`
        const person = await api.get(path, UserRecordSchema)
        if (!isCurrentTeamContent(content)) return
        latest = person
        cachePersonRecord(cache, event.id, person, teamId)
      } catch (error) {
        if (!isCurrentTeamContent(content)) return
        if (error instanceof ApiClientError && error.status === 404) {
          latest = null
          cachePersonRecord(cache, event.id, null, teamId)
        }
        else throw error
      }
    } while (entry.dirty && isCurrentTeamContent(content))
    return latest
  })().finally(() => reads.delete(key))
  reads.set(key, entry)
  return entry.promise
}
