import { Prisma } from '@prisma/client'
import { claimThreadRunOrPend, enqueueRunExecution } from '@nessie/db'
import { notificationPreview, resolveDisclosureViewer } from '@nessie/runtime'
import {
  CONVERSATION_REF_SCHEMA_VERSION, ConversationRefMetadataSchema, parseAgentId,
  parseChannelId, parseRunId, parseTaskId, parseThreadId, withActionContext,
  withDelegatedSystemDmIdentity,
} from '@nessie/schemas'
import { startAgentConversation } from '@nessie/team-admin'
import { z } from 'zod'

import { createAgentMessage } from '../execute/agent-message.js'
import { applyRunReplyBookkeeping } from '../execute/lifecycle.js'
import { publishMessageCreated } from '../execute/realtime.js'
import { isDelegatedSystemDmChannelType } from '../delegated-identity.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveActingMember } from './access.js'
import { agentNotFound, describeRoom, resolveAddressableAgent,
  resolveNamedRoom } from './agent-conversation-addressing.js'
import { buildRealtimeScopesForChannel } from './message-destination.js'
import { computeDelegatedPostBasis, requireConsumedSources } from './tool-message-basis.js'

const AgentConversationStartInputSchema = z.object({
  agent: z.string().trim().min(1, 'agent is required — a name or an agentId.'),
  message: z.string().trim().min(1, 'message is required — the job for that agent.'),
  title: z.string().trim().min(1).max(80).optional(),
  channel: z.string().trim().min(1).optional(),
})

export const AgentConversationStartToolOutputSchema = z.object({
  agentId: z.string().uuid(),
  channelId: z.string().uuid(),
  /** `pended` only when the new conversation somehow already held a run. */
  status: z.enum(['started', 'pended']),
  threadId: z.string().uuid(),
  title: z.string(),
  where: z.string(),
})
export type AgentConversationStartToolOutput = z.infer<
  typeof AgentConversationStartToolOutputSchema
>

