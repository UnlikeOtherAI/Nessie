import type { Prisma } from '@prisma/client'
import { randomUUID } from 'node:crypto'

import {
  GoalMetadataSchema,
  TICKET_WORK_PURPOSE,
  parseAgentId,
  parseChannelId,
  parseOrganizationId,
  parseProjectId,
  parseRunId,
  parseTaskId,
  parseTeamId,
  parseThreadId,
  parseUserId,
  withActionContext,
  type AuthorizedActionContext,
  type UoaSessionIdentity,
} from '@nessie/schemas'

import { enqueueRunExecution, findTicketWorkRunLineage } from '@nessie/db'

/**
 * Starting one agent run from a kickoff message that already exists.
 *
 * The run, its task and the execution job are one act, and three callers make
 * it: a trigger firing, a board watcher being told a ticket moved, and a
 * DeepWater delivery waking the agent that asked for a research. Only the
 * provenance differs — a trigger carries its delivery, a watcher nothing, a
 * wake the principal its Personal Assistant presence speaks for — so that is
 * all this takes as options.
 *
 * The caller owns everything before this: the kickoff message and the
 * per-(agent, thread) claim. This runs only on `claimed`.
 */
/**
 * The actor context an unattended agent run carries.
 *
 * One builder, because a trigger firing and a board watcher waking are the same
 * kind of run: nobody is at the keyboard, the agent acts as itself, and the
 * tenant comes from the work rather than from a session.
 */
export const buildAgentActorContext = (input: {
  agentId: string
  channelId: string
  effectiveUserId?: string | null
  organizationId: string
  projectId?: string | null
  teamId?: string | null
  threadId: string
  // Omitted while the (agent, thread) slot claim is still unresolved: the
  // pending-marker path has no task, and the claimed path injects the fresh
  // task id via withActionContext once the task exists.
  taskId?: string
  source: string
  authorizerOrigin?: import('@nessie/schemas').HumanAuthorizationOrigin
  /**
   * The creator's UOA team, replayed from the trigger's launch origin.
   * A fire has no session, so without this the Ledger signer has no identity
   * to verify and every scheduled run fails before dispatch.
   */
  uoaIdentity?: UoaSessionIdentity
}): AuthorizedActionContext => ({
  actor: {
    actorId: input.agentId,
    actorType: 'agent',
    roles: ['system'],
  },
  actionContext: {
    agentId: parseAgentId(input.agentId),
    channelId: parseChannelId(input.channelId),
    // When a scheduled task was created by a specific user (e.g. via the
    // schedule_task tool, including the personal assistant acting for its
    // owner), run as that user so memory scoping and "act as user" tools
    // behave the same as the original conversation.
    ...(input.effectiveUserId
      ? { effectiveUserId: parseUserId(input.effectiveUserId) }
      : {}),
    purpose: input.source,
    ...(input.authorizerOrigin ? { authorizerOrigin: input.authorizerOrigin } : {}),
    requestId: randomUUID(),
    ...(input.uoaIdentity ? { uoaIdentity: input.uoaIdentity } : {}),
    threadId: parseThreadId(input.threadId),
    ...(input.taskId ? { taskId: parseTaskId(input.taskId) } : {}),
  },
  tenant: {
    organizationId: parseOrganizationId(input.organizationId),
    projectId: input.projectId ? parseProjectId(input.projectId) : undefined,
    teamId: input.teamId ? parseTeamId(input.teamId) : undefined,
  },
})

