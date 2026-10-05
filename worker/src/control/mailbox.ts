import type { PrismaClient } from '@prisma/client'
import { Prisma } from '@prisma/client'
import {
  channelRoomTeamId,
  mailboxDeliveryRunSource,
  recordMailboxDeliveryRun,
  resolveChannelOwningTeamId,
  teamOrOrganizationScope,
} from '@nessie/db'
import { type PgRealtimeTransport } from '@nessie/runtime'
import {
  parseAgentId,
  parseChannelId,
  parseTaskId,
  parseThreadId,
  parseRunId,
} from '@nessie/schemas'
import type { FinancialBoundary, WsScope } from '@nessie/schemas'
import { ensureDefaultThread } from './channels.js'
import { buildMailboxActorContext } from './mailbox-actor-context.js'
import { enqueueRunExecution } from '../queue.js'
import { claimThreadRunOrPend } from '../run/thread-serialization.js'
import {
  BasisScopeSchema,
  PrivateConversationSourceSchema,
} from '../run/execute/disclosure-basis.js'
import { persistablePrivateConversationSources } from '../run/execute/private-conversation-source-storage.js'
import { authorizeTaskSetMailbox } from './task-set-mailbox.js'

const CLAIM_TIMEOUT_MS = 60_000

type ClaimedMailboxMessage = {
  actorId: string | null
  actorType: string | null
  attempts: number
  basis: unknown
  disclosureSources: unknown
  body: string
  channelId: string | null
  claimedAt: Date
  correlationId: string | null
  /** Peer delegation's boundary for the receiving run; null from every other producer. */
  financialBoundary: FinancialBoundary | null
  fromAgentId: string | null
  id: string
  organizationId: string
  planId: string | null
  planStepId: string | null
  peerDelegationDepth: number | null
  taskSetId: string | null
  subject: string | null
  threadId: string | null
  toAgentId: string
  uoaIdentity: unknown
  workflowRunId: string | null
  workflowStepRunId: string | null
}


/** The room, the agent, and the room's team (never the whole organisation). */
const buildScopes = (input: {
  agentId: string
  channelId: string
  organizationId: string
  teamId: string | null
}): WsScope[] => [
  teamOrOrganizationScope({ organizationId: input.organizationId, teamId: input.teamId }),
  {
    kind: 'channel',
    channelId: parseChannelId(input.channelId),
  },
  {
    kind: 'agent',
    agentId: parseAgentId(input.agentId),
  },
]

const claimNextMailboxMessage = async (
  prisma: PrismaClient,
): Promise<ClaimedMailboxMessage | null> => {
  const rows = await prisma.$queryRaw<ClaimedMailboxMessage[]>(
    Prisma.sql`
      WITH next_message AS (
        SELECT amm.id
        FROM "agent_mailbox_messages" AS amm
        WHERE amm."status" = 'queued'::"MailboxMessageStatus"
          AND amm."visible_at" <= now()
          AND amm."to_agent_id" IS NOT NULL
        ORDER BY amm."visible_at" ASC, amm."created_at" ASC
        FOR UPDATE SKIP LOCKED
        LIMIT 1
      )
      UPDATE "agent_mailbox_messages" AS amm
      SET
        "status" = 'processing'::"MailboxMessageStatus",
        "claimed_at" = now(),
        "attempts" = amm."attempts" + 1
      FROM next_message
      WHERE amm."id" = next_message."id"
      RETURNING
        amm."actor_id" AS "actorId",
        amm."actor_type" AS "actorType",
        amm."body" AS "body",
        amm."attempts" AS "attempts",
        amm."basis" AS "basis",
        amm."disclosure_sources" AS "disclosureSources",
        amm."channel_id" AS "channelId",
        amm."claimed_at" AS "claimedAt",
        amm."correlation_id" AS "correlationId",
        amm."financial_boundary"::text AS "financialBoundary",
        amm."from_agent_id" AS "fromAgentId",
        amm."id" AS "id",
        amm."organization_id" AS "organizationId",
        amm."plan_id" AS "planId",
        amm."plan_step_id" AS "planStepId",
        amm."peer_delegation_depth" AS "peerDelegationDepth",
        amm."task_set_id" AS "taskSetId",
        amm."subject" AS "subject",
        amm."thread_id" AS "threadId",
        amm."to_agent_id" AS "toAgentId",
        amm."uoa_identity" AS "uoaIdentity",
        amm."workflow_run_id" AS "workflowRunId",
        amm."workflow_step_run_id" AS "workflowStepRunId"
    `,
  )

  return rows[0] ?? null
}

