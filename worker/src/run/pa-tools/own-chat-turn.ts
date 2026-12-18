import { Prisma, type PrismaClient } from '@prisma/client'
import { steeredMessageIdsOfRun } from '@nessie/db'
import { isJsonRecord } from '@nessie/runtime'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { liveRequesterOf } from '../execute/requester-authority.js'
import { isPersonsOwnTurn, loadTurnMessages } from '../project-operator-admission.js'

/**
 * The one rule for "the person's own chat turn", read by the ticket steer
 * (`ticket-steer-forward.ts`) and by `agent_conversation_move`
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → D2 "Answering",
 * D3).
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
 * pressed by them. A trigger fire, a schedule, channel policy work, a
 * delegation, an agent's post and somebody else's message have no such root
 * and stay refused.
 *
 * Every message of the turn is the person's own composer message: the run's
 * own, its batch, every message a drain folded into any run of the lineage and
 * every chat message steered into one. A message a connected app (a program
 * connected over MCP) sends for the person counts as theirs: the person gave
 * the app the right to write in their conversations, the message carries
 * their authorship, and the run it starts acts as them. The app's credential,
 * which each message's own receipt keeps through a Restart, is for the audit
 * rows alone: it admits and refuses nothing.
 *
 * A Clients email request (`clientsEmailRequest`) is no chat message, whoever
 * sent it: an app allowed to work in Clients alone sends it in the person's
 * name, and that is not the right to write in their conversations. The key
 * alone refuses, so a malformed one does too.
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
  /** The connected app whose message the delivery admitted. */
  deliveryAgentCredentialId: string | null
  /** The connected app of the latest message, by when it was sent, drained or steered into this run by an app. */
  drainedAgentCredentialId: string | null
}

/** Restarts and Continues stack; a lineage deeper than this is not a person's turn. */
const MAX_LINEAGE = 32

