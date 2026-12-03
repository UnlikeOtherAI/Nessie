import type { Prisma } from '@prisma/client'
import { createHash, randomUUID } from 'node:crypto'
import { writeAuditEntryInTransaction } from '@nessie/db'
import { z } from 'zod'

export type DeliveryDecision = 'observe' | 'hold' | 'review_result' | 'authorize_merge' | 'done'
export type DeliveryResult = { success: boolean; output: string }
export type DeliveryObservation = (sessionId: string, decision: DeliveryDecision,
  body: Record<string, unknown>) => Promise<DeliveryResult | undefined>

export const sha = z.string().regex(/^[a-f0-9]{40}$/)
const target = z.object({
  sourceId: z.string(), connectionId: z.string(), epochId: z.string(), repositoryId: z.number().int().positive(),
  pullNumber: z.number().int().positive(), target: z.literal('main'), head: sha,
})
const decision = z.object({ agentId: z.string(), runId: z.string(), at: z.string().datetime() })
export const deliveryReceipt = z.object({
  polledAt: z.string().optional(),
  readSerial: z.number().int().optional(),
  appliedSerial: z.number().int().optional(),
  generation: z.string().optional(),
  reviewKey: z.string().uuid().optional(),
  reviewSessionId: z.string().optional(),
  openFindings: z.record(z.string(), z.string()).optional(),
  reviews: z.record(z.string(), z.object({ turn: z.number().int(), head: sha.nullable(), runId: z.string(),
    key: z.string().optional(), terminal: z.boolean().optional(), policy: z.string().optional(),
    provider: z.string().optional(), model: z.string().optional() })).optional(),
  repository: target.pick({
    sourceId: true, connectionId: true, epochId: true, repositoryId: true, pullNumber: true,
  }).optional(),
  hold: z.union([decision, z.object({
    userId: z.string().uuid(), commentId: z.string().uuid(), at: z.string().datetime() })]).optional(),
  approval: target.merge(decision).extend({ reviewerSessionId: z.string(), turn: z.number().int(),
    key: z.string().optional(), policy: z.string().optional(), checks: z.string().optional(),
    resolvedFindings: z.record(z.string(), z.string()).optional(),
    reviewEventId: z.string(), releaseCommentId: z.string().optional() }).optional(),
  merge: target.extend({ mergeCommit: sha, mergedAt: z.string(), mergedByGitHubId: z.number().int() }).optional(),
})
export type DeliveryReceipt = z.infer<typeof deliveryReceipt>
export type ReviewerPolicy = { provider: 'codex' | 'claude'; model: string; versionId: string }

export const publishedReviewerPolicy = (docs: readonly { role: string; markdown: string; versionId: string }[]) => {
  const identity = docs.find(doc => doc.role === 'identity')
  const declarations = identity?.markdown.split(/\r?\n/).filter(line => line.startsWith('Delivery reviewer:'))
  const match = declarations?.length === 1
    && /^Delivery reviewer: (codex|claude) ([a-zA-Z0-9._-]{1,96})$/.exec(declarations[0]!)
  return match && identity ? { provider: match[1] as ReviewerPolicy['provider'], model: match[2]!,
    versionId: identity.versionId } : undefined
}

export const invalidateReview = (receipt: DeliveryReceipt) => {
  delete receipt.approval
  delete receipt.reviewSessionId
  receipt.reviewKey = randomUUID()
}

export const auditDeliveryDecision = (tx: Prisma.TransactionClient, scope: {
  workId: string; taskId: string; organizationId: string; agentId: string; runId: string
}, action: 'hold' | 'authorize_merge', metadata: Prisma.InputJsonObject) =>
  writeAuditEntryInTransaction(tx, {
    action: `ticket_work.${action}`, actorId: scope.agentId, actorType: 'agent', organizationId: scope.organizationId,
    resourceType: 'ticket_work', resourceId: scope.workId, outcome: 'success',
    requestId: `ticket-work:${scope.workId}:${scope.runId}:${action}`,
    metadata: { ...metadata, taskId: scope.taskId, runId: scope.runId },
  })

