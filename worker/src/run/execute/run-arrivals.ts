import { investigationReceipts, InvestigationReplayError, mergeInvestigationCitations } from './investigation-receipts.js'
import { readInvestigation } from '@nessie/schemas'
import { QueueRetryAfterError, type ProviderMessage } from '@nessie/runtime'
import { recordSteeringInputChunk, type SteeringSlot } from '@nessie/db'

import type { LoopArrivals } from '../agentic-loop-types.js'
import type { LoopResumeState } from '../loop-resume.js'
import { persistCurrentRunBasis } from './agent-message.js'
import {
  admitArrivals,
  readArrivedRows,
  type ConversationArrival,
  type ConversationReader,
} from './conversation-arrivals.js'
import { watermarkAfter, type ConversationWatermark } from './conversation-watermark.js'
import type { CrashCheckpointWriter } from './crash-checkpoint.js'
import { coverProviderInputComponent } from './provenanced-provider-input.js'
import {
  adoptLineage,
  chatIdOf,
  claimSteers,
  findSteers,
  landedSteers,
  markTaken,
  steeringSlotOf,
  steeringWaiting,
  STEERING_INSTRUCTION,
  type Steer,
} from './run-steering.js'
import type { ThinkingRecorder } from './thinking-recorder.js'
import { withTriggerWords } from './trigger-words.js'
import type { ExecutionDependencies, RunContext } from './types.js'

/**
 * What reaches a working run at a boundary (docs/standards/tech-and-run-budgets.md
 * → "A message reaches a working run"): the steers of the person it works for
 * (`run-steering.ts`) and every other message that arrived in its conversation
 * (`conversation-arrivals.ts`), appended to the transcript it is working from
 * in one arrival order under one framing instruction.
 *
 * What is taken is claimed in the transaction that writes the crash checkpoint
 * holding the new turns and the watermark past them, with one thought-log
 * `message` chunk per message read, so a worker that dies before the commit
 * leaves everything to be read again (a steer taken at a later boundary, or
 * drained or dropped when the run ends) and one that dies after resumes with
 * them in its transcript. Either way each is read once, and its chunk exists
 * only when the claim does.
 */

/**
 * What a delivery that holds anything besides the run's own steers tells the
 * model before the turns: everything is read, and only the exchange answered.
 */
export const CONVERSATION_UPDATE_INSTRUCTION = 'While you worked, new messages arrived in this conversation; '
  + 'they follow, each labelled with its thread. Those in your own exchange from the person you are working '
  + 'for are yours to answer here; the rest are context — take them into account, do not answer them in this reply.'

type ThoughtLog = Pick<ThinkingRecorder, 'appendMessage' | 'publishMessage'>

/** One thing a boundary reads: a steer the run takes, or a message it reads as context. */
type Read = { at: Date; steer: Steer } | { arrival: ConversationArrival; at: Date }

type MessageChunk = { chunkId: bigint; messageId: string | null }

type Delivered = { chunks: MessageChunk[]; reads: Read[]; taken: Steer[]; watermark: ConversationWatermark | null }

const inArrivalOrder = (reads: Read[]): Read[] => reads.sort((left, right) => left.at.getTime() - right.at.getTime())

/** The turns a delivery adds: one framing instruction, then each read in arrival order. */
const framed = (reads: readonly Read[]): ProviderMessage[] => reads.length === 0 ? [] : [
  coverProviderInputComponent({
    content: reads.some((read) => 'arrival' in read) ? CONVERSATION_UPDATE_INSTRUCTION : STEERING_INSTRUCTION,
    role: 'system',
  }, 'loop_instruction'),
  ...reads.map((read) => 'steer' in read ? read.steer.turn : read.arrival.turn),
]

/**
 * What a read is kept as in the thought log: the words as the run took them,
 * the chat message they were, or the thought steer whose row names the chunk.
 * Null for a withheld turn, which the run did not read.
 */
type ThoughtLogEntry = { content: string; inputId: string | null; messageId: string | null }

const thoughtLogEntryOf = (read: Read): ThoughtLogEntry | null => {
  if ('arrival' in read) {
    return read.arrival.readText === null
      ? null
      : { content: read.arrival.readText, inputId: null, messageId: read.arrival.messageId }
  }
  const { candidate } = read.steer
  return candidate.kind === 'chat'
    ? { content: candidate.message.content, inputId: null, messageId: candidate.messageId }
    : { content: candidate.content, inputId: candidate.inputId, messageId: null }
}

