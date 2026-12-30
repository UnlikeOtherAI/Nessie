import { t3WorkInFlight, type DevT3Client } from '@nessie/mcp-manage'
import { coordinationScope, type CoordinationDb } from './dev-ticket-coordination.js'
import type { TicketWriter } from './dev-ticket-writer.js'

type ThreadHeader = Awaited<ReturnType<DevT3Client['read']>>['thread']
type ThreadItem = Awaited<ReturnType<DevT3Client['read']>>['items'][number]
type Page = Awaited<ReturnType<DevT3Client['read']>>
type StalePendingWriter = Pick<TicketWriter,
  'id' | 'workId' | 'teamId' | 'projectId' | 'organizationId' | 'generation' | 'sessionId' | 'lastRunId'>

const TERMINAL_THREAD_STATUSES = new Set([
  'idle', 'completed', 'cancelled', 'interrupted', 'failed', 'rolled_back',
])
const REQUEST_ITEM_TYPES = new Set(['approval_request', 'user_input_request', 'secret_request'])
const PENDING_ITEM_STATUSES = new Set(['waiting', 'pending'])

/**
 * Verify in Postgres that every listed T3 pending question ID is proven to belong
 * strictly to an earlier superseded turn of this writer (already closed in
 * `dev_ticket_coordination` with `runId !== writer.lastRunId`) and that no open
 * coordination or current-turn protected request remains. Fails closed on any gap.
 */
export async function areProvenStaleQuestions(
  db: CoordinationDb,
  writer: StalePendingWriter,
  requestIds: readonly string[],
): Promise<boolean> {
  if (!writer.lastRunId || !requestIds.length) return false
  const scope = coordinationScope(writer)
  const [rows, openProtected] = await Promise.all([
    db.devTicketCoordination.findMany({
      where: { ...scope, kind: 'question', requestId: { in: [...requestIds] } },
      select: { requestId: true, runId: true, status: true },
    }),
    db.devTicketCoordination.count({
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
    if (matching.some(row => row.status !== 'closed' || row.runId === writer.lastRunId)) return false
    if (!matching.some(row => row.status === 'closed' && row.runId !== null && row.runId !== writer.lastRunId)) {
      return false
    }
  }
  return true
}

/**
 * T3 Code can leave an answered or superseded async Codex question counted in
 * `pendingRequestCount` after subsequent turns run and complete. Because
 * `t3_pending_request(list)` never lists approvals or secrets, an exact count
 * match where every listed question ID is already closed on a prior run proves
 * zero live questions, approvals, or secrets remain on the current turn.
 */
export async function readProvenStalePendingIds(
  db: CoordinationDb,
  client: Pick<DevT3Client, 'pendingQuestions'>,
  writer: StalePendingWriter,
  thread: Pick<ThreadHeader, 'threadId' | 'status' | 'activeRunId' | 'latestRunId' | 'pendingRequestCount'
    | 'blockedOnThreadWait' | 'pendingBackgroundTasks'>,
  items?: readonly Pick<ThreadItem, 'runId' | 'type' | 'status'>[],
): Promise<string[] | null> {
  if (!thread.pendingRequestCount || !Number.isSafeInteger(thread.pendingRequestCount)
    || thread.pendingRequestCount < 0) {
    return null
  }
  if (thread.activeRunId !== null || t3WorkInFlight(thread) || !TERMINAL_THREAD_STATUSES.has(thread.status)) {
    return null
  }
  if (!writer.sessionId || !writer.lastRunId
    || thread.threadId !== writer.sessionId || thread.latestRunId !== writer.lastRunId) {
    return null
  }
  if (items?.some(item => item.runId === writer.lastRunId
    && PENDING_ITEM_STATUSES.has(item.status) && REQUEST_ITEM_TYPES.has(item.type))) {
    return null
  }
  const listed = await client.pendingQuestions(writer.sessionId).catch(() => null)
  if (!listed || listed.length !== thread.pendingRequestCount) return null
  const unique = [...new Set(listed)]
  if (unique.length !== thread.pendingRequestCount) return null
  return await areProvenStaleQuestions(db, writer, unique) ? unique : null
}

export async function clearProvenStalePending<T extends ThreadHeader>(
  db: CoordinationDb,
  client: Pick<DevT3Client, 'pendingQuestions'>,
  writer: StalePendingWriter,
  thread: T,
  items?: readonly Pick<ThreadItem, 'runId' | 'type' | 'status'>[],
): Promise<T> {
  const stale = await readProvenStalePendingIds(db, client, writer, thread, items)
  return stale ? { ...thread, pendingRequestCount: 0 } : thread
}

export async function clearProvenStalePendingPage(
  db: CoordinationDb,
  client: Pick<DevT3Client, 'pendingQuestions'>,
  writer: StalePendingWriter,
  page: Page,
): Promise<Page> {
  const thread = await clearProvenStalePending(db, client, writer, page.thread, page.items)
  return thread === page.thread ? page : { ...page, thread }
}
