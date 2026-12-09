import type { WorkerPersonReader } from '../person-displays.js'
import type { Prisma, PrismaClient } from '@prisma/client'
import {
  claimSteeringInputs,
  claimSteeringMessages,
  findSteeringCandidates,
  purposeDrainsAlone,
  steeredMessageIdsOfRun,
  type ChatSteeringCandidate,
  type SteeringCandidate,
  type SteeringSlot,
  type ThoughtSteeringCandidate,
} from '@nessie/db'
import { isOneOnOneAgentRoom, type ProviderMessage } from '@nessie/runtime'
import {
  DEFAULT_TIME_ZONE, readInvestigation, type AuthorizedActionContext, type RunExecuteJobPayload,
} from '@nessie/schemas'

import { fileServiceFor } from '../file-service.js'
import { redactMessageContent } from '../message-redaction.js'
import { roomRestrictionOf } from './agent-message.js'
import { createConsumedSourceSink, type ConsumedSourceSink } from './disclosure-basis.js'
import { admitTriggerMessageLineage } from './private-conversation-lineage.js'
import { renderSteeringTurns } from './prompt.js'
import { toPersonTurn } from './prompt-conversation.js'
import { messageStamp } from './run-clock.js'
import type { ExecutionDependencies, RunContext } from './types.js'
import type { InvestigationCitation } from './conversation-types.js'
import { publishReactionChanged, setAgentReaction, WORKING_EMOJI } from './working-marker.js'

/**
 * A message reaches a working run (docs/standards/tech-and-run-budgets.md →
 * "A message reaches a working run").
 *
 * The person a run works for can change what it is doing while it works, in
 * two ways. A chat steer is an ordinary message in the run's own exchange —
 * a reply in the thread it answers in, in any room, or a top-level message
 * when it answers in the main chat of a one-on-one room. A thought steer is
 * typed into the run's own thought process and addressed to it alone. The run
 * takes both at its next boundary as user turns (`run-arrivals.ts`), and its
 * one final message answers everything. Everything that decides it is
 * structural: the room, the exchange, who wrote the message and how, what kind
 * of waiting row it is. The orchestrator already judged a chat message to be
 * this agent's when it pended it; nothing here reads what either kind says.
 *
 * This file is the steer's half: who a run takes steers from, which waiting
 * rows it may take, how each is rendered, and the claim that takes them inside
 * the boundary's transaction.
 */

/**
 * The person this run works for, live — or null for every run that takes
 * nothing mid-run: automation and delegated work, a row that drains alone,
 * and a DeepWater hand-off. A run answering in a reply thread takes steers too:
 * its exchange is that thread.
 *
 * Decided once per claim: `run-job.ts` stores the answer on the run row
 * (`Run.steeringRequesterUserId`) in the claim that marks it `running`,
 * publishes it on `stream.start` and hands it to the run's boundaries, so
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
  return actor.actorId
}

/**
 * What a delivery that holds only steers tells the model before the person's
 * turns: the work moved under it, and the one final message still answers
 * everything.
 */
export const STEERING_INSTRUCTION = 'The person wrote while you worked; their message follows. '
  + 'Take it into account from here — change or drop what you planned if it changes the task — '
  + 'and answer everything in one final message.'

/** A steer the run will take: the lineage a chat steer adds, when it arrived, and its turn. */
export type Steer = {
  investigationCitation?: InvestigationCitation
  at: Date
  candidate: SteeringCandidate
  lineage: ConsumedSourceSink | null
  turn: ProviderMessage
}

type Admitted = Omit<Steer, 'turn'>

export const chatIdOf = (steer: Pick<Steer, 'candidate'>): string | null =>
  steer.candidate.kind === 'chat' ? steer.candidate.messageId : null
export const inputIdOf = (steer: Pick<Steer, 'candidate'>): string | null =>
  steer.candidate.kind === 'thought' ? steer.candidate.inputId : null

