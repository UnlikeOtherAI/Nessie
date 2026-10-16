import { hashKey, type Query, type QueryClient } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import { ThreadActivityResponseSchema, ThreadMessageRecordSchema } from '@nessie/schemas'
import type { ApiClient, ThreadMessageRecord } from '../../lib/api-client'
import { isCurrentTeamContent, readTeamContentContext, type TeamContentContext } from '../../lib/team-content-context'
import { threadKeys } from './keys'
import { fetchThreadMessage, replaceThreadMessageInPages, type ThreadMessagePages } from './queries'
import { cancelThreadReads, restartThreadReadsAfterBurst } from './message-read-reconciliation'

type MessageDetail = { message: ThreadMessageRecord }
type ReadFence = {
  query: Query
  data: unknown
  dataUpdateCount: number
  errorUpdateCount: number
  promise: Query['promise']
  fetchStatus: Query['state']['fetchStatus']
}
const MAX_TARGETED_READ_ATTEMPTS = 3
type PendingRead = {
  context: TeamContentContext
  revision: number
  mutations: Set<Promise<unknown>>
  readers: Set<() => boolean>
  pending?: Promise<void>
}
// In-flight coordination only: no copied message, permission or persistent cache.
const pendingReads = new WeakMap<QueryClient, Map<string, PendingRead>>()

const stateOf = (client: QueryClient, threadId: string, messageId: string) => {
  const reads = pendingReads.get(client) ?? new Map<string, PendingRead>()
  pendingReads.set(client, reads)
  const context = readTeamContentContext()
  const key = hashKey(threadKeys.message(threadId, messageId))
  const existing = reads.get(key)
  const state: PendingRead = existing?.context === context ? existing
    : { context, revision: 0, mutations: new Set(), readers: new Set() }
  reads.set(key, state)
  const release = () => {
    if (!state.pending && state.mutations.size === 0 && reads.get(key) === state) reads.delete(key)
  }
  return { state, release }
}

const messageQueries = (client: QueryClient, threadId: string): Query[] => {
  const detailKey = threadKeys.message(threadId)
  return client.getQueryCache().findAll({ predicate: (query) =>
    query.queryKey[0] === detailKey[0] && query.queryKey[1] === threadId
    && (query.queryKey[2] === threadKeys.messages(threadId)[2]
      || query.queryKey[2] === threadKeys.replies(threadId)[2] || query.queryKey[2] === detailKey[2]),
  })
}

const rowsOf = (query: Query): ThreadMessageRecord[] => {
  const data = query.state.data as ThreadMessagePages | MessageDetail | undefined
  if (!data) return []
  return 'pages' in data ? data.pages.flatMap((page) => page.data) : [data.message]
}

export const hasCachedThreadMessage = (client: QueryClient, threadId: string, messageId: string): boolean =>
  messageQueries(client, threadId).some((query) => rowsOf(query).some((row) => row.id === messageId))

/** A standing grant or unknown writer can affect more than one named row. */
export const reconcileThreadMessages = (client: QueryClient, threadId: string): void => {
  // A pending inbox response has unknown membership. Its earlier body snapshot
  // cannot outlive reconciliation merely because its cached page lacks this row.
  const previews = activityBodyReads(client).filter((query) => query.state.fetchStatus !== 'idle')
  void cancelThreadReads(previews)
  restartThreadReadsAfterBurst(client, [...messageQueries(client, threadId), ...previews])
}

/** A newer local write must settle before any earlier entitled read can publish. */
export const runThreadMessageMutation = async <T>(
  client: QueryClient, threadId: string, messageId: string, operation: () => Promise<T>,
): Promise<T> => {
  const { state, release } = stateOf(client, threadId, messageId)
  state.revision += 1
  const mutation = Promise.resolve().then(operation)
  state.mutations.add(mutation)
  try { return await mutation }
  finally { state.mutations.delete(mutation); state.revision += 1; release() }
}

/** Reaction mutations also supersede any full-record read already in flight. */
export const supersedeThreadMessageRead = (client: QueryClient, threadId: string, messageId: string): void => {
  const state = pendingReads.get(client)?.get(hashKey(threadKeys.message(threadId, messageId)))
  if (state?.context === readTeamContentContext()) state.revision += 1
}

const refuseQuery = (query: Query, error: Error): void => {
  void query.cancel({ revert: false, silent: true })
  query.setState({ data: undefined, dataUpdatedAt: 0, status: 'error', fetchStatus: 'idle', error })
}

