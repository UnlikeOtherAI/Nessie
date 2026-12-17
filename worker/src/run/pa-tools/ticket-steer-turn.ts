import { Prisma, type PrismaClient } from '@prisma/client'
import { steeredMessageIdsOfRun } from '@nessie/db'
import { isPersonAuthoredMessageMetadata } from '@nessie/schemas'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { liveRequesterOf } from '../execute/requester-authority.js'
import { isPersonsOwnTurn, loadTurnMessages } from '../project-operator-admission.js'

/**
 * Whether a run is a person's own chat turn of exactly one typed message, as
 * the ticket steer writer needs it (docs/plans/2026-12-17-agent-conversation-organisation.md
 * → D2 "Answering"; `ticket-steer-forward.ts`).
 *
 * Every chat message a person sends is admitted with a manual trigger and a
 * delivery of its own (`admitConversationMessage`: source
 * `explicit_human_start`, kind `conversation_message`, naming the message and
 * its sender), and a Restart is admitted with a `run_restart` delivery naming
 * who pressed it and the run it replays. So a chat run carries a trigger and a
 * delivery; what makes it the person's own turn is which. The run's lineage —
 * through Restarts and Continues, each in the same agent, thread and
 * principal, all replaying the same message — must lead to that message's own
 * `conversation_message` delivery, by this person; every Restart on the way
 * must have been pressed by them, and the run itself, if it replays another,
 * pressed by them (`isPersonsOwnTurn`). A trigger fire, a schedule, channel
 * policy work, a delegation, an agent's post and somebody else's message have
 * no such root and stay refused.
 *
 * One message: the turn's own, every message a drain or batch folded into any
 * run of the lineage, every chat message steered into one, and every thought
 * steer one of them took (`taken_at`). Any second one means the person wrote
 * again, and which words they meant cannot be told.
 */

type Db = Pick<PrismaClient, '$queryRaw'>

/** One run of a turn's lineage, nearest first, with its own delivery. */
export type TurnChainRow = {
  id: string
  agentId: string
  threadId: string
  triggerMessageId: string | null
  triggerId: string | null
  triggerDeliveryId: string | null
  restartOfRunId: string | null
  continuationOfRunId: string | null
  principalUserId: string | null
  drainedMessageIds: string[]
  /** The run was already in the lineage: its ancestry loops. */
  cycle: boolean
  deliverySource: string | null
  deliveryStatus: string | null
  deliveryTriggerId: string | null
  deliveryKind: string | null
  deliverySubjectId: string | null
  deliveryActorId: string | null
  deliveryThreadId: string | null
}

/** Restarts and Continues stack; a lineage deeper than this is not a person's turn. */
const MAX_LINEAGE = 32

/** The run and the runs it replays, through `restart_of_run_id` and `continuation_of_run_id`, in one read. */
export const readTurnChain = (db: Db, runId: string): Promise<TurnChainRow[]> => db.$queryRaw<TurnChainRow[]>(Prisma.sql`
  WITH RECURSIVE chain AS (
    SELECT r.id, r.agent_id, r.thread_id, r.trigger_message_id, r.trigger_id, r.trigger_delivery_id,
      r.restart_of_run_id, r.continuation_of_run_id, r.principal_user_id, r.drained_message_ids,
      1 AS depth, ARRAY[r.id] AS path, false AS cycle
    FROM runs r WHERE r.id = ${runId}::uuid
    UNION ALL
    SELECT p.id, p.agent_id, p.thread_id, p.trigger_message_id, p.trigger_id, p.trigger_delivery_id,
      p.restart_of_run_id, p.continuation_of_run_id, p.principal_user_id, p.drained_message_ids,
      chain.depth + 1, chain.path || p.id, p.id = ANY(chain.path)
    FROM chain JOIN runs p ON p.id = COALESCE(chain.restart_of_run_id, chain.continuation_of_run_id)
    WHERE NOT chain.cycle AND chain.depth < ${MAX_LINEAGE}
  )
  SELECT chain.id::text AS id, chain.agent_id::text AS "agentId", chain.thread_id::text AS "threadId",
    chain.trigger_message_id::text AS "triggerMessageId", chain.trigger_id::text AS "triggerId",
    chain.trigger_delivery_id::text AS "triggerDeliveryId", chain.restart_of_run_id::text AS "restartOfRunId",
    chain.continuation_of_run_id::text AS "continuationOfRunId", chain.principal_user_id::text AS "principalUserId",
    chain.drained_message_ids::text[] AS "drainedMessageIds", chain.cycle,
    d.source AS "deliverySource", d.status::text AS "deliveryStatus", d.trigger_id::text AS "deliveryTriggerId",
    d.payload->>'kind' AS "deliveryKind", d.payload->>'subjectId' AS "deliverySubjectId",
    d.payload->>'actorId' AS "deliveryActorId", d.payload->>'threadId' AS "deliveryThreadId"
  FROM chain LEFT JOIN agent_trigger_deliveries d ON d.id = chain.trigger_delivery_id
  ORDER BY chain.depth`)

