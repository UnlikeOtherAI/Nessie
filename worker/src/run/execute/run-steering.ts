import type { PrismaClient } from '@prisma/client'
import {
  claimSteeringMessages,
  findSteeringCandidates,
  purposeDrainsAlone,
  steeredMessageIdsOfRun,
  type SteeringCandidate,
} from '@nessie/db'
import { isOneOnOneAgentRoom, type ProviderMessage } from '@nessie/runtime'
import type { RunExecuteJobPayload } from '@nessie/schemas'

import type { AgenticLoopInput } from '../agentic-loop-types.js'
import { fileServiceFor } from '../file-service.js'
import type { LoopResumeState } from '../loop-resume.js'
import { persistCurrentRunBasis, roomRestrictionOf } from './agent-message.js'
import type { CrashCheckpointWriter } from './crash-checkpoint.js'
import { createConsumedSourceSink, type ConsumedSourceSink } from './disclosure-basis.js'
import { admitTriggerMessageLineage } from './private-conversation-lineage.js'
import { renderSteeringTurns } from './prompt.js'
import type { ExecutionDependencies, RunContext } from './types.js'
import { publishReactionChanged, setAgentReaction, WORKING_EMOJI } from './working-marker.js'

/**
 * A message reaches a working run (docs/standards/tech-and-run-budgets.md →
 * "A message reaches a working run").
 *
 * In a one-on-one room — one person, one agent — a top-level message the run's
 * own requester sends while the run works is theirs to add to that work, so the
 * run takes it at its next settled boundary as a user turn and its one final
 * message answers everything. Everything that decides it is structural: the
 * room, who wrote the message and how, what kind of waiting row it is. The
 * orchestrator already judged the message to be this agent's when it pended it;
 * nothing here reads what it says.
 *
 * The rows are deleted in the transaction that writes the crash checkpoint
 * holding the new turns, so a worker that dies before the commit leaves them
 * waiting (taken again at a later boundary, or drained when the run ends) and
 * one that dies after resumes with them in its transcript. Either way the
 * message is answered once.
 */

type ThreadSlot = { agentId: string; principalUserId?: string; threadId: string }

/**
 * The person this run works for, live, in its own main chat — or null for every
 * run that takes nothing mid-run: automation and delegated work, a DeepWater
 * hand-off, and a run reading or answering a reply thread, which a top-level
 * message is not part of.
 *
 * Decided once per claim: `run-job.ts` stores the answer on the run row
 * (`Run.steeringRequesterUserId`) in the claim that marks it `running`,
 * publishes it on `stream.start` and hands it to `createRunSteering`, so
 * nothing decides it twice.
 */
export const steeringRequesterOf = (
  payload: RunExecuteJobPayload,
  context: RunContext,
  isHandoffTurn: boolean,
): string | null => {
  const { actor, actionContext } = payload.actorContext
  if (isHandoffTurn || payload.interactive !== true || actor.actorType !== 'user') return null
  if (purposeDrainsAlone(actionContext.purpose)) return null
  if (context.run.delegationInvocationId || context.run.delegationRootRunId) return null
  if (context.replyRootMessageId !== undefined || context.conversationRootMessageId !== undefined) return null
  return actor.actorId
}

/** The room as the one-on-one orchestration path judges it, read afresh. */
const isOneOnOneRoom = async (prisma: PrismaClient, channelId: string): Promise<boolean> => {
  const room = await prisma.channel.findUnique({
    where: { id: channelId },
    select: {
      _count: { select: { members: true } },
      agentBindings: { select: { agentId: true } },
      systemChannelType: true,
      type: true,
    },
  })
  return room !== null && isOneOnOneAgentRoom(
    { memberCount: room._count.members, systemChannelType: room.systemChannelType, type: room.type },
    room.agentBindings,
  )
}

/**
 * The message's lineage, admitted exactly as a trigger's is, when everything
 * behind it is the room's to read; null when it would restrict the run's reply
 * (it then drains into a run of its own) or its saved lineage is malformed
 * (that run fails it the ordinary way).
 */
const admittedLineage = async (
  prisma: PrismaClient,
  context: RunContext,
  candidate: SteeringCandidate,
): Promise<ConsumedSourceSink | null> => {
  const lineage = createConsumedSourceSink()
  try {
    await admitTriggerMessageLineage(prisma, lineage, candidate.message)
  } catch {
    return null
  }
  return roomRestrictionOf(context, lineage.list()).length === 0 ? lineage : null
}

const adoptLineage = (sink: ConsumedSourceSink, lineage: ConsumedSourceSink): void => {
  sink.addAll(lineage.list())
  for (const source of lineage.privateConversationSources()) sink.addPrivateConversationSource(source)
}