// Inbox projections have two admitted owners: the current bounded page envelope
// and its older infinite-query representation. A refusal cannot leave either body.
const previewContains = (value: unknown, threadId: string, messageId: string | null): boolean => {
  const result = ThreadActivityResponseSchema.safeParse(value)
  return result.success && result.data.items.some((item) => item.threadId === threadId && (messageId === null
    || item.rootMessageId === messageId || item.latestReply.id === messageId
    || item.recentReplies.some((row) => row.id === messageId)))
}
const previewQueryContains = (query: Query, threadId: string, messageId: string | null): boolean => {
  const data = query.state.data as { data?: unknown; pages?: unknown[] } | undefined
  return previewContains(data, threadId, messageId) || previewContains(data?.data, threadId, messageId)
    || data?.pages?.some((page) => previewContains(page, threadId, messageId)) === true
}
const activityBodyReads = (client: QueryClient): Query[] =>
  client.getQueryCache().findAll({ queryKey: threadKeys.activityRoot }).filter((query) =>
    query.queryKey[2] !== threadKeys.activitySummary[2])

const affectedReads = (client: QueryClient, threadId: string, messageId: string | null): Query[] => {
  const messageReads = messageQueries(client, threadId).filter((query) => messageId === null
    || rowsOf(query).some((row) => row.id === messageId)
    || query.queryHash === hashKey(threadKeys.message(threadId, messageId))
    || query.queryHash === hashKey(threadKeys.repliesOf(threadId, messageId)))
  const previews = activityBodyReads(client).filter((query) => query.state.fetchStatus !== 'idle'
    || previewQueryContains(query, threadId, messageId))
  return [...messageReads, ...previews]
}
const captureReads = (queries: Query[]): ReadFence[] => queries.map((query) => ({
  query, data: query.state.data, dataUpdateCount: query.state.dataUpdateCount,
  errorUpdateCount: query.state.errorUpdateCount, promise: query.promise, fetchStatus: query.state.fetchStatus,
}))
const isCurrentRead = (client: QueryClient, fence: ReadFence): boolean =>
  client.getQueryCache().get(fence.query.queryHash) === fence.query
  && fence.query.state.data === fence.data && fence.query.state.dataUpdateCount === fence.dataUpdateCount
  && fence.query.state.errorUpdateCount === fence.errorUpdateCount && fence.query.promise === fence.promise
  && fence.query.state.fetchStatus === fence.fetchStatus
const isCurrentReadSet = (client: QueryClient, fences: ReadFence[], queries: Query[]): boolean => {
  const current = new Set(queries)
  return current.size === fences.length && fences.every((fence) =>
    current.has(fence.query) && isCurrentRead(client, fence))
}

const reconcileWithheldPreviews = (
  client: QueryClient, threadId: string, messageId: string | null, fences: ReadFence[],
): void => {
  const queries: Query[] = []
  for (const fence of fences) {
    const { query } = fence
    if (query.queryKey[1] === threadId || !isCurrentRead(client, fence)) continue
    void cancelThreadReads([query])
    if (previewQueryContains(query, threadId, messageId)) {
      query.setState({ data: undefined, dataUpdatedAt: 0, status: 'pending', fetchStatus: 'idle', error: null })
    }
    queries.push(query)
  }
  restartThreadReadsAfterBurst(client, queries)
}

const retireMessage = (
  client: QueryClient, threadId: string, messageId: string, error: ApiClientError, fences: ReadFence[],
): void => {
  const threadRefused = error.status === 401 || error.status === 403 || error.code === 'THREAD_NOT_FOUND'
  const detailKey = threadKeys.message(threadId, messageId)
  for (const fence of fences) {
    const { query } = fence
    if (query.queryKey[1] !== threadId || !isCurrentRead(client, fence)) continue
    if (threadRefused || hashKey(query.queryKey) === hashKey(detailKey)
      || hashKey(query.queryKey) === hashKey(threadKeys.repliesOf(threadId, messageId))) {
      refuseQuery(query, error)
    } else if (query.queryKey[2] !== detailKey[2]) {
      client.setQueryData<ThreadMessagePages>(query.queryKey, (current) =>
        replaceThreadMessageInPages(current, messageId, null))
    }
  }
  reconcileWithheldPreviews(client, threadId, threadRefused ? null : messageId, fences)
}

/**
 * One entitled read for an existing row, independent of loaded history depth.
 * Events supply ids only. A superseded response never reaches any cache surface.
 */
