import { t3WorkInFlight, type DevT3Client } from '@nessie/mcp-manage'
import { coordinationScope, type CoordinationDb } from './dev-ticket-coordination.js'
import type { TicketWriter } from './dev-ticket-writer.js'

type ThreadHeader = Awaited<ReturnType<DevT3Client['read']>>['thread']
type ThreadItem = Awaited<ReturnType<DevT3Client['read']>>['items'][number]
type Page = Awaited<ReturnType<DevT3Client['read']>>
type StalePendingWriter = Pick<TicketWriter,
  'id' | 'workId' | 'teamId' | 'projectId' | 'organizationId' | 'generation' | 'sessionId' | 'lastRunId'>
type StalePendingClient = Pick<DevT3Client, 'pendingQuestions' | 'read'>

const TERMINAL_THREAD_STATUSES = new Set([
  'idle', 'completed', 'cancelled', 'interrupted', 'failed', 'rolled_back',
])
const STALE_QUESTION_STATUSES = new Set(['closed', 'delivered'])
const REQUEST_ITEM_TYPES = new Set(['approval_request', 'user_input_request', 'secret_request'])
const PENDING_ITEM_STATUSES = new Set(['waiting', 'pending'])

const hasCurrentRunPendingItem = (
  items: readonly Pick<ThreadItem, 'runId' | 'type' | 'status'>[] | undefined,
  lastRunId: string,
) => Boolean(items?.some(item => item.runId === lastRunId
  && PENDING_ITEM_STATUSES.has(item.status) && REQUEST_ITEM_TYPES.has(item.type)))

type StalePendingOptions = {
  allowActiveRun?: boolean
  /** Only for the fenced poller transaction that closes proven-resolved `protected:` rows. */
  allowResolvedProtected?: boolean
}

const isTerminalWriterHeader = (
  thread: Pick<ThreadHeader, 'threadId' | 'status' | 'activeRunId' | 'latestRunId' | 'pendingRequestCount'
    | 'pendingQuestionRequestIds' | 'blockedOnThreadWait' | 'pendingBackgroundTasks'>,
  writer: Pick<StalePendingWriter, 'sessionId' | 'lastRunId'>,
) => Boolean(
  writer.sessionId && writer.lastRunId
  && thread.threadId === writer.sessionId
  && thread.activeRunId === null
  && thread.latestRunId === writer.lastRunId
  && !t3WorkInFlight(thread)
  && TERMINAL_THREAD_STATUSES.has(thread.status)
  && !thread.pendingQuestionRequestIds?.length,
)

const isActiveWriterHeader = (
  thread: Pick<ThreadHeader, 'threadId' | 'status' | 'activeRunId' | 'latestRunId' | 'pendingRequestCount'
    | 'pendingQuestionRequestIds' | 'blockedOnThreadWait' | 'pendingBackgroundTasks' | 'archived' | 'settled'>,
  writer: Pick<StalePendingWriter, 'sessionId' | 'lastRunId'>,
) => Boolean(
  writer.sessionId && writer.lastRunId
  && thread.threadId === writer.sessionId
  && thread.activeRunId === writer.lastRunId
  && thread.latestRunId === writer.lastRunId
  && thread.status === 'running'
  && !thread.archived
  && !thread.settled
  && !thread.blockedOnThreadWait
  && !thread.pendingQuestionRequestIds?.length,
)

/**
 * Verify in Postgres that every listed T3 pending question ID is proven to belong
 * strictly to an earlier superseded or answered turn of this writer (`closed` or
 * `delivered` in `dev_ticket_coordination` with `runId !== writer.lastRunId`) and
 * that no open coordination or current-turn protected request remains.
 */
