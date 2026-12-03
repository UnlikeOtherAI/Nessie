import type { Prisma } from '@prisma/client'
import { z } from 'zod'

export type DeliveryDecision = 'observe' | 'hold' | 'authorize_merge' | 'done'
export type DeliveryObservation = (sessionId: string, decision: DeliveryDecision,
  body: Record<string, unknown>) => Promise<string | undefined>

export const sha = z.string().regex(/^[a-f0-9]{40}$/)
const target = z.object({
  sourceId: z.string(), connectionId: z.string(), repositoryId: z.number().int().positive(),
  pullNumber: z.number().int().positive(), target: z.literal('main'), head: sha,
})
const decision = z.object({ agentId: z.string(), runId: z.string(), at: z.string().datetime() })
export const deliveryReceipt = z.object({
  repository: target.pick({ sourceId: true, connectionId: true, repositoryId: true, pullNumber: true }).optional(),
  hold: decision.optional(),
  approval: target.merge(decision).extend({ reviewerSessionId: z.string(), turn: z.number().int(),
    reviewEventId: z.string(), releaseCommentId: z.string().optional() }).optional(),
  merge: target.extend({ mergeCommit: sha, mergedAt: z.string(), mergedByGitHubId: z.number().int() }).optional(),
})
export type DeliveryReceipt = z.infer<typeof deliveryReceipt>

export const approvedTurn = (body: Record<string, unknown>, url: string, head: string): number | null => {
  const result = z.object({ sessionId: z.string(), status: z.literal('waiting_for_input'), turn: z.number().int().positive(),
    queuedMessages: z.literal(0).optional(), backgroundTasks: z.literal(0).optional(),
    pendingNotice: z.literal('').optional(),
    lastResult: z.object({ text: z.string(), isError: z.literal(false), permissionDenials: z.array(z.unknown()).max(0) }),
  }).safeParse(body)
  return result.success && result.data.lastResult.text.trim() === `APPROVED ${url} ${head}` ? result.data.turn : null
}

export const ctoReviewEvent = async (tx: Prisma.TransactionClient, taskId: string, workId: string, agentId: string) => {
  const latest = await tx.taskEvent.findFirst({ where: { taskId, eventType: 'status_changed' },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true, payload: true } })
  const author = z.object({ to: z.literal('review'), by: z.literal(`agent:${agentId}`),
    origin: z.object({ kind: z.literal('agent'), agentId: z.literal(agentId), runId: z.string().uuid() }),
  }).safeParse(latest?.payload)
  if (!latest || !author.success) return null
  return await tx.run.count({ where: { id: author.data.origin.runId, agentId, ticketWorkId: workId } }) ? latest.id : null
}

/** A merge wakes this ticket once, through its ordinary durable reminder dispatcher. */
export const wakeOnMerge = async (tx: Prisma.TransactionClient, work: { id: string; threadId: string },
  agentId: string, runId: string) => {
  const note = 'GitHub confirmed the merge. Check the reviewed head, your authorization and any hold before deciding Done.'
  const data = { dueAt: new Date(), note, createdByRunId: runId }
  const pending = await tx.agentReminder.updateMany({ where: { workId: work.id, status: 'pending' }, data })
  if (!pending.count) await tx.agentReminder.create({ data: { ...data, workId: work.id, threadId: work.threadId, agentId } })
}
