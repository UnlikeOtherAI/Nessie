import type { QueryClient } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import { UserRecordSchema, type DirectoryUpdatedEvent } from '@nessie/schemas'
import type { ApiClient, ThreadMessageRecord, UserRecord } from '../../lib/api-client'
import { isCurrentTeamContent, readTeamContentContext } from '../../lib/team-content-context'
import type { ThreadMessagePages } from '../threads/queries'
import { settleDirectoryReads } from '../realtime/settle-reads'
import { peopleKeys, userKeys } from './keys'

type PersonEvent = Extract<DirectoryUpdatedEvent, { kind: 'person' }>
const pending = new WeakMap<QueryClient, Map<string, { dirty: boolean; promise: Promise<void> }>>()

export const cachePersonRecord = (cache: QueryClient, subject: string, row: UserRecord | null): void => {
  const previous = cache.getQueryData<UserRecord[]>(userKeys.all)?.find((person) => person.uoaSub === subject)
  const id = row?.id ?? previous?.id
  cache.setQueryData<UserRecord[]>(userKeys.all, (rows) => {
    if (!rows) return rows
    const remaining = rows.filter((person) => person.uoaSub !== subject && person.id !== id)
    return row ? [...remaining, row] : remaining
  })
  for (const key of [subject, ...(id ? [id] : [])]) {
    cache.setQueryData<number>(userKeys.avatarRevision(key), (revision) => (revision ?? 0) + 1)
  }
  // Roster ordering and status filters belong to the bounded server page.
  void cache.invalidateQueries({ queryKey: peopleKeys.all })
  if (!id) return
  const patch = (message: ThreadMessageRecord): ThreadMessageRecord => message.userId === id
    ? { ...message, author: row ? { id, displayName: row.displayName,
      avatarUrl: null, avatarAttachmentId: null } : null } : message
  cache.setQueriesData<ThreadMessagePages>({ predicate: (query) => query.queryKey[0] === 'threads'
    && (query.queryKey[2] === 'messages' || query.queryKey[2] === 'replies'),
  }, (data) => data && { ...data, pages: data.pages.map((page) => ({ ...page, data: page.data.map(patch) })) })
  cache.setQueriesData<{ message: ThreadMessageRecord }>({ predicate: (query) =>
    query.queryKey[0] === 'threads' && query.queryKey[2] === 'message',
  }, (data) => data && { ...data, message: patch(data.message) })
}

/** One exact authorized read; a later event received during that read runs again. */
export const refreshPersonDirectory = (cache: QueryClient, api: ApiClient, event: PersonEvent): Promise<void> => {
  const content = readTeamContentContext()
  if (!content.key) return Promise.resolve()
  let reads = pending.get(cache)
  if (!reads) { reads = new Map(); pending.set(cache, reads) }
  const key = `${content.generation}:${event.id}`
  const existing = reads.get(key)
  if (existing) { existing.dirty = true; return existing.promise }
  const entry = { dirty: false, promise: Promise.resolve() }
  entry.promise = (async () => {
    do {
      entry.dirty = false
      await settleDirectoryReads(cache, [{ queryKey: userKeys.all, exact: true }, {
        predicate: (query) => query.queryKey[0] === 'threads'
          && ['messages', 'replies', 'message'].includes(String(query.queryKey[2])),
      }])
      if (!isCurrentTeamContent(content)) return
      try {
        const person = await api.get(`/api/users/by-subject/${encodeURIComponent(event.id)}`, UserRecordSchema)
        if (!isCurrentTeamContent(content)) return
        cachePersonRecord(cache, event.id, person)
      } catch (error) {
        if (!isCurrentTeamContent(content)) return
        if (error instanceof ApiClientError && [403, 404].includes(error.status)) cachePersonRecord(cache, event.id, null)
        else throw error
      }
    } while (entry.dirty && isCurrentTeamContent(content))
  })().finally(() => reads.delete(key))
  reads.set(key, entry)
  return entry.promise
}