export const reviewVerdict = (body: Record<string, unknown>, url: string, policy?: ReviewerPolicy) => {
  const result = z.object({ sessionId: z.string(), status: z.string(), turn: z.number().int().nonnegative(),
    agent: z.string().max(64).optional(), model: z.string().max(200).optional(),
    queuedMessages: z.number().optional(), backgroundTasks: z.number().optional(), pendingNotice: z.string().optional(),
    lastResult: z.object({ text: z.string(), isError: z.boolean(), subtype: z.string().optional(),
      providerModel: z.string().optional(), permissionDenials: z.array(z.unknown()) }).optional(),
  }).safeParse(body)
  if (!result.success) return null
  const { turn, lastResult, pendingNotice, queuedMessages, backgroundTasks } = result.data
  const prefix = `APPROVED ${url} `
  const text = lastResult?.text.trim() ?? ''
  const terminal = !['starting', 'working'].includes(result.data.status) && !queuedMessages && !backgroundTasks
  const parts = text.startsWith(prefix) ? text.slice(prefix.length).split(' ') : []
  const completed = policy && result.data.agent === policy.provider && lastResult?.providerModel === policy.model
    && lastResult.subtype === 'success' && !lastResult.isError && !lastResult.permissionDenials.length
    && result.data.status === 'waiting_for_input' && terminal && !pendingNotice
  const finding = completed && text && !text.startsWith(prefix)
    ? createHash('sha256').update(text).digest('hex') : undefined
  const head = completed && parts.length === 2 ? sha.safeParse(parts[0]).data : null
  const key = head ? z.string().uuid().safeParse(parts[1]).data : undefined
  return { turn, head: key && head ? head : null, terminal: Boolean(terminal),
    ...(finding ? { finding } : {}), ...(key ? { key } : {}), ...(policy ? { policy: policy.versionId } : {}),
    ...(result.data.agent ? { provider: result.data.agent } : {}),
    ...(lastResult?.providerModel ? { model: lastResult.providerModel } : {}) }
}

export const reviewBlocksDelivery = (receipt: DeliveryReceipt, reviewerId: string, head: string, turn: number) =>
  receipt.reviewSessionId !== reviewerId || receipt.reviews?.[reviewerId]?.head !== head
  || receipt.reviews[reviewerId]?.turn !== turn
  || !receipt.reviewKey || receipt.reviews[reviewerId]?.key !== receipt.reviewKey

/** A release must still be the requester's original session-authored comment at commit. */
export const holdRelease = async (tx: Prisma.TransactionClient,
  input: { taskId: string; requesterId: string; after: string; command: string }) => {
  const [comment] = await tx.$queryRaw<{ id: string }[]>`
    SELECT c.id FROM task_comments c JOIN task_events e
      ON e.task_id = c.task_id AND e.event_type = 'comment_added' AND e.payload->>'commentId' = c.id::text
    WHERE c.task_id = ${input.taskId}::uuid AND c.author_user_id = ${input.requesterId}::uuid
      AND c.author_agent_id IS NULL AND c.source_id IS NULL AND c.edited_at IS NULL AND c.deleted_at IS NULL
      AND c.body = ${input.command} AND c.created_at > ${new Date(input.after)}
      AND e.payload->>'by' = c.author_user_id::text AND e.payload->'origin'->>'kind' = 'session'
    ORDER BY c.created_at DESC, c.id LIMIT 1 FOR SHARE OF c`
  return comment?.id
}

export const ctoReviewEvent = async (tx: Prisma.TransactionClient, taskId: string, workId: string, agentId: string) => {
  const latest = await tx.taskEvent.findFirst({ where: { taskId, eventType: 'status_changed' },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true, payload: true } })
  const author = z.object({ to: z.literal('review'), by: z.literal(`agent:${agentId}`),
    origin: z.object({ kind: z.literal('agent'), agentId: z.literal(agentId), runId: z.string().uuid() }),
  }).safeParse(latest?.payload)
  if (!latest || !author.success) return null
  const actorRun = await tx.run.count({ where: { id: author.data.origin.runId, agentId, ticketWorkId: workId } })
  return actorRun ? latest.id : null
}

/** A merge wakes this ticket once, through its ordinary durable reminder dispatcher. */
export const wakeOnMerge = async (tx: Prisma.TransactionClient, work: { id: string; threadId: string },
  agentId: string, runId: string | null) => {
  const note = 'GitHub confirmed the merge. Check the reviewed head, your authorization and any hold before deciding Done.'
  const data = { dueAt: new Date(), note, createdByRunId: runId }
  const pending = await tx.agentReminder.updateMany({ where: { workId: work.id, status: 'pending' }, data })
  if (!pending.count) {
    await tx.agentReminder.create({ data: { ...data, workId: work.id, threadId: work.threadId, agentId } })
  }
}
