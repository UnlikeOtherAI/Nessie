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

type Parent = { projectId: string; threadId: string; latestRunId?: string | null; childOrigins?: Set<string> }
type Child = { projectId: string; threadId: string; parentThreadId?: string | null; relationshipToParent?: string | null }

export function childOfTurn(parent: Parent, child: Child) {
  return child.projectId === parent.projectId && child.parentThreadId === parent.threadId
    && child.relationshipToParent === 'subagent'
    && parent.childOrigins?.has(fingerprint([child.threadId, parent.latestRunId])) === true
}

type ApprovalItem = { type: string; runId?: string | null; sourceThreadId: string; visibility: string
  status: string; itemId: string }

export function approvalKeys(thread: Child & { activeRunId?: string | null }, items: ApprovalItem[]) {
  return items.filter(i => i.type === 'approval_request' && (i.runId ?? null) === (thread.activeRunId ?? null)
    && i.sourceThreadId === thread.threadId && i.visibility === 'local' && ['pending', 'waiting'].includes(i.status))
    .map(i => fingerprint([thread.threadId, thread.activeRunId, i.itemId]))
}