/** The mark past what was read, and past every chat steer taken whatever the read saw of it. */
const watermarkPast = (from: ConversationWatermark | null, taken: readonly Steer[]): ConversationWatermark | null =>
  watermarkAfter(from, taken.flatMap((steer) => {
    const messageId = chatIdOf(steer)
    return messageId ? [{ createdAt: steer.at, id: messageId }] : []
  }))

class ArrivalsNotDurable extends Error {
  constructor(runId: string) {
    super(`run ${runId}: the checkpoint holding what arrived could not be written; it is read again later`)
    this.name = 'ArrivalsNotDurable'
  }
}

type DeliveryInput = {
  crashCheckpoint: CrashCheckpointWriter
  reader: ConversationReader
  slot: SteeringSlot | null
  thoughtLog: ThoughtLog
}

const deliver = async (
  deps: ExecutionDependencies,
  context: RunContext,
  input: DeliveryInput,
  from: ConversationWatermark | null,
  stateWith: (turns: ProviderMessage[]) => LoopResumeState,
): Promise<{ turns: ProviderMessage[]; watermark: ConversationWatermark | null }> => {
  // The conversation first, then the steers: a steer written in between is
  // taken now and its message is read past by the mark, never read twice.
  const arrived = await readArrivedRows(deps.prisma, input.reader, from)
  const steers = input.slot
    ? await findSteers(deps, context, input.slot, input.reader.readPeople, input.reader.sourceActor,
      input.reader.timeZone) : []
  const steerMessageIds = new Set(steers.flatMap((steer) => chatIdOf(steer) ?? []))
  const arrivals = await admitArrivals(deps.prisma, input.reader,
    arrived.rows.filter((row) => !steerMessageIds.has(row.id)))
  if (steers.length === 0 && arrivals.length === 0) return { turns: [], watermark: arrived.watermark }

  const claim = (): Promise<Delivered> => deps.prisma.$transaction(async (tx) => {
    const taken = input.slot ? await claimSteers(tx, context, input.slot, steers) : []
    const reads = inArrivalOrder([
      ...taken.map((steer): Read => ({ at: steer.at, steer })),
      ...arrivals.map((arrival): Read => ({ arrival, at: arrival.at })),
    ])
    const watermark = watermarkPast(arrived.watermark, taken)
    if (reads.length === 0) return { chunks: [], reads, taken, watermark }
    // The ledger is monotone and durable before any state derived from what
    // it records; a rollback past this point leaves only lineage that, by
    // admission, restricts nothing. A context turn's lineage joined the sink
    // as it was admitted.
    for (const { lineage } of taken) if (lineage) adoptLineage(context.consumedSources, lineage)
    // One thought-log chunk per message read, in arrival order, in this
    // transaction: a rollback leaves none, and the recorder's queue puts each
    // after any reasoning it had buffered. A withheld turn was not read.
    const chunks: MessageChunk[] = []
    for (const read of reads) {
      const entry = thoughtLogEntryOf(read)
      if (!entry) continue
      const chunkId = await input.thoughtLog.appendMessage(tx, { content: entry.content, messageId: entry.messageId })
      if (entry.inputId) await recordSteeringInputChunk(tx, { chunkId, inputId: entry.inputId })
      chunks.push({ chunkId, messageId: entry.messageId })
    }
    await persistCurrentRunBasis(tx, context)
    const state = withTriggerWords({ ...stateWith(framed(reads)), conversationWatermark: watermark,
      investigationReceipts: investigationReceipts(mergeInvestigationCitations(context,
        taken.map(steer => steer.investigationCitation))) }, context)
    if (!await input.crashCheckpoint.writeWithin(tx, state)) throw new ArrivalsNotDurable(context.run.id)
    return { chunks, reads, taken, watermark }
  })
  const delivered = await claim().catch(async (error: unknown) => {
    // A commit whose acknowledgement was lost may still have landed. What it
    // took decides: its steers are gone from the queue and its chunks exist.
    // A fresh reading is not proof of the bytes in a committed selection. If the
    // claim is ambiguous, restart from the sealed transcript instead of rebuilding it.
    if (steers.some(steer => steer.investigationCitation
      || (steer.candidate.kind === 'chat' && readInvestigation(steer.candidate.message.metadata)))) {
      if (error instanceof ArrivalsNotDurable || error instanceof InvestigationReplayError) throw error
      throw new QueueRetryAfterError('The evidence checkpoint commit could not be confirmed.', 1_000)
    }
    const landed = await landedDelivery(deps, context.run.id, { arrived, arrivals, steers })
    if (!landed) throw error
    return landed
  })
  context.investigationCitations = mergeInvestigationCitations(context,
    delivered.taken.map(steer => steer.investigationCitation))
  await markTaken(deps, context, delivered.taken.flatMap((steer) => chatIdOf(steer) ?? []))
  for (const chunk of delivered.chunks) await input.thoughtLog.publishMessage(chunk)
  return { turns: framed(delivered.reads), watermark: delivered.watermark }
}