export const runAgentConversationStartTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  // Delegation turns this run's words into another run's prompt, so provenance
  // is required before anything is written — the same first line as a handoff.
  const consumedSources = requireConsumedSources(context)
  const args = AgentConversationStartInputSchema.parse(input)
  const runContext = context.runContext
  if (!runContext) {
    throw new Error('Unable to resolve the current conversation.')
  }

  // Deliberately NOT `requireRequestingHuman`: a scheduled "every morning ask
  // the researcher to…" is exactly what this tool is for. The acting member is
  // still re-read live, so a deactivated person starts nothing.
  const member = await resolveActingMember(context)
  const target = await resolveAddressableAgent(context, member, args.agent)
  const namedRoom = args.channel
    ? await resolveNamedRoom(context, member, args.channel)
    : null

  // One transaction: the conversation itself, the opener, the run it starts,
  // and the doorway back here. The card must exist exactly when the job does —
  // a doorway pointing at a conversation whose run never started is a card that
  // says "Not started" forever, and an opener with no doorway is work nobody
  // can see. The thread is inside it for the same reason: created outside, a
  // failure below leaves an orphan unnamed conversation in somebody's list.
  //
  // The destination read and the sole-audience decision are inside too, so the
  // audience the opener's basis was computed for is the audience the opener was
  // committed to — a membership change between the two would otherwise publish
  // to a room the basis never saw.
  const started = await context.prisma.$transaction(async (tx) => {
    const outcome = await startAgentConversation(tx, {
      agentId: target.id,
      ...(namedRoom ? { channelId: namedRoom.id } : {}),
      message: args.message,
      organizationId: member.organizationId,
      startedByUserId: member.userId,
      ...(args.title ? { title: args.title } : {}),
    })
    if (outcome.kind !== 'created') return { failure: outcome }
    const conversation = outcome.thread

    const destination = await tx.channel.findUniqueOrThrow({
      where: { id: conversation.channelId },
      select: {
        id: true,
        label: true,
        organizationId: true,
        projectId: true,
        systemChannelType: true,
        teamId: true,
        type: true,
        members: { select: { userId: true }, take: 2 },
        project: { select: { channelRoot: true, name: true } },
      },
    })

    /**
     * Whether the destination's whole audience is the person who asked.
     *
     * This is the condition `agent_handoff`'s second subtraction silently
     * assumes and this tool cannot: a handoff always lands in the requester's
     * own single-member DM, while a conversation can be opened in a shared
     * room. In that room, subtracting the scopes one person satisfies would
     * publish restricted material to everyone else in it. Structural — a
     * system DM's own type, or a DM with exactly one member who is the
     * requester.
     */
    const destinationIsRequestersOwnRoom =
      isDelegatedSystemDmChannelType(destination.systemChannelType)
      || (destination.type === 'dm'
        && destination.members.length === 1
        && destination.members[0]?.userId === member.userId)
    const viewer = destinationIsRequestersOwnRoom
      ? await resolveDisclosureViewer(tx, member.organizationId, member.userId, {
        uoaIdentity: context.actorContext.actionContext.uoaIdentity,
      })
      : null
    const openerBasis = computeDelegatedPostBasis({
      consumed: consumedSources.list(),
      destination: {
        channelId: destination.id,
        organizationId: destination.organizationId,
        projectId: destination.projectId,
        teamId: destination.teamId,
      },
      requesterScopes: viewer?.kind === 'user' ? viewer.scopes : [],
      targetAgentIds: [target.id],
    })

    // The target run acts as the person who asked, so its own tools are gated
    // as that person's ask — and `withDelegatedSystemDmIdentity` adds the
    // `effectiveUserId` stamp exactly when the destination is a single-member
    // system DM, which is the difference between the target having its
    // identity-delegated tools and silently reporting that it cannot do
    // anything (docs/standards/global-agents.md).
    const destinationActorContext = withDelegatedSystemDmIdentity(
      withActionContext(member.actorContext, {
        agentId: parseAgentId(target.id),
        channelId: parseChannelId(destination.id),
        threadId: parseThreadId(conversation.id),
      }),
      { systemChannelType: destination.systemChannelType },
    )

    const opener = await createAgentMessage(tx, runContext, {
      agentId: context.agentId,
      basis: openerBasis,
      content: args.message,
      role: 'assistant',
      threadId: conversation.id,
    })

    const claim = await claimThreadRunOrPend(tx, {
      agentId: target.id,
      threadId: conversation.id,
      pending: {
        actorContext: destinationActorContext,
        channelId: destination.id,
        // Nobody is at the keyboard of the *target's* turn: the job was handed
        // to it, not typed at it.
        interactive: false,
        messageId: opener.id,
      },
    })
    if (claim === 'claimed') {
      const run = await tx.run.create({
        data: {
          agentId: target.id,
          // The requester's own room has nobody else in it for a reply thread
          // to spare, so the answer goes to its main chat; a shared room keeps
          // it under the opener (docs/standards/reply-threads.md →
          // "One-on-one rooms").
          replyPlacement: destinationIsRequestersOwnRoom ? 'channel' : 'thread',
          status: 'pending',
          threadId: conversation.id,
          triggerMessageId: opener.id,
        },
        select: { id: true },
      })
      const task = await tx.task.create({
        data: {
          agentId: target.id,
          organizationId: member.organizationId,
          purpose: args.message.slice(0, 200),
          runId: run.id,
          status: 'inbox',
        },
        select: { id: true },
      })
      await enqueueRunExecution(
        tx,
        {
          actorContext: withActionContext(destinationActorContext, {
            taskId: parseTaskId(task.id),
          }),
          agentId: parseAgentId(target.id),
          interactive: false,
          messageId: opener.id,
          runId: parseRunId(run.id),
          taskId: parseTaskId(task.id),
          threadId: parseThreadId(conversation.id),
        },
        // Keyed on the tool *call*, exactly as peer delegation's
        // `correlationId` is: the thread id is minted by this very attempt, so
        // a key carrying it is different on every redelivery and dedupes
        // nothing. The call is the same across redeliveries of this run.
        `agent-conversation:${runContext.run.id}:${context.toolCallId ?? conversation.id}`,
      )
    }

    const doorway = await createAgentMessage(tx, runContext, {
      agentId: context.agentId,
      content: `Started a conversation with ${target.name}: "${conversation.title}".`,
      metadata: {
        conversationRef: ConversationRefMetadataSchema.parse({
          agentId: target.id,
          channelId: destination.id,
          schemaVersion: CONVERSATION_REF_SCHEMA_VERSION,
          threadId: conversation.id,
        }),
      } as Prisma.InputJsonValue,
      role: 'assistant',
      threadId: runContext.run.threadId,
      ...(runContext.replyRootMessageId
        ? { rootMessageId: runContext.replyRootMessageId }
        : {}),
    })

    return { claim, conversation, destination, doorway, opener }
  })

  // Refused, in the words this door owns. Stated out here rather than inside so
  // a refusal is never a rolled-back transaction carrying a message for a
  // person, and so the transaction holds nothing while the text is composed.
  if (started.failure) {
    if (started.failure.kind === 'agent_not_found') {
      throw agentNotFound(args.agent)
    }
    if (started.failure.kind === 'no_room') {
      throw new Error(
        `"${target.name}" is not in any channel you can post in, so there is nowhere to `
        + 'hold a conversation with it. An owner or admin can put it in a channel '
        + '(agent_bind_channel), and then this will work.',
      )
    }
    throw new Error(
      `"${target.name}" does not work in ${namedRoom ? `#${namedRoom.label}` : 'that channel'}, `
      + 'or you cannot post there. Name a channel you can both reach, or leave it out '
      + 'and I will use your own conversation with it.',
    )
  }

  const { conversation, destination } = started
  const room = describeRoom({
    label: destination.label,
    projectName:
      destination.type === 'dm' || destination.project.channelRoot
        ? null
        : destination.project.name,
    type: destination.type,
  })

  // Post-commit, exactly as the handoff doorway publishes: a listener must
  // never observe an uncommitted message id.
  const reply = runContext.replyRootMessageId
    ? await applyRunReplyBookkeeping(context.prisma, runContext, started.doorway.createdAt)
    : undefined
  await publishMessageCreated(context.realtimeTransport, runContext, {
    content: started.doorway.content,
    messageId: started.doorway.id,
    role: 'assistant',
    ...(started.doorway.basis.length > 0 ? { restricted: true } : {}),
    ...(reply ? { reply } : {}),
  })
  // The opener lands in another thread, so `publishMessageCreated` (which
  // publishes onto the run's own thread) cannot announce it. Same scope rule as
  // every other tool-posted message.
  await context.realtimeTransport.publishWs(
    buildRealtimeScopesForChannel({
      channelId: destination.id,
      organizationId: member.organizationId,
      systemChannelType: destination.systemChannelType,
    }),
    {
      data: {
        agentId: parseAgentId(context.agentId),
        channelId: parseChannelId(destination.id),
        ...(started.opener.basis.length > 0
          ? { restricted: true as const }
          : { contentPreview: notificationPreview(args.message, 200) }),
        messageId: started.opener.id,
        role: 'assistant' as const,
        threadId: parseThreadId(conversation.id),
      },
      event: 'message.new',
    },
  )

  const output = AgentConversationStartToolOutputSchema.parse({
    agentId: target.id,
    channelId: destination.id,
    status: started.claim === 'claimed' ? 'started' : 'pended',
    threadId: conversation.id,
    title: conversation.title,
    where: room,
  })
  return {
    inputSummary: `agent="${args.agent}" messageChars=${args.message.length}`,
    outputPreview: [
      JSON.stringify(output),
      'A live card for this conversation is now in this chat: it shows whether it is '
      + 'running, what it is doing and a way in, so point them at the card rather than '
      + 'describing progress yourself.',
    ].join('\n'),
    toolName: 'agent_conversation_start',
  }
}