const deadLetterMailboxMessage = async (
  prisma: PrismaClient,
  message: Pick<ClaimedMailboxMessage, 'attempts' | 'id'>,
): Promise<boolean> => {
  const result = await prisma.agentMailboxMessage.updateMany({
    where: {
      attempts: message.attempts,
      deliveredAt: null,
      id: message.id,
      status: 'processing',
    },
    data: {
      claimedAt: null,
      status: 'dead_letter',
    },
  })

  return result.count === 1
}

export const reclaimExpiredMailboxMessages = async (
  prisma: PrismaClient,
): Promise<number> => {
  const rows = await prisma.$executeRaw(
    Prisma.sql`
      UPDATE "agent_mailbox_messages"
      SET
        "status" = CASE
          WHEN "attempts" >= 3 THEN 'dead_letter'::"MailboxMessageStatus"
          ELSE 'queued'::"MailboxMessageStatus"
        END,
        "claimed_at" = NULL,
        "visible_at" = CASE
          WHEN "attempts" >= 3 THEN "visible_at"
          WHEN "attempts" = 1 THEN now() + interval '10 seconds'
          WHEN "attempts" = 2 THEN now() + interval '30 seconds'
          ELSE now() + interval '60 seconds'
        END
      WHERE "status" = 'processing'::"MailboxMessageStatus"
        AND "delivered_at" IS NULL
        AND "claimed_at" < ${new Date(Date.now() - CLAIM_TIMEOUT_MS)}
    `,
  )

  return Number(rows)
}

const resolveMailboxActorType = (message: ClaimedMailboxMessage): 'agent' | 'service' | 'user' => {
  if (message.actorType === 'agent' || message.actorType === 'service' || message.actorType === 'user') {
    return message.actorType
  }

  return 'agent'
}

