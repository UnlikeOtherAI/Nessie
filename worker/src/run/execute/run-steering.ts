import type { PrismaClient } from '@prisma/client'
import {
  claimSteeringInputs,
  claimSteeringMessages,
  findSteeringCandidates,
  purposeDrainsAlone,
  recordSteeringInputChunk,
  steeredMessageIdsOfRun,
  type ChatSteeringCandidate,
  type SteeringCandidate,
  type SteeringSlot,
  type ThoughtSteeringCandidate,
} from '@nessie/db'
import { isOneOnOneAgentRoom, type ProviderMessage } from '@nessie/runtime'
import type { RunExecuteJobPayload } from '@nessie/schemas'

import type { AgenticLoopInput } from '../agentic-loop-types.js'
import { fileServiceFor } from '../file-service.js'
import type { LoopResumeState } from '../loop-resume.js'
import { redactMessageContent } from '../message-redaction.js'
import { persistCurrentRunBasis, roomRestrictionOf } from './agent-message.js'
import type { CrashCheckpointWriter } from './crash-checkpoint.js'
import { createConsumedSourceSink, type ConsumedSourceSink } from './disclosure-basis.js'
import { admitTriggerMessageLineage } from './private-conversation-lineage.js'
import { renderSteeringTurns } from './prompt.js'
import { toPersonTurn } from './prompt-conversation.js'
import { coverProviderInputComponent } from './provenanced-provider-input.js'
import type { ThinkingRecorder } from './thinking-recorder.js'
import type { ExecutionDependencies, RunContext } from './types.js'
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
 * takes both at its next boundary as user turns, framed by one instruction,
 * and its one final message answers everything. Everything that decides it is
 * structural: the room, the exchange, who wrote the message and how, what kind
 * of waiting row it is. The orchestrator already judged a chat message to be
 * this agent's when it pended it; nothing here reads what either kind says.
 *
 * What is taken is claimed in the transaction that writes the crash checkpoint
 * holding the new turns and one thought-log `message` chunk per steer, so a
 * worker that dies before the commit leaves them waiting (taken again at a
 * later boundary, or drained or dropped when the run ends) and one that dies
 * after resumes with them in its transcript. Either way a steer is answered
 * once, and its chunk exists only when the claim does.
 */

/**
 * The person this run works for, live — or null for every run that takes
 * nothing mid-run: automation and delegated work, a row that drains alone,
 * and a DeepWater hand-off. A run answering in a reply thread takes steers too:
 * its exchange is that thread.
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
  return actor.actorId
}

/**
 * What a delivery tells the model before the person's turns: the work moved
 * under it, and the one final message still answers everything.
 */
export const STEERING_INSTRUCTION = 'The person wrote while you worked; their message follows. '
  + 'Take it into account from here — change or drop what you planned if it changes the task — '
  + 'and answer everything in one final message.'

type ThoughtLog = Pick<ThinkingRecorder, 'appendMessage' | 'publishMessage'>

/** A steer the run will take: the lineage a chat steer adds, and its turn. */
type Steer = { candidate: SteeringCandidate; lineage: ConsumedSourceSink | null; turn: ProviderMessage }

type MessageChunk = { chunkId: bigint; messageId: string | null }

/** What one delivery took, in arrival order, and the chunk each was read as. */
type Delivered = { chunks: MessageChunk[]; taken: Steer[] }

const chatIdOf = (steer: Steer): string | null => steer.candidate.kind === 'chat' ? steer.candidate.messageId : null
const inputIdOf = (steer: Steer): string | null => steer.candidate.kind === 'thought' ? steer.candidate.inputId : null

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
  } catch {
    return null
  }
  return roomRestrictionOf(context, lineage.list()).length === 0 ? lineage : null
}

const adoptLineage = (sink: ConsumedSourceSink, lineage: ConsumedSourceSink): void => {
  sink.addAll(lineage.list())
  for (const source of lineage.privateConversationSources()) sink.addPrivateConversationSource(source)
}

/**
 * A thought steer is the person's words to this run and nothing else — no
 * files, no card, no lineage — as a bare person turn under the same provenance
 * and redaction as a chat steer.
 */
const thoughtTurn = (candidate: ThoughtSteeringCandidate): ProviderMessage => redactMessageContent(
  toPersonTurn({ content: candidate.content, id: candidate.inputId, role: 'user' }, 'steering_message'),
)