export async function areProvenStaleQuestions(
  db: CoordinationDb,
  writer: StalePendingWriter,
  requestIds: readonly string[],
  options?: Pick<StalePendingOptions, 'allowResolvedProtected'>,
): Promise<boolean> {
  if (!writer.lastRunId || !requestIds.length) return false
  const scope = coordinationScope(writer)
  const [rows, openProtected] = await Promise.all([
    db.devTicketCoordination.findMany({
      where: { ...scope, kind: 'question', requestId: { in: [...requestIds] } },
      select: { requestId: true, runId: true, status: true },
    }),
    options?.allowResolvedProtected
      ? Promise.resolve(0)
      : db.devTicketCoordination.count({
          where: {
            ...scope,
            kind: 'question',
            requestId: null,
            status: { in: ['open', 'classified', 'human', 'ready'] },
            key: { startsWith: 'protected:' },
            runId: writer.lastRunId,
          },
        }),
  ])
  if (openProtected > 0) return false
  for (const requestId of requestIds) {
    const matching = rows.filter(row => row.requestId === requestId)
    if (!matching.length) return false
    if (matching.some(row => !STALE_QUESTION_STATUSES.has(row.status)
      || !row.runId || row.runId === writer.lastRunId)) {
      return false
    }
  }
  return true
}

/**
 * T3 Code can leave an answered or superseded async Codex question counted in
 * `pendingRequestCount` after subsequent turns start and complete. Because
 * `t3_pending_request(list)` never lists approvals or secrets, an exact count
 * match — bracketed by an unchanged header re-read (terminal by default, or
 * actively running on `writer.lastRunId` when `allowActiveRun` is enabled for
 * read/observation paths) — where every listed question ID is already `closed`
 * or `delivered` on a prior run proves zero live questions, approvals, or
 * secrets remain on the current turn.
 */
export async function readProvenStalePendingIds(
  db: CoordinationDb,
  client: StalePendingClient,
  writer: StalePendingWriter,
  thread: Pick<ThreadHeader, 'threadId' | 'status' | 'activeRunId' | 'latestRunId' | 'pendingRequestCount'
    | 'pendingQuestionRequestIds' | 'blockedOnThreadWait' | 'pendingBackgroundTasks' | 'archived' | 'settled'>,
  items?: readonly Pick<ThreadItem, 'runId' | 'type' | 'status'>[],
  options?: StalePendingOptions,
): Promise<string[] | null> {
  if (!thread.pendingRequestCount || !Number.isSafeInteger(thread.pendingRequestCount)
    || thread.pendingRequestCount < 0) {
    return null
  }
  const terminalBefore = isTerminalWriterHeader(thread, writer)
  const activeBefore = Boolean(options?.allowActiveRun && isActiveWriterHeader(thread, writer))
  if ((!terminalBefore && !activeBefore) || hasCurrentRunPendingItem(items, writer.lastRunId!)) {
    return null
  }
  const listed = await client.pendingQuestions(writer.sessionId!).catch(() => null)
  if (!listed || listed.length !== thread.pendingRequestCount) return null
  const unique = [...new Set(listed)]
  if (unique.length !== thread.pendingRequestCount) return null
  // Re-read the header after listing so a turn or request that arrived mid-call fails closed.
  const after = await client.read(writer.sessionId!, { limit: 1 }, 50).catch(() => null)
  const afterHeaderOk = Boolean(
    after
    && (isTerminalWriterHeader(after.thread, writer)
      || (activeBefore && isActiveWriterHeader(after.thread, writer))),
  )
  if (!after || !afterHeaderOk
    || after.thread.pendingRequestCount !== thread.pendingRequestCount
    || hasCurrentRunPendingItem(after.items, writer.lastRunId!)) {
    return null
  }
  return await areProvenStaleQuestions(db, writer, unique, options) ? unique : null
}

export async function clearProvenStalePending<T extends ThreadHeader>(
  db: CoordinationDb,
  client: StalePendingClient,
  writer: StalePendingWriter,
  thread: T,
  items?: readonly Pick<ThreadItem, 'runId' | 'type' | 'status'>[],
  options?: StalePendingOptions,
): Promise<T> {
  const stale = await readProvenStalePendingIds(db, client, writer, thread, items, options)
  return stale ? { ...thread, pendingRequestCount: 0 } : thread
}

export async function clearProvenStalePendingPage(
  db: CoordinationDb,
  client: StalePendingClient,
  writer: StalePendingWriter,
  page: Page,
  options?: StalePendingOptions,
): Promise<Page> {
  const thread = await clearProvenStalePending(db, client, writer, page.thread, page.items, options)
  return thread === page.thread ? page : { ...page, thread }
}
