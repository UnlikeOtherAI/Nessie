import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { T3ThreadOrganizeResultSchema, type DevSessionLog, type DevWorkDetail,
  type T3SessionList, type T3SessionRow, type T3ThreadOrganize } from '@nessie/schemas'
import type { ApiClient } from '@nessie/client-core'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { devKeys } from '../dev/keys'
import { executorKeys } from './keys'

export type T3OrganizeTarget = { executorId: string; threadId: string } | { sessionId: string; taskId?: string }
type Patch = { observedAt: string; row: T3SessionRow }
const replies = new WeakMap<QueryClient, Map<string, Patch>>()
const prefix = (generation: string, executorId: string) => JSON.stringify([generation, executorId]).slice(0, -1) + ','
const key = (generation: string, executorId: string, threadId: string) =>
  prefix(generation, executorId) + JSON.stringify(threadId) + ']'

function applyOrganizeRow(current: T3SessionRow | null | undefined, observed: T3SessionRow): T3SessionRow {
  // The receipt replaces the metadata. An omitted date or group can mean it was cleared.
  return { canOrganize: current?.canOrganize, supportsArchive: current?.supportsArchive,
    supportsGroups: current?.supportsGroups, ticketHold: current?.ticketHold, ...observed }
}

/** A feed sampled before the mutation reply cannot undo its confirmed state. */
export function withT3OrganizeReplies(
  client: QueryClient, generation: string, lists: T3SessionList[],
): T3SessionList[] {
  const patches = replies.get(client)
  if (!patches?.size) return lists
  return lists.map(list => {
    const snapshot = list.snapshot
    if (!snapshot) return list
    const stamp = snapshot.observedAt
    const matches = [...patches.entries()].filter(([id]) => id.startsWith(prefix(generation, list.executorId)))
    if (!matches.length) return list
    const rows = snapshot.rows.map(row => {
      const saved = patches.get(key(generation, list.executorId, row.id))
      return saved && (!stamp || stamp <= saved.observedAt) ? applyOrganizeRow(row, saved.row) : row
    })
    for (const [id, saved] of matches) if (stamp && stamp > saved.observedAt) patches.delete(id)
    return { ...list, snapshot: { ...snapshot, rows } }
  })
}

export const mutateT3Session = (api: ApiClient, target: T3OrganizeTarget, input: T3ThreadOrganize) => {
  const path = 'sessionId' in target
    ? '/api/v1/executors/dev/sessions/' + encodeURIComponent(target.sessionId)
    : '/api/v1/executors/' + encodeURIComponent(target.executorId) + '/t3-sessions/' + encodeURIComponent(target.threadId)
  return api.post(path + '/organize', input, undefined, T3ThreadOrganizeResultSchema)
}

export function useT3OrganizeMutation() {
  const api = useApiClient()
  const query = useQueryClient()
  const { generation } = useTeamContentContext()
  const root = executorKeys.localT3SessionsRoot(generation)
  return useMutation({
    mutationFn: ({ target, input }: { target: T3OrganizeTarget; input: T3ThreadOrganize }) =>
      mutateT3Session(api, target, input),
    onSuccess: async (result, { target }) => {
      if ('executorId' in target) {
        const detail = executorKeys.localT3SessionDetail(generation, target.executorId, target.threadId)
        if (result.ok) {
          const patches = replies.get(query) ?? new Map<string, Patch>()
          if (patches.size >= 256) patches.delete(patches.keys().next().value!)
          patches.set(key(generation, target.executorId, target.threadId), result)
          replies.set(query, patches)
          await query.cancelQueries({ queryKey: root })
          query.setQueriesData<T3SessionList[]>({ queryKey: root },
            lists => lists && withT3OrganizeReplies(query, generation, lists))
          query.setQueryData<{ session?: T3SessionRow | null }>(detail,
            data => data && { ...data, session: applyOrganizeRow(data.session, result.row) })
        }
        if (result.ok || result.code === 'unknown') {
          void query.invalidateQueries({ queryKey: root })
          void query.invalidateQueries({ queryKey: detail })
        }
      } else if (result.ok || result.code === 'unknown') {
        const log = devKeys.sessionLog(generation, target.sessionId)
        const ticket = target.taskId && devKeys.ticket(generation, target.taskId)
        if (result.ok) {
          const { archived, archivedAt, settled, settledAt, pinned, snoozed, snoozedUntil, group } = result.row
          const update = (session: DevSessionLog['session']) => session.id !== target.sessionId || !session.organize
            ? session : { ...session, organize: { ...session.organize, archived, archivedAt,
              settled, settledAt, pinned, snoozed, snoozedUntil, group } }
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