class SteeringNotDurable extends Error {
  constructor(runId: string) {
    super(`run ${runId}: the checkpoint holding taken messages could not be written; they stay waiting`)
    this.name = 'SteeringNotDurable'
  }
}

/** The working marker on each message taken, as a trigger gets it when its run starts. */
const markTaken = async (
  deps: ExecutionDependencies,
  context: RunContext,
  messageIds: readonly string[],
): Promise<void> => {
  for (const messageId of messageIds) {
    try {
      const reaction = await setAgentReaction(deps.prisma, {
        agentId: context.agent.id,
        emoji: WORKING_EMOJI,
        messageId,
        ...(context.run.principalUserId ? { onBehalfOfUserId: context.run.principalUserId } : {}),
      })
      await publishReactionChanged(deps.realtimeTransport, context.run.threadId, reaction, 'upsert')
    } catch (error) {
      console.warn('[worker] could not mark a taken message as worked on', messageId, error)
    }
  }
}

const deliver = async (
  deps: ExecutionDependencies,
  context: RunContext,
  input: { crashCheckpoint: CrashCheckpointWriter; requesterUserId: string; slot: ThreadSlot },
  stateWith: (turns: ProviderMessage[]) => LoopResumeState,
): Promise<ProviderMessage[]> => {
  const candidates = await findSteeringCandidates(deps.prisma, {
    ...input.slot,
    requesterUserId: input.requesterUserId,
  })
  if (candidates.length === 0 || !await isOneOnOneRoom(deps.prisma, context.channel.id)) return []
  const admitted: Array<{ candidate: SteeringCandidate; lineage: ConsumedSourceSink }> = []
  for (const candidate of candidates) {
    const lineage = await admittedLineage(deps.prisma, context, candidate)
    if (lineage) admitted.push({ candidate, lineage })
  }
  if (admitted.length === 0) return []
  const rendered = await renderSteeringTurns(deps.prisma, {
    files: fileServiceFor(deps.prisma),
    messages: admitted.map(({ candidate }) => ({ content: candidate.message.content, id: candidate.messageId })),
    organizationId: context.channel.organizationId,
  })

  const claim = (): Promise<string[]> => deps.prisma.$transaction(async (tx) => {
    const claimed = await claimSteeringMessages(tx, {
      ...input.slot,
      runId: context.run.id,
      seqs: admitted.map(({ candidate }) => candidate.seq),
      taskId: context.task.id,
    })
    const claimedIds = new Set(claimed.map((row) => row.messageId))
    const joining = admitted.filter(({ candidate }) => claimedIds.has(candidate.messageId))
    if (joining.length === 0) return []
    // The ledger is monotone and durable before any state derived from what
    // it records; a rollback past this point leaves only lineage that, by
    // admission, restricts nothing.
    for (const { lineage } of joining) adoptLineage(context.consumedSources, lineage)
    await persistCurrentRunBasis(tx, context)
    const messageIds = joining.map(({ candidate }) => candidate.messageId)
    if (!await input.crashCheckpoint.writeWithin(tx, stateWith(messageIds.map((id) => rendered.get(id)!)))) {
      throw new SteeringNotDurable(context.run.id)
    }
    return messageIds
  })
  const taken = await claim().catch(async (error: unknown) => {
    // A commit whose acknowledgement was lost may still have landed, and then
    // the messages are gone from the queue and in the durable transcript: the
    // run's own record of what it took decides, as the completion path's does.
    const landed = new Set(await steeredMessageIdsOfRun(deps.prisma, context.run.id))
    const attempted = admitted.map(({ candidate }) => candidate.messageId).filter((id) => landed.has(id))
    if (attempted.length === 0) throw error
    return attempted
  })
  await markTaken(deps, context, taken)
  return taken.map((messageId) => rendered.get(messageId)!)
}

/**
 * The loop's `deliverSteering`, or undefined for a run that takes nothing
 * mid-run. A failure is insurance failing, never the run: whatever was not
 * taken stays waiting and drains into a run of its own when this one ends.
 * `requesterUserId` is the run's stored `steeringRequesterOf` answer.
 */
export const createRunSteering = (
  deps: ExecutionDependencies,
  context: RunContext,
  input: { crashCheckpoint: CrashCheckpointWriter; requesterUserId: string | null },
): AgenticLoopInput['deliverSteering'] => {
  const { requesterUserId } = input
  if (!requesterUserId) return undefined
  const slot: ThreadSlot = {
    agentId: context.agent.id,
    ...(context.run.principalUserId ? { principalUserId: context.run.principalUserId } : {}),
    threadId: context.run.threadId,
  }
  return async (stateWith) => {
    try {
      return await deliver(deps, context, { crashCheckpoint: input.crashCheckpoint, requesterUserId, slot }, stateWith)
    } catch (error) {
      console.warn('[worker] could not hand waiting messages to run', context.run.id, error)
      return []
    }
  }
}