/**
 * After a lost acknowledgement: the delivery as it durably landed, or null
 * when nothing shows it did — a steer taken, or a chunk for a message read.
 */
const landedDelivery = async (
  deps: ExecutionDependencies,
  runId: string,
  input: {
    arrived: { watermark: ConversationWatermark | null }
    arrivals: readonly ConversationArrival[]
    steers: readonly Steer[]
  },
): Promise<Delivered | null> => {
  const readIds = input.arrivals.flatMap((arrival) => arrival.readText === null ? [] : [arrival.messageId])
  const [steers, contextChunks] = await Promise.all([
    landedSteers(deps.prisma, runId, input.steers),
    readIds.length === 0 ? Promise.resolve([]) : deps.prisma.runThinkingChunk.findMany({
      where: { kind: 'message', messageId: { in: readIds }, runId },
      select: { id: true, messageId: true },
    }),
  ])
  if (steers.length === 0 && contextChunks.length === 0) return null
  const taken = steers.map(({ steer }) => steer)
  const chunks: MessageChunk[] = [
    ...steers.flatMap(({ chunkId, steer }) => chunkId === null ? [] : [{ chunkId, messageId: chatIdOf(steer) }]),
    ...contextChunks.map((chunk) => ({ chunkId: chunk.id, messageId: chunk.messageId })),
  ]
  const reads = inArrivalOrder([
    ...taken.map((steer): Read => ({ at: steer.at, steer })),
    ...input.arrivals.map((arrival): Read => ({ arrival, at: arrival.at })),
  ])
  return { chunks, reads, taken, watermark: watermarkPast(input.arrived.watermark, taken) }
}

/**
 * The loop's `arrivals`. Every run reads its conversation as it works; only a
 * run with a live requester (`requesterUserId`, its stored
 * `steeringRequesterOf` answer) takes steers. `watermark` is where the run's
 * reading stands: its crash checkpoint's on a resume, else its window's. A
 * failure is insurance failing, never the run: whatever was not taken stays
 * waiting — a chat steer drains into a run of its own, a thought steer is
 * marked dropped when this one ends — and what arrived is read at the next
 * boundary.
 */
export const createRunArrivals = (
  deps: ExecutionDependencies,
  context: RunContext,
  input: {
    /**
     * The time, when it is due (`createRoundClock`): passing time reaches a
     * working run at the same boundary, appended after whatever else arrived.
     */
    clock?: (now: Date) => ProviderMessage | null
    crashCheckpoint: CrashCheckpointWriter
    reader: ConversationReader
    requesterUserId: string | null
    thoughtLog: ThoughtLog
    watermark: ConversationWatermark | null
  },
): LoopArrivals => {
  let watermark = input.watermark
  const slot = input.requesterUserId ? steeringSlotOf(context, input.requesterUserId) : null
  const withClock = (turns: ProviderMessage[]): ProviderMessage[] => {
    const clock = input.clock?.(new Date())
    return clock ? [...turns, clock] : turns
  }
  return {
    deliver: async (stateWith) => {
      try {
        const delivered = await deliver(deps, context, {
          crashCheckpoint: input.crashCheckpoint, reader: input.reader, slot, thoughtLog: input.thoughtLog,
        }, watermark, stateWith)
        watermark = delivered.watermark
        return withClock(delivered.turns)
      } catch (error) {
        if (error instanceof InvestigationReplayError || error instanceof QueueRetryAfterError) throw error
        console.warn('[worker] could not hand what arrived to run', context.run.id, error)
        return withClock([])
      }
    },
    ...(slot ? { steeringWaiting: () => steeringWaiting(deps, context, slot) } : {}),
    watermark: () => watermark,
  }
}
