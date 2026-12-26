import { claimNextMailboxMessage, deadLetterMailboxMessage, type ClaimedMailboxMessage } from './mailbox-claims.js'
export { reclaimExpiredMailboxMessages } from './mailbox-claims.js'
import type { PrismaClient } from '@prisma/client'
import {
  channelRoomTeamId,
  mailboxDeliveryRunSource,
  IndependentRunAdmissionError, readRunAuthorityOrigin,
  recordMailboxDeliveryRun,
  resolveChannelOwningTeamId,
  teamOrOrganizationScope,
} from '@nessie/db'
import { consumeActorHumanAuthority, matchesCapturedHumanAuthority, type HumanAuthorityAdmission, type PgRealtimeTransport } from '@nessie/runtime'
import {
  parseAgentId,
  parseChannelId,
  parseTaskId,
  parseThreadId,
  parseRunId,
} from '@nessie/schemas'
import type { WsScope } from '@nessie/schemas'
import { ZodError } from 'zod'
import { TaskSetBlocked } from '../task-sets/state.js'
import { captureWorkerFault } from '../instrument.js'
import { TaskSetError, loadWorkflowExecutionActorContext } from '@nessie/team-admin'
import { ensureDefaultThread } from './channels.js'
import { buildMailboxActorContext } from './mailbox-actor-context.js'
import { createWorkerHumanAuthority, HumanAuthorityDeferredError } from '../run/human-authority.js'
import { enqueueRunExecution } from '../queue.js'
import { claimThreadRunOrPend } from '../run/thread-serialization.js'
import {
  BasisScopeSchema,
  PrivateConversationSourceSchema,
} from '../run/execute/disclosure-basis.js'
import { persistablePrivateConversationSources } from '../run/execute/private-conversation-source-storage.js'
import { authorizeTaskSetMailbox } from './task-set-mailbox.js'
import { settleUnsupportedWorkflowMail } from './workflow-mailbox-failure.js'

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

const resolveMailboxActorType = (message: ClaimedMailboxMessage): 'agent' | 'service' | 'user' => {
  if (message.actorType === 'agent' || message.actorType === 'service' || message.actorType === 'user') {
    return message.actorType
  }

  return 'agent'
}