/**
 * The candidates this run may take, with their turns. A thought steer is
 * addressed to the run, so it needs no room. A chat steer in the main chat is
 * structurally the agent's only in a one-on-one room, so there it asks the
 * room; in a reply thread the thread is the exchange, the engagement decision
 * already pended the row for this agent, and the candidate predicate excluded
 * everyone else's.
 */
const admit = async (
  deps: ExecutionDependencies,
  context: RunContext,
  slot: SteeringSlot,
  candidates: readonly SteeringCandidate[],
): Promise<Steer[]> => {
  const chatReaches = slot.exchangeRootMessageId !== null
    || !candidates.some((candidate) => candidate.kind === 'chat')
    || await isOneOnOneRoom(deps.prisma, context.channel.id)
  const admitted: Array<Omit<Steer, 'turn'>> = []
  for (const candidate of candidates) {
    if (candidate.kind === 'thought') {
      admitted.push({ candidate, lineage: null })
    } else if (chatReaches) {
      const lineage = await admittedLineage(deps.prisma, context, candidate)
      if (lineage) admitted.push({ candidate, lineage })
    }
  }
  const chat = admitted.flatMap(({ candidate }) =>
    candidate.kind === 'chat' ? [{ content: candidate.message.content, id: candidate.messageId }] : [])
  const rendered = chat.length === 0 ? new Map<string, ProviderMessage>() : await renderSteeringTurns(deps.prisma, {
    files: fileServiceFor(deps.prisma),
    messages: chat,
    organizationId: context.channel.organizationId,
  })
  return admitted.map((steer) => ({
    ...steer,
    turn: steer.candidate.kind === 'chat' ? rendered.get(steer.candidate.messageId)! : thoughtTurn(steer.candidate),
  }))
}

/** The turns a delivery adds: the framing instruction, then each steer in arrival order. */
const framed = (taken: readonly Steer[]): ProviderMessage[] => taken.length === 0 ? [] : [
  coverProviderInputComponent({ role: 'system', content: STEERING_INSTRUCTION }, 'loop_instruction'),
  ...taken.map((steer) => steer.turn),
]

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

/**
 * After a claim whose acknowledgement was lost: what durably landed decides —
 * the run's `run.steered` record for a chat steer, `taken_at` for a thought
 * steer — and only chunks that exist are announced.
 */
const landedSteers = async (prisma: PrismaClient, runId: string, steers: readonly Steer[]): Promise<Delivered> => {
  const steered = new Set(await steeredMessageIdsOfRun(prisma, runId))
  const chatIds = steers.flatMap((steer) => chatIdOf(steer) ?? []).filter((id) => steered.has(id))
  const inputIds = steers.flatMap((steer) => inputIdOf(steer) ?? [])
  const [chatChunks, takenInputs] = await Promise.all([
    prisma.runThinkingChunk.findMany({
      where: { kind: 'message', messageId: { in: chatIds }, runId },
      select: { id: true, messageId: true },
    }),
    prisma.runSteeringInput.findMany({
      where: { id: { in: inputIds }, runId, takenAt: { not: null } },
      select: { chunkId: true, id: true },
    }),
  ])
  const chunkOfMessage = new Map(chatChunks.map((chunk) => [chunk.messageId, chunk.id]))
  const chunkOfInput = new Map(takenInputs.map((row) => [row.id, row.chunkId]))
  const taken = steers.filter((steer) => {
    const messageId = chatIdOf(steer)
    return messageId !== null ? steered.has(messageId) : chunkOfInput.has(inputIdOf(steer)!)
  })
  const chunks = taken.flatMap((steer): MessageChunk[] => {
    const messageId = chatIdOf(steer)
    const chunkId = messageId !== null ? chunkOfMessage.get(messageId) : chunkOfInput.get(inputIdOf(steer)!)
    return chunkId === undefined || chunkId === null ? [] : [{ chunkId, messageId }]
  })
  return { chunks, taken }
}

