import { createHash } from 'node:crypto'
import { z } from 'zod'

const task = z.object({ kind: z.literal('subagent'), childThreadId: z.string().min(1), runId: z.unknown().optional() })
const fingerprint = (parts: unknown[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex')

// The task belongs to the run that started it, which can precede the visible turn.
// Discard descriptions and identifiers. Absent or conflicting origins prove nothing.
export function backgroundActivity(tasks: unknown[] | null | undefined, latestRunId?: string | null):
  { pendingBackgroundTasks?: boolean | null; childOrigins?: Set<string> } {
  const children = new Map<string, boolean>()
  for (const value of tasks ?? []) {
    const parsed = task.safeParse(value)
    if (!parsed.success) continue
    const { childThreadId, runId } = parsed.data
    children.set(childThreadId, !!latestRunId && runId === latestRunId && children.get(childThreadId) !== false)
  }
  const proofs = [...children].flatMap(([child, current]) => current ? [fingerprint([child, latestRunId])] : [])
  return { pendingBackgroundTasks: tasks == null ? tasks : tasks.length > 0,
    ...(proofs.length ? { childOrigins: new Set(proofs) } : {}) }
}

// A 256-character client request ID is encoded into the child thread, then
// encoded again in its run and activity IDs. These values stay in this scan.
const wireId = z.string().min(1).max(8192)
const childRef = z.object({ projectId: wireId, threadId: wireId, parentThreadId: wireId.nullish(),
  relationshipToParent: z.string().nullish() })
export const reviewerList = z.object({ projectId: wireId, nextCursor: z.number().int().nonnegative().safe().nullable(),
  threads: z.array(childRef.nullable().catch(null)).max(100) })
export const reviewerActivity = z.object({
  hasMore: z.boolean(), nextPosition: z.number().int().nonnegative().safe().nullish(),
  thread: childRef.extend({ archived: z.boolean(), settled: z.boolean(), movedTo: z.unknown().optional(),
    pendingRequestCount: z.number().int().nonnegative(), activeRunId: wireId.nullish(),
    latestRunId: wireId.nullish(), pendingBackgroundTasks: z.array(z.unknown()).nullish() }),
  items: z.array(z.object({ itemId: wireId, subagentId: wireId.nullish(), type: z.string(),
    sourceThreadId: wireId, visibility: z.string(), runId: wireId.nullish(), status: z.string() })).max(100),
})
type ReadActivity = (threadId: string, itemId?: string, after?: number) => Promise<z.infer<typeof reviewerActivity>>
type Parent = { projectId: string; threadId: string; latestRunId?: string | null; childOrigins?: Set<string>
  activeRunId?: string | null; pendingBackgroundTasks?: boolean | null }
type Child = z.infer<typeof childRef>

export async function listReviewers(projectId: string,
  read: (cursor: number, limit: number) => Promise<z.infer<typeof reviewerList>>, incomplete?: () => void) {
  const listed: (Child | null)[] = []
  let cursor = 0
  while (listed.length < 100 && cursor < 100) {
    const page = await read(cursor, 100 - listed.length).catch(() => null)
    if (!page || page.projectId !== projectId) {
      incomplete?.()
      return listed
    }
    if (page.threads.includes(null)) incomplete?.()
    listed.push(...page.threads)
    if (page.nextCursor === null) return listed
    if (page.nextCursor <= cursor || !page.threads.length) {
      incomplete?.()
      return listed
    }
    cursor = page.nextCursor
  }
  // Repeating a successful capped read cannot extend its coverage. Only
  // transport and response failures need a fast retry. Never infer absence.
  return listed
}

function directChild(parent: Parent, child: Child) {
  return child.projectId === parent.projectId && child.parentThreadId === parent.threadId
    && child.relationshipToParent === 'subagent'
}

// T3 suppresses background tasks during a blocking delegation. Its IdAllocator
// makes the node and the child from the same encoded command ID. Require the
// exact structured node in this run's local activity. Never infer a native
// child's origin from a title, prompt, timestamp or parent thread alone.
const nodePrefix = 'node:delegated-task:'
const threadPrefix = 'thread:delegated-task:'
type TicketActivity = {
  itemId: string; subagentId?: string | null; type: string; sourceThreadId: string; visibility: string
}

// A short review may finish before the first approval poll. Collect only
// edges with both a visible local delegation and a matching child in this
// project. Remote destinations cannot be inferred from an allocator ID.
export async function localTicketChildren(parent: Parent, visible: TicketActivity[],
  read: Parameters<typeof listReviewers>[1]) {
  const ids = new Set<string>()
  for (const item of visible) {
    if (item.type !== 'subagent' || item.visibility !== 'local' || item.sourceThreadId !== parent.threadId
      || !item.subagentId?.startsWith(nodePrefix)) continue
    const command = item.subagentId.slice(nodePrefix.length)
    if (command && item.itemId === 'turn-item:delegated-task:' + command) ids.add(threadPrefix + command)
  }
  if (!ids.size) return []
  const listed = await listReviewers(parent.projectId, read)
  return listed.flatMap(c => c && directChild(parent, c) && ids.has(c.threadId) ? [c.threadId] : [])
}

async function activeOrigin(read: ReadActivity, parent: Parent, child: Child) {
  const runId = parent.activeRunId
  const command = child.threadId.slice(threadPrefix.length)
  if (!runId || parent.pendingBackgroundTasks
    || !child.threadId.startsWith(threadPrefix) || !command) return false
  const itemId = 'turn-item:delegated-task:' + command
  const { thread, items } = await read(parent.threadId, itemId)
  if (thread.threadId !== parent.threadId || thread.projectId !== parent.projectId || thread.activeRunId !== runId
    || thread.latestRunId !== parent.latestRunId || thread.archived || thread.settled
    || thread.movedTo != null || thread.pendingBackgroundTasks?.length) return false
  const [item] = items
  return items.length === 1 && item?.type === 'subagent' && item.runId === runId
    && item.itemId === itemId && item.subagentId === nodePrefix + command
    && item.sourceThreadId === parent.threadId && item.visibility === 'local'
    && ['running', 'waiting', 'pending'].includes(item.status)
}

export async function verifiedApprovalKeys(parent: Parent, listed: (Child | null)[], read: ReadActivity,
  incomplete?: () => void, remember?: (id: string) => void) {
  // A queued run has no authority over approvals in the active run.
  if (parent.activeRunId && parent.latestRunId !== parent.activeRunId && parent.pendingBackgroundTasks) return []
  const origins = parent.childOrigins
  const matching = listed.filter((c): c is Child => !!c && directChild(parent, c) && (origins
    ? origins.has(fingerprint([c.threadId, parent.latestRunId])) : c.threadId.startsWith(threadPrefix)))
  return (await Promise.all(matching.slice(0, 8).map(async child => {
    if (!origins && !await activeOrigin(read, parent, child)) return []
    let after: number | undefined
    let run: string | null = null
    const keys = new Set<string>()
    for (let page = 0; page < 4; page++) {
      const result = await read(child.threadId, undefined, after).catch(() => null)
      if (!result) {
        // An interrupted continuation cannot invalidate positive evidence
        // already seen on this turn. A conflicting turn below does.
        incomplete?.()
        break
      }
      const { thread: t, items, hasMore, nextPosition } = result
      if (t.threadId !== child.threadId || !directChild(parent, t)
        || page && (t.activeRunId ?? null) !== run) {
        incomplete?.()
        return []
      }
      if (!page) remember?.(child.threadId)
      if (!t.pendingRequestCount || t.archived || t.settled || t.movedTo != null) return []
      run = t.activeRunId ?? null
      for (const key of approvalKeys(t, items)) keys.add(key)
      if (!hasMore || keys.size >= t.pendingRequestCount) break
      if (nextPosition == null || nextPosition <= (after ?? -1)) {
        incomplete?.()
        break
      }
      after = nextPosition
    }
    return [...keys]
  }).map(request => request.catch(() => {
    // Preserve positive results from other children without acknowledging an incomplete scan.
    incomplete?.()
    return []
  })))).flat()
}

type ApprovalItem = { type: string; runId?: string | null; sourceThreadId: string; visibility: string
  status: string; itemId: string }

function approvalKeys(thread: Child & { activeRunId?: string | null }, items: ApprovalItem[]) {
  return items.filter(i => i.type === 'approval_request' && (i.runId ?? null) === (thread.activeRunId ?? null)
    && i.sourceThreadId === thread.threadId && i.visibility === 'local' && ['pending', 'waiting'].includes(i.status))
    .map(i => fingerprint([thread.threadId, thread.activeRunId, i.itemId]))
}