export const dispatchNextMailboxMessage = async (
  prisma: PrismaClient,
  realtimeTransport: PgRealtimeTransport,
): Promise<boolean> => {
  const message = await claimNextMailboxMessage(prisma)
  if (!message) {
    return false
  }
  if (message.taskSetId) {
    try {
      if (await authorizeTaskSetMailbox(prisma, { ...message, taskSetId: message.taskSetId }) === 'paused') {
        await prisma.agentMailboxMessage.updateMany({ where: { id: message.id, status: 'processing' }, data: {
          status: 'queued', claimedAt: null, attempts: { decrement: 1 }, visibleAt: new Date(Date.now() + 30_000),
        } })
        return true
      }
    } catch {
      await deadLetterMailboxMessage(prisma, message)
      return true
    }
  }

  const targetThreadId =
    message.threadId ??
    (message.channelId ? await ensureDefaultThread(prisma, message.channelId) : null)

  if (!targetThreadId) {
    await deadLetterMailboxMessage(prisma, message)
    return true
  }

  const thread = await prisma.thread.findUnique({
    where: { id: targetThreadId },
    select: {
      channelId: true,
      channel: {
        select: {
          organizationId: true,
          projectId: true,
          teamId: true,
          project: { select: { teamId: true } },
        },
      },
    },
  })
  if (!thread) {
    await deadLetterMailboxMessage(prisma, message)
    return true
  }
  if (thread.channel.organizationId !== message.organizationId) {
    await deadLetterMailboxMessage(prisma, message)
    return true
  }
  if (message.channelId && message.channelId !== thread.channelId) {
    await deadLetterMailboxMessage(prisma, message)
    return true
  }

  const binding = await prisma.agentBinding.findFirst({
    where: {
      agentId: message.toAgentId,
      channelId: thread.channelId,
    },
    select: { id: true },
  })
  if (!binding) {
    await deadLetterMailboxMessage(prisma, message)
    return true
  }

  const spawnedEvent =
    message.fromAgentId &&
    thread.channel.organizationId &&
    ({
      agentId: message.fromAgentId,
      channelId: thread.channelId,
      organizationId: thread.channel.organizationId,
    } as const)

  const publishPayload = await prisma.$transaction(async (tx) => {
    // Peer delegation and task-set finalization explicitly carry a source
    // chain. Other producers retain their historical empty-basis semantics.
    // The prompt basis is then admitted by run-job and conversation loading
    // into the target's ConsumedSourceSink on every retry and resume.
    const carriesBasis = message.peerDelegationDepth != null || message.taskSetId != null
    const basis = !carriesBasis
      ? []
      : BasisScopeSchema.array().parse(message.basis)
    const disclosureSources = !carriesBasis
      ? []
      : PrivateConversationSourceSchema.array().parse(message.disclosureSources)
    const promptMessage = await tx.message.create({
      data: {
        clientMessageId: `mailbox:${message.id}`,
        ...(message.peerDelegationDepth != null ? { metadata: {
          agentConversationDelivery: { hop: message.peerDelegationDepth },
        } } : {}),
        content: message.body,
        // Peer mail is automation. It becomes a hidden trigger rather than a
        // human-visible message, because its brief can carry restricted source
        // material into the target run.
        role: 'system',
        threadId: targetThreadId,
      },
      select: { id: true },
    })
    if (basis.length > 0) {
      await tx.messageBasisScope.createMany({
        data: basis.map((scope) => ({
          messageId: promptMessage.id,
          organizationId: message.organizationId,
          scopeId: scope.scopeId,
          scopeType: scope.scopeType,
        })),
        skipDuplicates: true,
      })
    }
    const persistedSources = await persistablePrivateConversationSources(tx, disclosureSources)
    if (persistedSources.length > 0) {
      await tx.messageDisclosureSource.createMany({
        data: persistedSources.map((source) => ({
          messageId: promptMessage.id,
          organizationId: message.organizationId,
          sourceAuthorUserId: source.sourceAuthorUserId,
          sourceChannelId: source.sourceChannelId,
        })),
        skipDuplicates: true,
      })
    }

    const baseActorContext = buildMailboxActorContext({
      actorId: message.actorId ?? message.fromAgentId ?? message.toAgentId,
      actorType: resolveMailboxActorType(message),
      channelId: thread.channelId,
      organizationId: message.organizationId,
      projectId: thread.channel.projectId,
      targetAgentId: message.toAgentId,
      teamId: channelRoomTeamId(thread.channel),
      peerDelegationDepth: message.peerDelegationDepth,
      taskSetId: message.taskSetId,
      threadId: targetThreadId,
      uoaIdentity: message.uoaIdentity,
    })

    // Same per-(agent, thread) claim as chat replies and trigger fires: with
    // a run already in flight the delivery pends instead of spawning a
    // concurrent run, and later drains alone as its own follow-up. The mailbox
    // message is still marked delivered — the pending marker IS the durable
    // delivery, and it keeps the mailbox id so that follow-up is linked to the
    // plan or workflow step exactly as the run below would be.
    const claim = await claimThreadRunOrPend(tx, {
      agentId: message.toAgentId,
      threadId: targetThreadId,
      pending: {
        actorContext: baseActorContext,
        channelId: thread.channelId,
        ...(message.financialBoundary ? { financialBoundary: message.financialBoundary } : {}),
        // Agent-to-agent mail is automation, never a live human turn.
        interactive: false,
        mailboxMessageId: message.id,
        messageId: promptMessage.id,
      },
    })

    let run: { id: string } | null = null
    let task: { id: string } | null = null
    if (claim === 'claimed') {
      run = await tx.run.create({
        data: {
          agentId: message.toAgentId,
          // Peer delegation's: the sending run's child (docs/standards/financial-boundary.md).
          financialBoundary: message.financialBoundary,
          triggerMessageId: promptMessage.id,
          // The hidden peer brief has no visible root message. Its terminal
          // lifecycle result belongs in the channel, matching serialized mail.
          replyPlacement: 'channel',
          status: 'pending',
          threadId: targetThreadId,
        },
        select: { id: true },
      })

      task = await tx.task.create({
        data: {
          agentId: message.toAgentId,
          organizationId: message.organizationId,
          purpose: (message.subject ?? message.body).slice(0, 200),
          runId: run.id,
          status: 'inbox',
        },
        select: { id: true },
      })
      await tx.message.update({ where: { id: promptMessage.id }, data: {
        metadata: { mailboxReplyRunId: run.id,
          ...(message.peerDelegationDepth != null
            ? { agentConversationDelivery: { hop: message.peerDelegationDepth } } : {}),
        },
      } })
      if (basis.length > 0) {
        const runId = run.id
        await tx.runBasisScope.createMany({
          data: basis.map((scope) => ({
            organizationId: message.organizationId,
            runId,
            scopeId: scope.scopeId,
            scopeType: scope.scopeType,
          })),
          skipDuplicates: true,
        })
      }

      await enqueueRunExecution(
        tx,
        {
          actorContext: buildMailboxActorContext({
            actorId: message.actorId ?? message.fromAgentId ?? message.toAgentId,
            actorType: resolveMailboxActorType(message),
            channelId: thread.channelId,
            organizationId: message.organizationId,
            projectId: thread.channel.projectId,
            targetAgentId: message.toAgentId,
            teamId: channelRoomTeamId(thread.channel),
            peerDelegationDepth: message.peerDelegationDepth,
            taskSetId: message.taskSetId,
            taskId: task.id,
            threadId: targetThreadId,
            uoaIdentity: message.uoaIdentity,
          }),
          agentId: parseAgentId(message.toAgentId),
          messageId: promptMessage.id,
          ...mailboxDeliveryRunSource(message),
          promptOverride: message.body,
          runId: parseRunId(run.id),
          taskId: parseTaskId(task.id),
          threadId: parseThreadId(targetThreadId),
        },
        `mailbox:${message.id}`,
      )
    }

    await tx.agentMailboxMessage.update({
      where: { id: message.id },
      data: {
        deliveredAt: new Date(),
        status: 'delivered',
      },
    })

    // The plan or workflow step this mail was sent for learns its run here
    // when the delivery claimed the slot, and in the drain when it pended.
    if (run && task) {
      await recordMailboxDeliveryRun(tx, {
        agentId: message.toAgentId,
        mailboxMessageId: message.id,
        runId: run.id,
        step: message,
        taskId: task.id,
      })
    }

    const childAgent = await tx.agent.findUnique({
      where: { id: message.toAgentId },
      select: { parentAgentId: true },
    })
    return {
      messageId: promptMessage.id,
      spawned:
        run && task &&
        childAgent?.parentAgentId === message.fromAgentId && spawnedEvent
          ? {
              childId: parseAgentId(message.toAgentId),
              parentId: parseAgentId(spawnedEvent.agentId),
              scopes: buildScopes({
                ...spawnedEvent,
                teamId: await resolveChannelOwningTeamId(tx, {
                  channelId: spawnedEvent.channelId, organizationId: spawnedEvent.organizationId,
                }),
              }),
              taskId: parseTaskId(task.id),
              threadId: parseThreadId(targetThreadId),
            }
          : null,
    }
  })

  if (!publishPayload) {
    return true
  }

  if (publishPayload.spawned) {
    await realtimeTransport.publishWs(publishPayload.spawned.scopes, {
      data: {
        childId: publishPayload.spawned.childId,
        messageId: publishPayload.messageId,
        parentId: publishPayload.spawned.parentId,
        taskId: publishPayload.spawned.taskId,
        threadId: publishPayload.spawned.threadId,
      },
      event: 'agent.spawned',
    })
  }

  return true
}