const startedBy = (row: TurnChainRow, kind: string, subjectId: string | null, userId: string): boolean =>
  row.deliverySource === 'explicit_human_start' && row.deliveryStatus === 'delivered'
  && row.deliveryTriggerId !== null && row.deliveryKind === kind && row.deliverySubjectId === subjectId
  && row.deliveryActorId === userId

/**
 * The lineage leads, through Restarts this person pressed and Continues, to
 * the conversation-message delivery of this very message by this person.
 * Every run of it is in the same agent, thread and principal and replays the
 * same message; a loop, a lineage cut short or too deep, or any other root is
 * refused.
 */
export const turnLeadsToOwnMessage = (
  chain: readonly TurnChainRow[],
  input: { userId: string; messageId: string; threadId: string; agentId: string },
): boolean => {
  const [first] = chain
  if (!first) return false
  for (const row of chain) {
    if (row.cycle || row.agentId !== input.agentId || row.threadId !== input.threadId
      || row.triggerMessageId !== input.messageId || row.principalUserId !== first.principalUserId) return false
    if (row.restartOfRunId && row.continuationOfRunId) return false
    if (row.restartOfRunId) {
      // A Restart's own receipt says who pressed it and which run it replays.
      if (!startedBy(row, 'run_restart', row.restartOfRunId, input.userId)) return false
      continue
    }
    if (row.continuationOfRunId) {
      // A Continue holds no receipt of its own: the run it continues does.
      if (row.triggerDeliveryId) return false
      continue
    }
    return startedBy(row, 'conversation_message', input.messageId, input.userId)
      && row.deliveryThreadId === input.threadId && row.triggerId === row.deliveryTriggerId
  }
  // The lineage stopped at a run it could not follow: a missing or too-deep ancestor.
  return false
}

export type OwnTypedTurn =
  | { kind: 'own'; content: string; attachments: number; rootMessageId: string | null; runAnchor: string | null }
  /** Not the person's own live chat turn. */
  | { kind: 'not_own' }
  /** Their turn, but they wrote more than one message in it. */
  | { kind: 'wrote_again' }
  /** Their one message carries a restricted source of its own. */
  | { kind: 'restricted' }

/** The one message the person typed that this turn answers, if the turn is theirs alone. */
export const personsOwnTypedTurn = async (
  context: BuiltinToolRuntimeContext,
  userId: string,
): Promise<OwnTypedTurn> => {
  const { prisma, run: job } = context
  const asker = context.consumedSources ? liveRequesterOf(context.consumedSources, context.actorContext) : null
  if (!asker || asker.userId !== userId || asker.messageId !== job.messageId) return { kind: 'not_own' }
  if (job.interactive !== true) return { kind: 'not_own' }
  if (job.resumedByUserId && job.resumedByUserId !== userId) return { kind: 'not_own' }
  const run = await prisma.run.findFirst({
    where: { id: job.id, threadId: job.threadId, agentId: context.agentId, status: 'running', cancelRequestedAt: null,
      triggerMessageId: job.messageId, delegationInvocationId: null, launchParentRunId: null, ticketWorkId: null },
    select: { triggerMessageId: true, replyRootMessageId: true, continuationOfRunId: true, restartOfRunId: true },
  })
  if (!run) return { kind: 'not_own' }
  const chain = await readTurnChain(prisma, job.id)
  if (!turnLeadsToOwnMessage(chain, { userId, messageId: job.messageId, threadId: job.threadId,
    agentId: context.agentId })) return { kind: 'not_own' }
  if (!isPersonsOwnTurn({ actorId: userId, messageId: job.messageId, threadId: job.threadId,
    batchMessageIds: job.batchMessageIds ?? null, run, resumedByUserId: job.resumedByUserId ?? null,
    messages: await loadTurnMessages(prisma, [job.messageId]) })) return { kind: 'not_own' }

  // Everything the person put into this turn, on this run and every earlier run of it.
  const runIds = chain.map((row) => row.id)
  const steered = await Promise.all(runIds.map((runId) => steeredMessageIdsOfRun(prisma, runId)))
  const turn = new Set([job.messageId, ...(job.batchMessageIds ?? []),
    ...chain.flatMap((row) => row.drainedMessageIds), ...steered.flat()])
  const thoughts = await prisma.runSteeringInput.count({ where: { runId: { in: runIds }, takenAt: { not: null } } })
  if (turn.size !== 1 || thoughts > 0) return { kind: 'wrote_again' }

  const message = await prisma.message.findFirst({
    where: { id: job.messageId, threadId: job.threadId, role: 'user', userId, deletedAt: null },
    select: { content: true, metadata: true, rootMessageId: true,
      _count: { select: { basisScopes: true, disclosureSources: true } } },
  })
  if (!message || !isPersonAuthoredMessageMetadata(message.metadata)) return { kind: 'not_own' }
  if (message._count.basisScopes > 0 || message._count.disclosureSources > 0) return { kind: 'restricted' }
  // `Attachment.messageId` is an app-enforced pointer, not a relation.
  const attachments = await prisma.attachment.count({ where: { messageId: job.messageId } })
  return { kind: 'own', content: message.content.trim(), attachments, rootMessageId: message.rootMessageId,
    runAnchor: run.replyRootMessageId }
}
