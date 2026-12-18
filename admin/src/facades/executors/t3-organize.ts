import { useIsMutating, useMutationState, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { T3ThreadOrganizeResultSchema, type DevSessionLog, type DevWorkDetail,
  type T3SessionList, type T3SessionRow, type T3ThreadOrganize, type T3ThreadOrganizeResult } from '@nessie/schemas'
import { ApiClientError, type ApiClient } from '@nessie/client-core'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { devKeys } from '../dev/keys'
import { executorKeys } from './keys'
import { makeT3OrganizePatch, patchT3OrganizeRow, t3OrganizeFields, t3ReplyKey,
  withT3OrganizeReplies, type T3OrganizePatch } from './t3-organize-cache'

export type T3OrganizeTarget = { executorId: string; threadId: string } | { sessionId: string; taskId?: string }
const replies = new WeakMap<QueryClient, Map<string, T3OrganizePatch>>()
const mutationKey = (generation: string) => ['t3-organize', generation]
export const t3OrganizeTargetKey = (target: T3OrganizeTarget) => 'executorId' in target
  ? JSON.stringify([target.executorId, target.threadId]) : target.sessionId
type Variables = { target: T3OrganizeTarget; input: T3ThreadOrganize }

export function useT3OrganizePending(target: T3OrganizeTarget | null) {
  const { generation } = useTeamContentContext()
  return useIsMutating({ mutationKey: mutationKey(generation), predicate: ({ state }) => {
    const value = state.variables as Variables | undefined
    return Boolean(value && target && t3OrganizeTargetKey(value.target) === t3OrganizeTargetKey(target))
  } }) > 0
}

export function usePendingT3OrganizeThreads() {
  const { generation } = useTeamContentContext()
  return new Set(useMutationState({ filters: { mutationKey: mutationKey(generation), status: 'pending' },
    select: ({ state }) => state.variables && t3OrganizeTargetKey((state.variables as Variables).target) }))
}

export const withT3OrganizeQueryReplies = (client: QueryClient, generation: string, lists: T3SessionList[]) =>
  withT3OrganizeReplies(replies.get(client), generation, lists)

export const mutateT3Session = async (api: ApiClient, target: T3OrganizeTarget,
  input: T3ThreadOrganize): Promise<T3ThreadOrganizeResult> => {
  const path = 'sessionId' in target
    ? '/api/v1/executors/dev/sessions/' + encodeURIComponent(target.sessionId)
    : '/api/v1/executors/' + encodeURIComponent(target.executorId) + '/t3-sessions/' + encodeURIComponent(target.threadId)
  try { return await api.post(path + '/organize', input, undefined, T3ThreadOrganizeResultSchema) }
  catch (error) {
    const rejected = error instanceof ApiClientError && [400, 401, 403, 404, 422].includes(error.status ?? 0)
    return { ok: false, code: rejected ? 'not_sent' : 'unknown' }
  }
}

export function useT3OrganizeMutation() {
  const api = useApiClient()
  const query = useQueryClient()
  const { generation } = useTeamContentContext()
  const root = executorKeys.localT3SessionsRoot(generation)
  return useMutation({
    mutationKey: mutationKey(generation),
    mutationFn: ({ target, input }: Variables) =>
      mutateT3Session(api, target, input),
    onSuccess: async (result, { target }) => {
      const observed = result.row
      if ('executorId' in target) {
        const detail = executorKeys.localT3SessionDetail(generation, target.executorId, target.threadId)
        if (observed) {
          const patches = replies.get(query) ?? new Map<string, T3OrganizePatch>()
          if (patches.size >= 256) patches.delete(patches.keys().next().value!)
          const key = t3ReplyKey(generation, target.executorId, target.threadId)
          const previous = patches.get(key)?.sequence
          const sequence = result.snapshotSequence
          if (!previous || !sequence || BigInt(previous) <= BigInt(sequence)) {
            patches.set(key, makeT3OrganizePatch(observed, sequence, Date.now()))
          }
          replies.set(query, patches)
          await query.cancelQueries({ queryKey: root })
          query.setQueriesData<T3SessionList[]>({ queryKey: root },
            lists => lists && withT3OrganizeReplies(patches, generation, lists))
          query.setQueryData<{ session?: T3SessionRow | null }>(detail,
            data => data?.session ? { ...data, session: patchT3OrganizeRow(data.session, observed) } : data)
        }
        if (result.ok || observed || result.code === 'unknown') {
          void query.invalidateQueries({ queryKey: root })
          void query.invalidateQueries({ queryKey: detail })
        }
      } else if (result.ok || observed || result.code === 'unknown') {
        const log = devKeys.sessionLog(generation, target.sessionId)
        const ticket = target.taskId && devKeys.ticket(generation, target.taskId)
        if (observed) {
          const fields = t3OrganizeFields(observed)
          const update = (session: DevSessionLog['session']) => session.id !== target.sessionId || !session.organize
            ? session : { ...session, organize: { ...session.organize, ...fields } }
          query.setQueryData<DevSessionLog>(log, data => data && { ...data, session: update(data.session) })
          if (ticket) query.setQueryData<DevWorkDetail>(ticket, data => data && {
            ...data, sessions: data.sessions.map(update),
          })
        }
        void query.invalidateQueries({ queryKey: log })
        if (ticket) void query.invalidateQueries({ queryKey: ticket })
        void query.invalidateQueries({ queryKey: root })
      }
    },
  })
}