const deliver = async (
  deps: ExecutionDependencies,
  context: RunContext,
  input: { crashCheckpoint: CrashCheckpointWriter; slot: SteeringSlot; thoughtLog: ThoughtLog },
  stateWith: (turns: ProviderMessage[]) => LoopResumeState,
): Promise<ProviderMessage[]> => {
  const { slot } = input
  const candidates = await findSteeringCandidates(deps.prisma, slot)
  if (candidates.length === 0) return []
  const steers = await admit(deps, context, slot, candidates)
  if (steers.length === 0) return []
  const seqs = steers.flatMap(({ candidate }) => candidate.kind === 'chat' ? [candidate.seq] : [])
  const inputIds = steers.flatMap((steer) => inputIdOf(steer) ?? [])

  const claim = (): Promise<Delivered> => deps.prisma.$transaction(async (tx) => {
    const claimedMessages = seqs.length === 0 ? [] : await claimSteeringMessages(tx, {
      agentId: slot.agentId,
      ...(slot.principalUserId ? { principalUserId: slot.principalUserId } : {}),
      runId: slot.runId,
      seqs,
      taskId: context.task.id,
      threadId: slot.threadId,
    })
    const claimedMessageIds = new Set(claimedMessages.map((row) => row.messageId))
    const claimedInputIds = new Set(await claimSteeringInputs(tx, { inputIds, runId: slot.runId }))
    const taken = steers.filter((steer) => {
      const messageId = chatIdOf(steer)
      return messageId !== null ? claimedMessageIds.has(messageId) : claimedInputIds.has(inputIdOf(steer)!)
    })
    if (taken.length === 0) return { chunks: [], taken }
    // The ledger is monotone and durable before any state derived from what
    // it records; a rollback past this point leaves only lineage that, by
    // admission, restricts nothing.
    for (const { lineage } of taken) if (lineage) adoptLineage(context.consumedSources, lineage)
    // One thought-log chunk per steer, in arrival order, in this transaction:
    // a rollback leaves none, and the recorder's queue puts each after any
    // reasoning it had buffered.
    const chunks: MessageChunk[] = []
    for (const { candidate } of taken) {
      if (candidate.kind === 'chat') {
        const chunkId = await input.thoughtLog.appendMessage(tx, {
          content: candidate.message.content, messageId: candidate.messageId,
        })
        chunks.push({ chunkId, messageId: candidate.messageId })
      } else {
        const chunkId = await input.thoughtLog.appendMessage(tx, { content: candidate.content, messageId: null })
        await recordSteeringInputChunk(tx, { chunkId, inputId: candidate.inputId })
        chunks.push({ chunkId, messageId: null })
      }
    }
    await persistCurrentRunBasis(tx, context)
    if (!await input.crashCheckpoint.writeWithin(tx, stateWith(framed(taken)))) {
      throw new SteeringNotDurable(context.run.id)
    }
    return { chunks, taken }
  })
  const delivered = await claim().catch(async (error: unknown) => {
    // A commit whose acknowledgement was lost may still have landed, and then
    // the steers are gone from the queue and in the durable transcript.
    const landed = await landedSteers(deps.prisma, context.run.id, steers)
    if (landed.taken.length === 0) throw error
    return landed
  })
  await markTaken(deps, context, delivered.taken.flatMap((steer) => chatIdOf(steer) ?? []))
  for (const chunk of delivered.chunks) await input.thoughtLog.publishMessage(chunk)
  return framed(delivered.taken)
}

/**
 * The loop's `deliverSteering`, or undefined for a run that takes nothing
 * mid-run. A failure is insurance failing, never the run: whatever was not
 * taken stays waiting — a chat steer drains into a run of its own and a thought
 * steer is marked dropped when this one ends. `requesterUserId` is the run's
 * stored `steeringRequesterOf` answer; `thoughtLog` is the run's thinking
 * recorder, which writes each steer's chunk inside the claim.
 */
export const createRunSteering = (
  deps: ExecutionDependencies,
  context: RunContext,
  input: { crashCheckpoint: CrashCheckpointWriter; requesterUserId: string | null; thoughtLog: ThoughtLog },
): AgenticLoopInput['deliverSteering'] => {
  const { requesterUserId } = input
  if (!requesterUserId) return undefined
  return async (stateWith) => {
    // The run's own exchange: the reply thread it answers in, or its main chat.
    const slot: SteeringSlot = {
      agentId: context.agent.id,
      exchangeRootMessageId: context.replyRootMessageId ?? null,
      ...(context.run.principalUserId ? { principalUserId: context.run.principalUserId } : {}),
      requesterUserId,
      runId: context.run.id,
      threadId: context.run.threadId,
    }
    try {
      const { crashCheckpoint, thoughtLog } = input
      return await deliver(deps, context, { crashCheckpoint, slot, thoughtLog }, stateWith)
    } catch (error) {
      console.warn('[worker] could not hand waiting messages to run', context.run.id, error)
      return []
    }
  }
}