/** The run's own exchange: the reply thread it answers in, or its main chat. */
export const steeringSlotOf = (context: RunContext, requesterUserId: string): SteeringSlot => ({
  agentId: context.agent.id,
  exchangeRootMessageId: context.replyRootMessageId ?? null,
  ...(context.run.principalUserId ? { principalUserId: context.run.principalUserId } : {}),
  requesterUserId,
  runId: context.run.id,
  threadId: context.run.threadId,
})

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
  candidate: ChatSteeringCandidate,
): Promise<ConsumedSourceSink | null> => {
  const lineage = createConsumedSourceSink()
  try {
    await admitTriggerMessageLineage(prisma, lineage, candidate.message)
    if (readInvestigation(candidate.message.metadata)) lineage.add({ scopeType: 'channel', scopeId: context.channel.id })
  } catch {
    return null
  }
  return roomRestrictionOf(context, lineage.list()).length === 0 ? lineage : null
}

export const adoptLineage = (sink: ConsumedSourceSink, lineage: ConsumedSourceSink): void => {
  sink.addAll(lineage.list())
  for (const source of lineage.admittedVersions?.() ?? []) sink.recordAdmittedVersion?.(source)
  for (const source of lineage.privateConversationSources()) sink.addPrivateConversationSource(source)
}

/**
 * A thought steer is the person's words to this run and nothing else — no
 * files, no card, no lineage — as a bare person turn under the same provenance
 * and redaction as a chat steer.
 */
const thoughtTurn = (candidate: ThoughtSteeringCandidate, threadLabel: string): ProviderMessage => redactMessageContent(
  toPersonTurn({ content: candidate.content, id: candidate.inputId, role: 'user', threadLabel }, 'steering_message'),
)

/** A steer carries when it was written, on the run's clock, as every turn in its window does. */
const stampOf = (at: Date, timeZone: string): string => `[${messageStamp(at, timeZone)}]`

/**
 * The candidates this run may take. A thought steer is addressed to the run,
 * so it needs no room. A chat steer in the main chat is structurally the
 * agent's only in a one-on-one room, so there it asks the room; in a reply
 * thread the thread is the exchange, the engagement decision already pended
 * the row for this agent, and the candidate predicate excluded everyone else's.
 */
const admitSteers = async (
  deps: ExecutionDependencies,
  context: RunContext,
  slot: SteeringSlot,
): Promise<Admitted[]> => {
  const candidates = await findSteeringCandidates(deps.prisma, slot)
  if (candidates.length === 0) return []
  const chatReaches = slot.exchangeRootMessageId !== null
    || !candidates.some((candidate) => candidate.kind === 'chat')
    || await isOneOnOneRoom(deps.prisma, context.channel.id)
  const admitted: Admitted[] = []
  for (const candidate of candidates) {
    if (candidate.kind === 'thought') {
      admitted.push({ at: candidate.createdAt, candidate, lineage: null })
    } else if (chatReaches) {
      const lineage = await admittedLineage(deps.prisma, context, candidate)
      if (lineage) admitted.push({ at: candidate.message.createdAt, candidate, lineage })
    }
  }
  return admitted
}

/**
 * Whether a steer this run would take is waiting now: the candidate predicate
 * and the same admission the boundary applies, so a call deferred for it is
 * never deferred for a message that will not follow. Nothing is rendered.
 */
export const steeringWaiting = async (
  deps: ExecutionDependencies,
  context: RunContext,
  slot: SteeringSlot,
): Promise<boolean> => (await admitSteers(deps, context, slot)).length > 0

/** The steers this run may take now, rendered, in arrival order. */
export const findSteers = async (
  deps: ExecutionDependencies,
  context: RunContext,
  slot: SteeringSlot,
  readPeople?: WorkerPersonReader,
  sourceActor?: AuthorizedActionContext,
  timeZone: string = DEFAULT_TIME_ZONE,
): Promise<Steer[]> => {
  const admitted = await admitSteers(deps, context, slot)
  const chat = admitted.flatMap(({ at, candidate }) => candidate.kind === 'chat' ? [{ content: candidate.message.content,
    id: candidate.messageId, metadata: candidate.message.metadata, threadLabel: stampOf(at, timeZone) }] : [])
  const citations = new Map<string, InvestigationCitation>()
  const rendered = chat.length === 0 ? new Map<string, ProviderMessage>() : await renderSteeringTurns(deps.prisma, {
    files: fileServiceFor(deps.prisma),
    messages: chat, citations,
    lineages: new Map(admitted.flatMap(steer => steer.candidate.kind === 'chat' && steer.lineage
      ? [[steer.candidate.messageId, steer.lineage] as const] : [])),
    investigationContext: { threadId: context.run.threadId, channelId: context.channel.id, sourceActor },
    readPeople,
    organizationId: context.channel.organizationId,
  })
  return admitted.map((steer) => ({
    ...steer,
    investigationCitation: steer.candidate.kind === 'chat' ? citations.get(steer.candidate.messageId) : undefined,
    turn: steer.candidate.kind === 'chat' ? rendered.get(steer.candidate.messageId)!
      : thoughtTurn(steer.candidate, stampOf(steer.at, timeZone)),
  }))
}

