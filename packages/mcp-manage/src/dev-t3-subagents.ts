import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { DevT3Client } from './dev-t3-client.js'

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

type Parent = { projectId: string; threadId: string; latestRunId?: string | null; childOrigins?: Set<string> }
type Child = { projectId: string; threadId: string; parentThreadId?: string | null
  relationshipToParent?: string | null }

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
type Page = Awaited<ReturnType<DevT3Client['read']>>
async function activeOrigin(client: DevT3Client, parent: Page['thread'], child: Child) {
  const runId = parent.activeRunId
  const command = child.threadId.slice(threadPrefix.length)
  if (!runId || parent.latestRunId !== runId || parent.pendingBackgroundTasks
    || !child.threadId.startsWith(threadPrefix) || !command) return false
  const itemId = 'turn-item:delegated-task:' + command
  const { thread, items } = await client.read(parent.threadId, { itemId, limit: 1 }, 50, 5000)
  if (thread.projectId !== parent.projectId || thread.activeRunId !== runId || thread.latestRunId !== runId
    || thread.movedTo || thread.archived || thread.settled || thread.pendingBackgroundTasks) return false
  const [item] = items
  return items.length === 1 && item?.type === 'subagent' && item.runId === runId
    && item.itemId === itemId && item.subagentId === nodePrefix + command
    && item.sourceThreadId === parent.threadId && item.visibility === 'local'
    && ['running', 'waiting', 'pending'].includes(item.status)
}

export async function verifiedApprovalKeys(client: DevT3Client, parent: Page['thread'], listed: Child[]) {
  const origins = parent.childOrigins
  const matching = listed.filter(c => directChild(parent, c) && (origins
    ? origins.has(fingerprint([c.threadId, parent.latestRunId])) : c.threadId.startsWith(threadPrefix))).slice(0, 8)
  return (await Promise.all(matching.map(async child => {
    if (!origins && !await activeOrigin(client, parent, child)) return []
    const { thread: t, items } = await client.read(child.threadId, { limit: 100 }, 50, 5000)
    if (!directChild(parent, t) || !t.pendingRequestCount || t.archived || t.settled || t.movedTo) return []
    return approvalKeys(t, items)
  }).map(request => request.catch(() => [])))).flat()
}

type ApprovalItem = { type: string; runId?: string | null; sourceThreadId: string; visibility: string
  status: string; itemId: string }

function approvalKeys(thread: Child & { activeRunId?: string | null }, items: ApprovalItem[]) {
  return items.filter(i => i.type === 'approval_request' && (i.runId ?? null) === (thread.activeRunId ?? null)
    && i.sourceThreadId === thread.threadId && i.visibility === 'local' && ['pending', 'waiting'].includes(i.status))
    .map(i => fingerprint([thread.threadId, thread.activeRunId, i.itemId]))
}