export const refreshThreadMessage = (
  client: QueryClient,
  apiClient: Pick<ApiClient, 'get'>,
  threadId: string,
  messageId: string,
  isCurrent: () => boolean = () => true,
  refreshRoot = true,
): Promise<void> => {
  const { state, release } = stateOf(client, threadId, messageId)
  state.revision += 1
  state.readers.add(isCurrent)
  if (state.pending) return state.pending
  const current = () => isCurrentTeamContent(state.context) && [...state.readers].some((reader) => reader())
  state.pending = Promise.resolve().then(async () => {
    let attempts = 0
    while (current()) {
      if (attempts >= MAX_TARGETED_READ_ATTEMPTS) { reconcileThreadMessages(client, threadId); return }
      await Promise.allSettled([...state.mutations])
      if (!current()) return
      let queries = messageQueries(client, threadId)
      // Never cancel the only initial read and leave a mounted feed empty.
      await Promise.all(queries.filter((query) => query.state.data === undefined && query.state.fetchStatus === 'fetching')
        .map((query) => query.promise?.then(() => undefined, () => undefined)))
      if (!current()) return
      queries = messageQueries(client, threadId)
      if (!hasCachedThreadMessage(client, threadId, messageId)) {
        reconcileThreadMessages(client, threadId)
        return
      }
      const revision = state.revision
      const previous = queries.flatMap(rowsOf).find((row) => row.id === messageId)
      // The canonical detail doorway intentionally excludes system rows, while
      // history admits its closed ticket-event vocabulary. Keep that owner.
      if (previous?.role === 'system') { reconcileThreadMessages(client, threadId); return }
      await cancelThreadReads(queries.filter((query) => rowsOf(query).some((row) => row.id === messageId)))
      if (!current()) return
      const targetReads = captureReads(affectedReads(client, threadId, messageId))
      const threadReads = captureReads(affectedReads(client, threadId, null))
      attempts += 1
      try {
        const response = await fetchThreadMessage(apiClient, threadId, messageId)
        if (!current()) return
        if (revision !== state.revision || state.mutations.size > 0) continue
        // Every copy has its own receipt. A newer detail read (even deeply
        // equal data), new cache surface or replaced Query supersedes this GET.
        if (!isCurrentReadSet(client, targetReads, affectedReads(client, threadId, messageId))) continue
        const message = ThreadMessageRecordSchema.parse(response.message)
        if (message.id !== messageId || message.threadId !== threadId
          || message.createdAt !== previous?.createdAt || message.rootMessageId !== previous?.rootMessageId
            && (message.rootMessageId ?? null) !== (previous?.rootMessageId ?? null)) {
          restartThreadReadsAfterBurst(client, threadReads.filter((fence) =>
            fence.query.queryKey[1] === threadId && isCurrentRead(client, fence)).map((fence) => fence.query))
          return
        }
        for (const fence of targetReads) {
          const { query } = fence
          if (query.queryKey[1] !== threadId || !isCurrentRead(client, fence)
            || !rowsOf(query).some((row) => row.id === messageId)) continue
          if (query.queryKey[2] === threadKeys.message(threadId, messageId)[2]) {
            client.setQueryData<MessageDetail>(query.queryKey, (data) => data?.message.id === messageId
              ? { ...data, message: { ...message,
                ...(message.unreadReplyCount === undefined && data.message.unreadReplyCount !== undefined
                  ? { unreadReplyCount: data.message.unreadReplyCount } : {}) } } : data)
          } else {
            client.setQueryData<ThreadMessagePages>(query.queryKey, (data) =>
              replaceThreadMessageInPages(data, messageId, message))
          }
        }
        if (message.restricted || message.deletedAt) {
          reconcileWithheldPreviews(client, threadId, messageId, targetReads)
        }
        if (refreshRoot && message.rootMessageId && hasCachedThreadMessage(client, threadId, message.rootMessageId)) {
          await refreshThreadMessage(client, apiClient, threadId, message.rootMessageId, current, false)
        }
        if (!current()) return
        if (revision !== state.revision || state.mutations.size > 0) continue
        return
      } catch (error) {
        if (!current()) return
        if (revision !== state.revision || state.mutations.size > 0) continue
        const threadRefused = error instanceof ApiClientError
          && (error.status === 401 || error.status === 403 || error.code === 'THREAD_NOT_FOUND')
        const fences = threadRefused ? threadReads : targetReads
        const currentReads = affectedReads(client, threadId, threadRefused ? null : messageId)
        if (!isCurrentReadSet(client, fences, currentReads)) continue
        if (error instanceof ApiClientError && [401, 403, 404].includes(error.status)) {
          retireMessage(client, threadId, messageId, error, fences)
          if (error.code === 'MESSAGE_NOT_FOUND' && refreshRoot && previous?.rootMessageId
            && hasCachedThreadMessage(client, threadId, previous.rootMessageId)) {
            await refreshThreadMessage(client, apiClient, threadId, previous.rootMessageId, current, false)
          }
          if (!current()) return
          if (revision !== state.revision || state.mutations.size > 0) continue
        } else {
          // Transient/provider/output failures preserve content and retry through
          // the existing entitled scoped query, never a successful empty result.
          restartThreadReadsAfterBurst(client, threadReads.filter((fence) =>
            fence.query.queryKey[1] === threadId && isCurrentRead(client, fence)).map((fence) => fence.query))
        }
        return
      }
    }
  }).finally(() => { state.pending = undefined; state.readers.clear(); release() })
  return state.pending
}