export const startAgentRun = async (
  tx: Prisma.TransactionClient,
  input: {
    actorContext: AuthorizedActionContext
    agentId: string
    channelId: string
    messageId: string
    organizationId: string
    /**
     * The person a Personal Assistant presence speaks for in a shared room —
     * the same principal the caller claimed the (agent, principal, thread)
     * slot with. Omitted for an ordinary binding or a PA DM.
     */
    principalUserId?: string
    /** What the task is for, in a person's words. Truncated for the row. */
    purpose: string
    threadId: string
    triggerId?: string
    triggerDeliveryId?: string
    launchParentRunId?: string
    restartOfRunId?: string
    workflow?: { runId: string; version: number; path: string }
  },
): Promise<{ runId: string; taskId: string }> => {
  const goalWork = input.actorContext.actionContext.ticketWorkId
    ? await findTicketWorkRunLineage(tx, { ...input, workId: input.actorContext.actionContext.ticketWorkId }) : null
  const ticketWorkRun = input.actorContext.actionContext.purpose === TICKET_WORK_PURPOSE
  if (ticketWorkRun && (!goalWork || input.actorContext.actor.actorType !== 'agent'
    || input.actorContext.actor.actorId !== input.agentId || input.actorContext.actionContext.effectiveUserId)) {
    throw new Error('TICKET_WORK_INVALID_RUN_LINEAGE')
  }
  const goal = goalWork?.goalMetadata ? GoalMetadataSchema.parse(goalWork.goalMetadata) : null
  const run = await tx.run.create({
    data: {
      agentId: input.agentId,
      ...(ticketWorkRun && goalWork ? { ticketWorkId: goalWork.id } : {}),
      ...(goal && goalWork ? { goalOwnerKind: 'ticket_work', goalOwnerId: goalWork.id,
        goalRevision: goalWork.goalRevision, goalBudgetRootRunId: goal.budgetRootRunId } : {}),
      ...(input.principalUserId ? { principalUserId: input.principalUserId } : {}),
      // A fire is a standalone contribution to the room, not an answer owed to
      // whoever last spoke. Stamped structurally from the fact that nobody
      // asked, never judged from content. This must stay paired with a
      // `system` kickoff: a hidden root plus default-thread placement would
      // bury the run under an invisible message and drop it out of the feed.
      // A kickoff that is itself a reply (a DeepWater wake under its research
      // card) still answers in that reply thread: placement follows the
      // kickoff's root first (`resolveReplyRootMessageId`).
      replyPlacement: 'channel',
      status: 'pending',
      threadId: input.threadId,
      // The kickoff is this run's trigger, as on the drained path, so a
      // redelivered claim for the same kickoff is recognised as a duplicate.
      triggerMessageId: input.messageId,
      ...(input.restartOfRunId ? { restartOfRunId: input.restartOfRunId } : {}),
      ...(input.launchParentRunId ? { launchParentRunId: input.launchParentRunId } : {}),
      ...(input.triggerDeliveryId ? { triggerDeliveryId: input.triggerDeliveryId } : {}),
      ...(input.triggerId ? { triggerId: input.triggerId } : {}),
    },
    select: { id: true },
  })

  if (input.workflow) {
    const { runId, version, path } = input.workflow
    const actor = input.actorContext
    const count = await tx.$executeRaw`
      INSERT INTO workflow_agent_requests
        (run_id, workflow_run_id, message_id, agent_id, thread_id, delegated_actor_id, grant_id, request_path)
      SELECT ${run.id}::uuid, w.id, ${input.messageId}::uuid, ${input.agentId}::uuid, ${input.threadId}::uuid,
        w.delegated_actor_id, w.grant_id, ${path}
      FROM workflow_runs_v2 w
      JOIN workflow_installations_v2 i ON i.id = w.installation_id AND i.revision_id = w.revision_id
      JOIN workflow_revisions v ON v.id = w.revision_id
      JOIN workflow_definitions d ON d.id = v.definition_id
      WHERE w.id = ${runId}::uuid AND w.version = ${version} AND w.status = 'running'
        AND d.team_id = ${actor.tenant.teamId}::uuid AND d.organization_id = ${input.organizationId}::uuid
        AND w.delegated_actor_id = ${actor.actionContext.effectiveUserId}::uuid
        AND i.revoked_at IS NULL AND (w.event = 'manual' OR
          (i.grant_id = w.grant_id AND i.responsible_actor_id = w.delegated_actor_id))
      FOR SHARE OF w, i`
    if (!count) throw new Error('WORKFLOW_AGENT_AUTHORITY_CHANGED')
  }

  const task = await tx.task.create({
    data: {
      agentId: input.agentId,
      organizationId: input.organizationId,
      purpose: input.purpose.slice(0, 200),
      runId: run.id,
      status: 'inbox',
    },
    select: { id: true },
  })

  await enqueueRunExecution(
    tx,
    {
      actorContext: withActionContext(input.actorContext, { taskId: parseTaskId(task.id) }),
      agentId: parseAgentId(input.agentId),
      ...(input.principalUserId ? { principalUserId: input.principalUserId } : {}),
      messageId: input.messageId,
      runId: parseRunId(run.id),
      taskId: parseTaskId(task.id),
      threadId: parseThreadId(input.threadId),
    },
    `run:${run.id}`,
  )

  return { runId: run.id, taskId: task.id }
}
