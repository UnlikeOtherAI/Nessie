import { createHash } from 'node:crypto'
import { z } from 'zod'

const task = z.object({ kind: z.literal('subagent'), childThreadId: z.string().min(1), runId: z.unknown().optional() })
const monitor = z.object({ kind: z.literal('monitor'), taskId: z.string().min(1) })
const command = z.object({
  kind: z.literal('command'), taskId: z.string().min(1), runId: z.string().min(1),
  awaited: z.literal(false).optional(),
})
const fingerprint = (parts: unknown[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex')

const TERMINAL_IDLE_STATUSES = new Set(['completed', 'failed', 'cancelled', 'interrupted', 'rolled_back', 'idle'])
const TERMINAL_RUN_STATUSES = new Set(['completed', 'failed', 'cancelled', 'interrupted', 'rolled_back'])

type Run = { runId: string; status: string; startedAt: string | null }
type ThreadState = { status: string; activeRunId?: string | null; recentRuns?: Run[] }

// T3 returns recentRuns newest first. A cancelled queue entry can remain
// latest while the completed writer waits on its reviewers. Never skip a
// started turn, an ambiguous history or a still-queued message.
export function precedingWriter(latest: string | null | undefined, runs: Run[] | undefined) {
  if (!latest || !runs || runs[0]?.runId !== latest || new Set(runs.map(r => r.runId)).size !== runs.length) return
  const index = runs.findIndex(r => r.status !== 'cancelled' || r.startedAt !== null)
  const prior = runs[index]
  if (index > 0 && prior?.startedAt) return prior
}

function stalePriorRuns(latest: string | null | undefined, state: ThreadState | undefined): Set<string> | undefined {
  if (!latest || !state || state.activeRunId !== null || !TERMINAL_IDLE_STATUSES.has(state.status)) return undefined
  const runs = state.recentRuns
  if (!runs || runs[0]?.runId !== latest || new Set(runs.map(r => r.runId)).size !== runs.length) return undefined
  const prior = precedingWriter(latest, runs)
  const originIndex = prior ? runs.findIndex(r => r.runId === prior.runId) : (runs[0].startedAt !== null ? 0 : -1)
  if (originIndex < 0) return undefined
  const stale = new Set<string>()
  for (let i = originIndex + 1; i < runs.length; i++) {
    if (TERMINAL_RUN_STATUSES.has(runs[i]!.status)) stale.add(runs[i]!.runId)
  }
  return stale
}

// The task belongs to the run that started it, which can precede the visible turn.
// Discard descriptions and identifiers. Absent or conflicting origins prove nothing.
// A non-awaited `kind: 'command'` (e.g. a dev server) from a strictly earlier
// terminal run in validated recentRuns cannot keep an idle terminal thread busy;
// awaited commands, current-turn commands, subagents, monitors, and unknown
// or unverified tasks remain fail-closed.
export function backgroundActivity(tasks: unknown[] | null | undefined, latestRunId?: string | null,
  state?: ThreadState):
  { pendingBackgroundTasks?: boolean | null; childOrigins?: Set<string>; monitorsOnly?: true; reviewerRunId?: string } {
  const waiting = state?.activeRunId === null && state.status === 'waiting' ? state.recentRuns : undefined
  const writer = precedingWriter(latestRunId, waiting)
  const prior = writer?.status === 'completed' ? writer.runId : undefined
  const origin = prior ?? latestRunId
  const stale = stalePriorRuns(latestRunId, state)
  const active = tasks ? tasks.filter(value => {
    if (!stale) return true
    const parsed = command.safeParse(value)
    return !parsed.success || !stale.has(parsed.data.runId)
  }) : tasks
  const children = new Map<string, boolean>()
  for (const value of active ?? []) {
    const parsed = task.safeParse(value)
    if (!parsed.success) continue
    const { childThreadId, runId } = parsed.data
    children.set(childThreadId, !!origin && runId === origin && children.get(childThreadId) !== false)
  }
  const proofs = [...children].flatMap(([child, current]) => current ? [fingerprint([child, origin])] : [])
  return { pendingBackgroundTasks: active == null ? active : active.length > 0,
    ...(prior && proofs.length ? { reviewerRunId: prior } : {}),
    ...(active?.length && active.every(value => monitor.safeParse(value).success)
      ? { monitorsOnly: true as const } : {}),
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
export type Parent = { projectId: string; threadId: string; latestRunId?: string | null; childOrigins?: Set<string>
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
export type TicketActivity = {
  itemId: string; subagentId?: string | null; type: string; sourceThreadId: string; visibility: string
}

function delegation(parent: Parent, item: TicketActivity) {
  if (item.type !== 'subagent' || item.visibility !== 'local' || item.sourceThreadId !== parent.threadId
    || !item.subagentId?.startsWith(nodePrefix)) return
  const command = item.subagentId.slice(nodePrefix.length)
  if (command && item.itemId === 'turn-item:delegated-task:' + command) return threadPrefix + command
}

// A short review may finish before the first approval poll. Collect only
// edges with both a visible local delegation and a matching child in this
// project. Remote destinations cannot be inferred from an allocator ID.
export async function localTicketChildren(parent: Parent, visible: TicketActivity[],
  read: Parameters<typeof listReviewers>[1]) {
  const ids = new Set<string>()
  for (const item of visible) {
    const child = delegation(parent, item)
    if (child) ids.add(child)
  }
  if (!ids.size) return []
  const listed = await listReviewers(parent.projectId, read)
  return listed.flatMap(c => c && directChild(parent, c) && ids.has(c.threadId) ? [c.threadId] : [])
}

type List = (args: { projectId: string; cursor: number; limit: number; settled?: boolean; statuses?: string[] }) =>
  Promise<z.infer<typeof reviewerList>>

// Older workers may already have advanced past the delegation. Walk one directory
// page per ordinary check and verify only the exact item on the parent. A settled
// child is still part of the history. Never open it or replay its requests.
export function ticketReviewers(list: List, read: ReadActivity) {
  return {
    current: (parent: Parent, visible: TicketActivity[]) => localTicketChildren(parent, visible,
      (cursor, limit) => list({ projectId: parent.projectId, cursor, limit })),
    async prior(parent: Parent, cursor: number, allowed: ReadonlySet<string>,
      known: (ids: string[]) => Promise<Set<string>>,
      recovered?: ReadonlyMap<string, { runId: string; node: string }>) {
      const { projectId, threadId } = parent
      const page = await list({ projectId, cursor, limit: 50 })
      if (page.projectId !== projectId || (page.nextCursor !== null && page.nextCursor <= cursor)) {
        throw new Error('T3 reviewer list changed')
      }
      const candidates = page.threads.flatMap((child, index) => child && directChild(parent, child)
        && child.threadId !== threadId && child.threadId.startsWith(threadPrefix)
        && child.threadId.length > threadPrefix.length ? [{ id: child.threadId, index }] : [])
      const seen = candidates.length ? await known(candidates.map(c => c.id)) : new Set<string>()
      const missing = candidates.filter(c => !seen.has(c.id))
      const children: string[] = []
      await Promise.all(missing.slice(0, 4).map(async ({ id }) => {
        const itemId = 'turn-item:delegated-task:' + id.slice(threadPrefix.length)
        const result = await read(threadId, itemId).catch(() => null)
        if (!result || result.items.length !== 1 || result.thread.projectId !== projectId
          || result.thread.threadId !== threadId || result.thread.movedTo != null
          || result.thread.latestRunId !== parent.latestRunId) return
        const item = result.items[0]!
        const prior = recovered?.get(itemId)
        if (item.runId && (allowed.has(item.runId) || prior?.runId === item.runId && prior.node === item.subagentId)
          && delegation(parent, item) === id) children.push(id)
      }))
      return { children, next: missing[4] ? cursor + missing[4].index : page.nextCursor }
    },
    async approvals(parent: Parent, incomplete?: () => void, remember?: (id: string) => void) {
      if (!parent.childOrigins?.size && !parent.activeRunId && !parent.pendingBackgroundTasks) return []
      const listed = await listReviewers(parent.projectId, (cursor, limit) => list({
        projectId: parent.projectId, settled: false, statuses: ['running', 'waiting'], cursor, limit,
      }), incomplete)
      return verifiedApprovalKeys(parent, listed, read, incomplete, remember)
    },
  }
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
      const currentRun = t.activeRunId ?? t.latestRunId ?? null
      if (t.threadId !== child.threadId || !directChild(parent, t)
        || page && currentRun !== run) {
        incomplete?.()
        return []
      }
      if (!page) remember?.(child.threadId)
      if (!t.pendingRequestCount || t.archived || t.settled || t.movedTo != null) return []
      run = currentRun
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

const CHILD_REQUEST_TYPES = new Set(['approval_request', 'user_input_request', 'secret_request'])

function approvalKeys(thread: Child & { activeRunId?: string | null; latestRunId?: string | null },
  items: ApprovalItem[]) {
  const runId = thread.activeRunId ?? thread.latestRunId ?? null
  return items.filter(i => CHILD_REQUEST_TYPES.has(i.type) && (i.runId ?? null) === runId
    && i.sourceThreadId === thread.threadId && i.visibility === 'local' && ['pending', 'waiting'].includes(i.status))
    .map(i => fingerprint([thread.threadId, runId, i.itemId]))
}

type BranchThreadHeader = {
  threadId: string
  projectId: string
  archived: boolean
  settled: boolean
  readOnly?: true | null
  branch?: string | null
  worktreePath?: string | null
  parentThreadId?: string | null
  relationshipToParent?: string | null
}

/**
 * Filter live unsettled threads for a branch scan.
 *
 * Delegated subagents (`relationshipToParent === 'subagent'`) running with shared
 * worktree isolation inherit their live parent root's `worktreePath` and `branch`.
 * Exclude only subagents whose full ancestor chain resolves to a live, non-read-only
 * root thread in the same project, worktree, and branch — and when the subagent is
 * busy, only if that root is also busy. Orphan subagents (parent settled/archived/
 * missing), forks, worktree-isolated subagents, busy subagents under idle roots, and
 * distinct roots sharing a worktree stay fail-closed.
 */
export function filterBranchThreadPages<T extends { thread: BranchThreadHeader }>(
  pages: readonly T[],
  projectId: string,
  branch: string,
  isBusy: (thread: T['thread']) => boolean,
): { matches: T[]; sharedWorktreeConflict: boolean } {
  const liveById = new Map<string, T>()
  for (const page of pages) {
    const item = page.thread
    if (item.archived || item.settled || item.projectId !== projectId) continue
    if (!liveById.has(item.threadId)) liveById.set(item.threadId, page)
  }
  const isOwnedSubagent = (item: T['thread']): boolean => {
    if (item.relationshipToParent !== 'subagent' || !item.parentThreadId) return false
    const seen = new Set<string>([item.threadId])
    let current: T['thread'] = item
    while (current.parentThreadId) {
      if (current.relationshipToParent !== 'subagent' || seen.has(current.parentThreadId)) return false
      seen.add(current.parentThreadId)
      const parent = liveById.get(current.parentThreadId)?.thread
      if (!parent || parent.readOnly) return false
      if ((parent.worktreePath ?? null) !== (item.worktreePath ?? null)) return false
      if ((parent.branch ?? null) !== (item.branch ?? null)) return false
      current = parent
    }
    if (isBusy(item) && !isBusy(current)) return false
    return true
  }
  const matches: T[] = []
  const worktrees = new Set<string>()
  const shared = new Set<string>()
  for (const page of liveById.values()) {
    const item = page.thread
    if (isOwnedSubagent(item)) continue
    if (!item.readOnly && item.worktreePath) {
      if (worktrees.has(item.worktreePath)) shared.add(item.worktreePath)
      worktrees.add(item.worktreePath)
    }
    if (item.branch === branch) matches.push(page)
  }
  const sharedWorktreeConflict = matches.some(p => shared.has(p.thread.worktreePath ?? ''))
  return { matches, sharedWorktreeConflict }
}
