import { hashKey, type QueryClient, type QueryKey } from '@tanstack/react-query'
import { isCurrentTeamContent, readTeamContentContext } from '../../lib/team-content-context'
import type { WsServerMessage } from '../agents/realtime-snapshot'
import { projectKeys } from '../projects/keys'
import { taskKeys } from './keys'

// One fixed window across separate socket message tasks; arrivals never defer it.
export const TASK_REALTIME_FLUSH_MS = 16
type PendingHints = {
  context: ReturnType<typeof readTeamContentContext>
  updates: Set<string>
  activity: Map<string, Set<string>>
  boards: Set<string>
  timer: ReturnType<typeof setTimeout>
  dispose: () => void
}
const pending = new WeakMap<QueryClient, PendingHints>()

const flushHints = (client: QueryClient, hints: PendingHints): void => {
  hints.dispose()
  if (!isCurrentTeamContent(hints.context)) return
  const keys = new Map<string, QueryKey>()
  const add = (key: QueryKey) => { keys.set(hashKey(key), key) }
  if (hints.updates.size) {
    // An id/status hint cannot prove a move destination, new filter membership
    // or new parent. Retain collection/epic/search coverage. Independent task
    // facets of another id are not affected by this hint.
    const singleTaskFamilies = [taskKeys.checklist(), taskKeys.comments(), taskKeys.attachments(), taskKeys.work()]
    void client.invalidateQueries({ queryKey: taskKeys.all, predicate: (query) => {
      const family = singleTaskFamilies.find((key) => query.queryKey[1] === key[1])
      return !family || hints.updates.has(String(query.queryKey[2]))
    } })
    add(taskKeys.presentedAll)
  }
  for (const [taskId, projectIds] of hints.activity) {
    if (!hints.updates.size) {
      add(taskKeys.checklist(taskId))
      add(taskKeys.epicTickets(taskId))
      add(taskKeys.comments(taskId))
      add(taskKeys.attachments(taskId))
      for (const projectId of projectIds) add(taskKeys.forProject(projectId))
      add(taskKeys.presented(taskId))
    } else if (!hints.updates.has(taskId)) {
      // The broad collection refresh above already covers the other families.
      add(taskKeys.checklist(taskId))
      add(taskKeys.comments(taskId))
      add(taskKeys.attachments(taskId))
    }
  }
  for (const projectId of hints.boards) {
    add(projectKeys.boards(projectId))
    if (!hints.updates.size) add(taskKeys.forProject(projectId))
    add(projectKeys.sources(projectId))
    add(projectKeys.labels(projectId))
    add(projectKeys.types(projectId))
  }
  // A project prefix may cover several exact activity keys. Collapse prefix
  // overlap too, otherwise invalidateQueries can restart the same read twice.
  const prefixes = [...keys.values()].filter((key, _index, all) => !all.some((parent) => parent.length < key.length
    && parent.every((part, index) => hashKey([part]) === hashKey([key[index]]))))
  for (const queryKey of prefixes) void client.invalidateQueries({ queryKey })
}

/** Existing content-free hints; authoritative reads and cache remain React Query's. */
export const invalidateTaskRealtime = (client: QueryClient, message: WsServerMessage): boolean => {
  if (message.type !== 'event' || (message.event !== 'task.updated'
    && message.event !== 'task.activity' && message.event !== 'board.updated')) return false
  const context = readTeamContentContext()
  if (!isCurrentTeamContent(context)) return true
  let hints = pending.get(client)
  if (hints?.context !== context) {
    hints?.dispose()
    const next: PendingHints = {
      context, updates: new Set(), activity: new Map(), boards: new Set(),
      timer: setTimeout(() => flushHints(client, next), TASK_REALTIME_FLUSH_MS),
      dispose: () => {
        clearTimeout(next.timer)
        context.signal.removeEventListener('abort', next.dispose)
        if (pending.get(client) === next) pending.delete(client)
      },
    }
    context.signal.addEventListener('abort', next.dispose, { once: true })
    pending.set(client, next)
    hints = next
  }
  if (message.event === 'task.updated') hints.updates.add(message.data.taskId)
  if (message.event === 'task.activity') {
    const projects = hints.activity.get(message.data.taskId) ?? new Set<string>()
    projects.add(message.data.projectId)
    hints.activity.set(message.data.taskId, projects)
  }
  if (message.event === 'board.updated') hints.boards.add(message.data.projectId)
  return true
}