/**
 * Take the steers still waiting, inside the boundary's transaction: the chat
 * rows under the slot's lock (`claimSteeringMessages`), the thought steers by
 * their guarded stamp. Answers the ones taken, in arrival order.
 */
export const claimSteers = async (
  tx: Prisma.TransactionClient,
  context: RunContext,
  slot: SteeringSlot,
  steers: readonly Steer[],
): Promise<Steer[]> => {
  if (steers.length === 0) return []
  const seqs = steers.flatMap(({ candidate }) => candidate.kind === 'chat' ? [candidate.seq] : [])
  const claimedMessages = seqs.length === 0 ? [] : await claimSteeringMessages(tx, {
    agentId: slot.agentId,
    ...(slot.principalUserId ? { principalUserId: slot.principalUserId } : {}),
    runId: slot.runId,
    seqs,
    taskId: context.task.id,
    threadId: slot.threadId,
  })
  const claimedMessageIds = new Set(claimedMessages.map((row) => row.messageId))
  const claimedInputIds = new Set(await claimSteeringInputs(tx, {
    inputIds: steers.flatMap((steer) => inputIdOf(steer) ?? []), runId: slot.runId,
  }))
  return steers.filter((steer) => {
    const messageId = chatIdOf(steer)
    return messageId !== null ? claimedMessageIds.has(messageId) : claimedInputIds.has(inputIdOf(steer)!)
  })
}

/**
 * After a claim whose acknowledgement was lost: the steers that durably
 * landed — the run's `run.steered` record for a chat steer, `taken_at` for a
 * thought steer — and the chunk each was read as.
 */
export const landedSteers = async (
  prisma: PrismaClient,
  runId: string,
  steers: readonly Steer[],
): Promise<Array<{ chunkId: bigint | null; steer: Steer }>> => {
  if (steers.length === 0) return []
  const steered = new Set(await steeredMessageIdsOfRun(prisma, runId))
  const chatIds = steers.flatMap((steer) => chatIdOf(steer) ?? []).filter((id) => steered.has(id))
  const [chatChunks, takenInputs] = await Promise.all([
    prisma.runThinkingChunk.findMany({
      where: { kind: 'message', messageId: { in: chatIds }, runId },
      select: { id: true, messageId: true },
    }),
    prisma.runSteeringInput.findMany({
      where: { id: { in: steers.flatMap((steer) => inputIdOf(steer) ?? []) }, runId, takenAt: { not: null } },
      select: { chunkId: true, id: true },
    }),
  ])
  const chunkOfMessage = new Map(chatChunks.map((chunk) => [chunk.messageId, chunk.id]))
  const chunkOfInput = new Map(takenInputs.map((row) => [row.id, row.chunkId]))
  return steers.flatMap((steer) => {
    const messageId = chatIdOf(steer)
    if (messageId !== null) {
      return steered.has(messageId) ? [{ chunkId: chunkOfMessage.get(messageId) ?? null, steer }] : []
    }
    const inputId = inputIdOf(steer)!
    return chunkOfInput.has(inputId) ? [{ chunkId: chunkOfInput.get(inputId) ?? null, steer }] : []
  })
}

/** The working marker on each message taken, as a trigger gets it when its run starts. */
export const markTaken = async (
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

/**
 * The probe a coding-session wait and a batch's queued calls ask (`steeringWaiting`)
 * for a run that takes steers; undefined for one that takes nothing mid-run.
 */
export const steeringProbeOf = (
  deps: ExecutionDependencies,
  context: RunContext,
  requesterUserId: string | null,
): (() => Promise<boolean>) | undefined => {
  if (!requesterUserId) return undefined
  const slot = steeringSlotOf(context, requesterUserId)
  return () => steeringWaiting(deps, context, slot)
}