export const dispatchNextMailboxMessage = async (
  prisma: PrismaClient,
  realtimeTransport: PgRealtimeTransport,
  humanAuthorityAdmission?: HumanAuthorityAdmission,
  onlyMessageId?: string,
): Promise<boolean> => {
  const message = await claimNextMailboxMessage(prisma, onlyMessageId)
  if (!message) {
    return false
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
      ...(message.originatingRunId ? {
        agent: { organizationId: message.organizationId, agentKind: 'shared', systemManaged: false },
      } : {}),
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

  let requesterIdentity = message.uoaIdentity
  if (message.workflowRunId && message.workflowStepRunId) {
    const source = await loadWorkflowExecutionActorContext(prisma, message.workflowRunId)
    const roomTeam = await resolveChannelOwningTeamId(prisma, {
      channelId: thread.channelId, organizationId: message.organizationId,
    })
    const sourceTeam = source.tenant.teamId ?? source.actionContext.teamId ?? null
    if (
      source.tenant.organizationId !== message.organizationId
      || !roomTeam
      || (sourceTeam !== null && sourceTeam !== roomTeam)
    ) {
      await deadLetterMailboxMessage(prisma, message)
      return true
    }
    if (message.actorType === 'user') {
      if (source.actor.actorType !== 'user' || source.actor.actorId !== message.actorId || sourceTeam !== roomTeam) {
        await deadLetterMailboxMessage(prisma, message)
        return true
      }
      requesterIdentity = source.actionContext.uoaIdentity ?? null
    }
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
    uoaIdentity: requesterIdentity,
  })
  try {
    await createWorkerHumanAuthority({ prisma, humanAuthorityAdmission }, baseActorContext)()
    if (message.taskSetId) {
      let state
      try {
        state = await authorizeTaskSetMailbox(prisma, { ...message, taskSetId: message.taskSetId }, baseActorContext)
      } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'TASK_SET_AUTHORIZATION') {
          throw new HumanAuthorityDeferredError('denied')
        }
        if (error instanceof TaskSetBlocked || error instanceof TaskSetError || error instanceof ZodError) {
          await deadLetterMailboxMessage(prisma, message)
          return true
        }
        // Leave the claim available for recovery on transient infrastructure failures.
        captureWorkerFault(error, 'mailbox', 'mailbox_dispatch_failed')
        throw error
      }
      if (state === 'paused') {
        await prisma.agentMailboxMessage.updateMany({ where: { id: message.id, status: 'processing' }, data: {
          status: 'queued', claimedAt: null, attempts: { decrement: 1 }, visibleAt: new Date(Date.now() + 30_000),
        } })
        return true
      }
    }
  } catch (error) {
    if (!(error instanceof HumanAuthorityDeferredError)) throw error
    if (error.authorityStatus === 'denied' && await settleUnsupportedWorkflowMail(prisma, message)) return true
    await prisma.agentMailboxMessage.updateMany({ where: { id: message.id, status: 'processing' }, data: {
      status: 'queued', claimedAt: null, attempts: { decrement: 1 }, visibleAt: new Date(Date.now() + error.delayMs),
    } })
    return true
  }

  const publishPayload = await prisma.$transaction(async (tx) => {
    // A stamped peer brief can only descend from the sender's run in this
    // exact conversation, under the same captured requester.
    const launchParentRunId = message.originatingRunId
    if (message.peerDelegationDepth != null && (!launchParentRunId ||
      !matchesCapturedHumanAuthority(await readRunAuthorityOrigin(tx, {
        runId: launchParentRunId, organizationId: message.organizationId,
      }), baseActorContext))) {
      await deadLetterMailboxMessage(tx, message)
      return null
    }
    if (launchParentRunId && (
      message.peerDelegationDepth == null || message.actorType !== 'user' || !message.actorId
      || !message.fromAgentId || message.fromAgentId === message.toAgentId
      || message.channelId !== thread.channelId || message.threadId !== targetThreadId
      || !await tx.run.findFirst({
        where: {
          id: launchParentRunId,
          agent: {
            id: message.fromAgentId, organizationId: message.organizationId,
            agentKind: 'shared', systemManaged: false,
          },
          thread: { id: targetThreadId, channelId: thread.channelId,
            channel: { organizationId: message.organizationId } },
        },
        select: { id: true },
      })
    )) {
      await deadLetterMailboxMessage(tx, message)
      return null
    }
    if (baseActorContext.actor.actorType === 'user' || baseActorContext.actionContext.effectiveUserId) {
      const authority = await consumeActorHumanAuthority(tx as PrismaClient, baseActorContext)
      if (authority.status !== 'allowed') throw new HumanAuthorityDeferredError(
        authority.status === 'unavailable' ? 'unavailable' : 'denied')
    }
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
        // Agent-to-agent mail is automation, never a live human turn.
        interactive: false,
        mailboxMessageId: message.id,
        messageId: promptMessage.id,
        ...(message.triggerDeliveryId ? { triggerDeliveryId: message.triggerDeliveryId } : {}),
        ...(launchParentRunId ? { launchParentRunId } : {}),
      },
    })

    let run: { id: string } | null = null
    let task: { id: string } | null = null
    if (claim === 'claimed') {
      run = await tx.run.create({
        data: {
          agentId: message.toAgentId,
          triggerMessageId: promptMessage.id,
          triggerDeliveryId: message.triggerDeliveryId,
          taskSetControllerDeliveryId: message.taskSetControllerDeliveryId,
          launchParentRunId,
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
            uoaIdentity: requesterIdentity,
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
  }).catch(async (error: unknown) => {
    if (error instanceof IndependentRunAdmissionError) {
      await deadLetterMailboxMessage(prisma, message)
      return null
    }
    if (!(error instanceof HumanAuthorityDeferredError)) throw error
    await prisma.agentMailboxMessage.updateMany({ where: { id: message.id, status: 'processing' }, data: {
      status: 'queued', claimedAt: null, attempts: { decrement: 1 }, visibleAt: new Date(Date.now() + error.delayMs),
    } })
    return null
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