/** The run and the runs it replays, through `restart_of_run_id` and `continuation_of_run_id`, in one read. */
export const readTurnChain = (db: Db, runId: string): Promise<TurnChainRow[]> => db.$queryRaw<TurnChainRow[]>(Prisma.sql`
  WITH RECURSIVE chain AS (
    SELECT r.id, r.agent_id, r.thread_id, r.trigger_message_id, r.trigger_id, r.trigger_delivery_id,
      r.restart_of_run_id, r.continuation_of_run_id, r.principal_user_id, r.drained_message_ids,
      r.drained_trigger_delivery_ids,
      1 AS depth, ARRAY[r.id] AS path, false AS cycle
    FROM runs r WHERE r.id = ${runId}::uuid
    UNION ALL
    SELECT p.id, p.agent_id, p.thread_id, p.trigger_message_id, p.trigger_id, p.trigger_delivery_id,
      p.restart_of_run_id, p.continuation_of_run_id, p.principal_user_id, p.drained_message_ids,
      p.drained_trigger_delivery_ids,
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
    d.payload->>'actorId' AS "deliveryActorId", d.payload->>'threadId' AS "deliveryThreadId",
    d.payload->>'agentCredentialId' AS "deliveryAgentCredentialId",
    (SELECT t.payload->>'agentCredentialId' FROM agent_trigger_deliveries t
      WHERE t.id = ANY(chain.drained_trigger_delivery_ids) AND t.source = 'explicit_human_start'
        AND t.payload->>'kind' = 'conversation_message' AND t.payload->>'agentCredentialId' IS NOT NULL
      ORDER BY (SELECT m.created_at FROM messages m WHERE m.id = (t.payload->>'subjectId')::uuid) DESC NULLS LAST,
        array_position(chain.drained_trigger_delivery_ids, t.id) DESC
      LIMIT 1) AS "drainedAgentCredentialId"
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

/**
 * The connected app an audit row names: the one that sent the latest message
 * drained or steered into the turn (the runs of a lineage follow each other,
 * so the nearest one's is the latest), else the one whose message the turn
 * answers.
 */
const agentCredentialOf = (chain: readonly TurnChainRow[]): string | null =>
  chain.find((row) => row.drainedAgentCredentialId !== null)?.drainedAgentCredentialId
  ?? chain.at(-1)?.deliveryAgentCredentialId ?? null

export type OwnChatTurn =
  | {
    kind: 'own'
    /** Every chat message of the turn, the run's own first. */
    messageIds: string[]
    /** Thought steers any run of the turn took (`taken_at`). */
    thoughtsTaken: number
    /** The reply anchor stored on the run row. */
    storedAnchor: string | null
    /** The connected app to name in an audit row (`agentCredentialOf`), or the run's own. */
    agentCredentialId: string | undefined
  }
  /** Not the person's own live chat turn. */
  | { kind: 'not_own' }

const NOT_OWN: OwnChatTurn = { kind: 'not_own' }

/** Startup and dispatch check the same receipt chain and every contributing message's authorship. */
export const readOwnTurnMessages = async (
  prisma: PrismaClient,
  job: { id: string; threadId: string; messageId: string; batchMessageIds?: readonly string[] | undefined
    resumedByUserId?: string | undefined },
  agentId: string,
  userId: string,
) => {
  const chain = await readTurnChain(prisma, job.id)
  if (!turnLeadsToOwnMessage(chain, { userId, messageId: job.messageId, threadId: job.threadId,
    agentId })) return null

  const run = chain[0]!
  // Everything the person put into this turn, on this run and every earlier run of it.
  const runIds = chain.map((row) => row.id)
  const steered = await Promise.all(runIds.map((runId) => steeredMessageIdsOfRun(prisma, runId)))
  const messageIds = [...new Set([job.messageId, ...(job.batchMessageIds ?? []),
    ...chain.flatMap((row) => row.drainedMessageIds), ...steered.flat()])]
  const messages = await loadTurnMessages(prisma, messageIds)
  if (!isPersonsOwnTurn({ actorId: userId, messageId: job.messageId, threadId: job.threadId,
    batchMessageIds: messageIds, run, resumedByUserId: job.resumedByUserId ?? null, messages })) return null
  if (messages.some(({ metadata }) => isJsonRecord(metadata) && 'clientsEmailRequest' in metadata)) return null

  return { runIds, messageIds, chain }
}

/** Whether this run is `userId`'s own live chat turn, and what they put into it. */
export const personsOwnChatTurn = async (
  context: BuiltinToolRuntimeContext,
  userId: string,
): Promise<OwnChatTurn> => {
  const { prisma, run: job } = context
  const { actor, actionContext } = context.actorContext
  if (job.interactive !== true || actor.actorType !== 'user' || actor.actorId !== userId) return NOT_OWN
  // A handoff or system purpose, or a run acting for somebody else.
  if (actionContext.purpose
    || (actionContext.effectiveUserId && actionContext.effectiveUserId !== userId)) return NOT_OWN
  if (job.resumedByUserId && job.resumedByUserId !== userId) return NOT_OWN
  // A confined email-trigger reply or a Sentry triage run answers no chat turn.
  if (context.runContext?.emailTriggerReply || context.runContext?.sentryTriageScope) return NOT_OWN
  const asker = context.consumedSources ? liveRequesterOf(context.consumedSources, context.actorContext) : null
  if (!asker || asker.userId !== userId || asker.messageId !== job.messageId) return NOT_OWN

  const run = await prisma.run.findFirst({
    where: { id: job.id, threadId: job.threadId, agentId: context.agentId, status: 'running', cancelRequestedAt: null,
      triggerMessageId: job.messageId, delegationInvocationId: null, launchParentRunId: null, ticketWorkId: null },
    select: { triggerMessageId: true, replyRootMessageId: true, continuationOfRunId: true, restartOfRunId: true },
  })
  if (!run) return NOT_OWN
  const turn = await readOwnTurnMessages(prisma, job, context.agentId, userId)
  if (!turn) return NOT_OWN
  const { runIds, messageIds, chain } = turn
  const thoughtsTaken = await prisma.runSteeringInput.count({
    where: { runId: { in: runIds }, takenAt: { not: null } },
  })
  return { kind: 'own', messageIds, thoughtsTaken, storedAnchor: run.replyRootMessageId,
    agentCredentialId: agentCredentialOf(chain) ?? actionContext.agentCredentialId }
}
