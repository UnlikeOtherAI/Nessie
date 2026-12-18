import { captureThought, checkMemorySave, embedForCapture, loadHeldMemories, lockHeldMemory, restateMemory,
  supersedeMemory, withTransaction, type CaptureThoughtInput, type SaveCheck } from '@nessie/memory'
import { originalHumanAuthorId, type LedgerAttribution, type MemorySaveKind } from '@nessie/runtime'
import { redactDetectedSecrets } from '@nessie/schemas'

import { runDelegationFacts } from '../execute/memory.js'
import { heldPreferences } from '../execute/personal-preference-recall.js'
import { resolveRunLiveEntitlements } from '../run-live-authority.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { reportUnfollowedMemory, traceUnfollowedMemory } from './repeated-ask.js'

/**
 * `memory_save` beside what is already held
 * (docs/standards/agent-memories.md → "Before a memory is saved"). The agent
 * heard the conversation, so it names the memory a new one replaces and says
 * whether a wish is meant to last. Jev reads what the agent left unsaid and
 * only raises it. A saved wish the last reply went without is traced to its
 * cause.
 */

type Run = NonNullable<BuiltinToolRuntimeContext['runContext']>
type Capture = NonNullable<BuiltinToolRuntimeContext['memoryCaptureConfig']>

type Held = {
  id: string
  content: string
  createdAt: Date
  metadata: Record<string, unknown>
  /** What was just said is measured against it: it counts here in the same way. */
  compared: boolean
  /** A newer word here may retire it: it was said here, and no other service holds it too. */
  retirable: boolean
  /** A run may have been refused it on purpose, so its absence from one is no fault. */
  mayHaveBeenKeptOut: boolean
}

type SaveInput = {
  asker: { messageId: string; userId: string } | null
  capture: Capture
  /** The agent answered the question this tool asked about whether it lasts. */
  confirmed: boolean
  kind: MemorySaveKind
  /** The held memory the agent says this one corrects, changes or withdraws. */
  replaces: string | null
  run: Run
  teamId: string
  usage: LedgerAttribution
  memory: CaptureThoughtInput
}

/** What the person wrote in this turn, and the first message of it. */
type Turn = { first: { createdAt: Date; id: string; rootMessageId: string | null }; text: string }

const recordOf = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

/** The memory service corrects and forgets its own copies (**Update memory**, **Forget**). */
const heldElsewhere = (metadata: Record<string, unknown>): boolean => typeof metadata['remember_revision_id'] === 'string'

/** The asking person's preferences that count here, read exactly as a run is told them. */
const preferencesHere = async (context: BuiltinToolRuntimeContext, { capture, run }: SaveInput): Promise<Held[]> => {
  const { actorContext } = context
  const floor = run.recallFloor ?? { holdsProjectWriteTools: false }
  const userId = actorContext.actor.actorId
  const held = await heldPreferences(
    { learnedMemory: null, prisma: context.prisma,
      searchConfig: { lexicalOnly: capture.lexicalOnly, modelClient: capture.modelClient, pool: capture.pool } },
    run, { actorContext, interactive: context.run?.interactive === true, messageId: context.run?.messageId },
    { ...floor, facts: runDelegationFacts(run), entitlements: await resolveRunLiveEntitlements(context.prisma, {
      actorContext, organizationId: run.channel.organizationId,
      uoaIdentity: actorContext.actionContext.uoaIdentity, userId }) })
  return held.map(({ basis, createdAt, memory, saidHere, withheld }) => {
    const metadata = recordOf(memory.metadata)
    return { content: memory.content, createdAt, id: memory.id, metadata,
      // One said elsewhere, or kept out of this run, would not be followed here
      // the way a new one is, so it is never "already there".
      compared: saidHere && !withheld, mayHaveBeenKeptOut: basis.length > 0,
      retirable: saidHere && !heldElsewhere(metadata) }
  })
}

const heldHere = async (context: BuiltinToolRuntimeContext, input: SaveInput,
  embedding: readonly number[] | null): Promise<Held[]> => {
  if (input.kind === 'preference') return preferencesHere(context, input)
  const { asker, capture, kind, replaces, run, teamId } = input
  const rows = await loadHeldMemories(capture.pool, {
    audienceId: run.channel.id, audienceType: 'channel', channelId: run.channel.id, embedding,
    embeddingModel: capture.modelClient.embeddingModel, organizationId: run.channel.organizationId,
    subjectUserId: asker?.userId ?? null, teamId, ...(replaces ? { id: replaces } : { kind }),
  })
  // A run that may write to a project is not told what a closed room remembers.
  const mayHaveBeenKeptOut = run.channel.visibility !== 'public' && run.recallFloor?.holdsProjectWriteTools !== false
  return rows.map((row) => ({ ...row, compared: true, mayHaveBeenKeptOut, retirable: !heldElsewhere(row.metadata) }))
}

/** The asking person's own messages this run answers, the ones it was folded from included. */
const turnOf = async (context: BuiltinToolRuntimeContext, { asker, run }: SaveInput): Promise<Turn | null> => {
  if (!asker) return null
  const messages = (await context.prisma.message.findMany({
    where: { deletedAt: null, id: { in: [...new Set([asker.messageId, ...context.run?.batchMessageIds ?? []])] },
      threadId: run.run.threadId },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { agentId: true, content: true, createdAt: true, id: true, metadata: true, onBehalfOfUserId: true,
      role: true, rootMessageId: true, userId: true },
  })).filter((message) => originalHumanAuthorId(message) === asker.userId)
  const text = messages.map((message) => message.content.trim()).filter(Boolean).join('\n')
  return messages[0] && text ? { first: messages[0], text: redactDetectedSecrets(text) } : null
}

export type SavedMemory =
  | { kept: 'new'; id: string
    /** The memory it retired, at the agent's word. */
    replaced: string | null
    /** Held memories Jev is sure it changes, left for the agent to decide. */
    mayReplace: { id: string; content: string }[] }
  | { kept: 'held'; id: string; content: string
    /** How often the last month's replies went without it; 0 when the last one did not. */
    timesAskedAgain: number }
  /** Nothing yet: the person seems to mean this one answer, which the agent can tell better. */
  | { kept: 'unconfirmed' }

/** Their newest word is the one already held. Null when it was forgotten while this was read. */
const saidAgain = async (context: BuiltinToolRuntimeContext, input: SaveInput, held: Held, turn: Turn | null,
  check: SaveCheck): Promise<SavedMemory | null> => {
  const { asker, capture, kind, run } = input
  const runId = run.run.id
  const toldRunIds = [held.metadata['source_run_id'], held.metadata['last_repeated_run_id']]
    .filter((id): id is string => typeof id === 'string')
  const unfollowed = check.missed && asker && turn && run.recallFloor
    ? await traceUnfollowedMemory(context.prisma, { agentId: run.agent.id, complaint: turn.first,
      heldSince: held.createdAt, mayHaveBeenKeptOut: held.mayHaveBeenKeptOut, memoryId: held.id,
      threadId: run.run.threadId, toldRunIds, userId: asker.userId })
    : null
  const restated = await withTransaction(capture.pool, (db) => restateMemory(db, { runId, thoughtId: held.id,
    askedAgain: unfollowed && turn ? { cause: unfollowed.cause, messageId: turn.first.id } : null }))
  if (!restated) return null
  if (unfollowed && restated.recorded) reportUnfollowedMemory(unfollowed, { id: held.id, kind })
  return { content: held.content, id: held.id, kept: 'held', timesAskedAgain: unfollowed ? restated.timesAskedAgain : 0 }
}

export const saveCheckedMemory = async (
  context: BuiltinToolRuntimeContext, input: SaveInput,
): Promise<SavedMemory> => {
  const { capture, confirmed, memory, replaces, run, usage } = input
  const embedding = await embedForCapture(memory.content, capture, usage)
  // Reading what is held is a help, never a condition of saving.
  const [held, turn] = await Promise.all([heldHere(context, input, embedding), turnOf(context, input)])
    .catch((error: unknown) => {
      console.warn('[worker.memory] held memories could not be read, saving unchecked:', {
        error: error instanceof Error ? error.name : 'unknown', runId: run.run.id })
      return [[], null] as [Held[], null]
    })
  // Asked directly, as the embedding above is: the run's own evaluator carries
  // the whole prompt along, and the two together pass what Jev can read.
  const client = context.mayClassify && !confirmed && !replaces ? capture.decisionClient : undefined
  const check = client ? await checkMemorySave((question) => client.evaluate({ ...question, usage }), {
    held: held.filter((one) => one.compared), latestMessage: turn?.text, proposed: memory.content }) : null
  if (check?.passing) return { kept: 'unconfirmed' }
  const same = held.find((one) => one.id === check?.sameAs)
  const again = same && await saidAgain(context, input, same, turn, check!)
  if (again) return again
  const named = held.find((one) => one.id === replaces && one.retirable)
  return withTransaction(capture.pool, async (db): Promise<SavedMemory> => {
    const retires = named && await lockHeldMemory(db, named.id) ? named.id : null
    const thought = await captureThought({ ...memory, embedding, metadata: { ...memory.metadata,
      ...(retires ? { supersedes: retires } : {}), ...(check ? { save_check: check.verdict } : {}),
      ...(confirmed ? { save_confirmed: true } : {}) } }, capture, db)
    // Word for word the same counts as their newest word too, and nothing is concluded about why.
    if (thought.isDuplicate) await restateMemory(db, { runId: run.run.id, thoughtId: thought.id })
    const replaced = retires !== thought.id ? retires : null
    if (replaced) await supersedeMemory(db, { supersededBy: thought.id, thoughtId: replaced })
    return thought.isDuplicate && !replaced
      ? { content: memory.content, id: thought.id, kept: 'held', timesAskedAgain: 0 }
      : { id: thought.id, kept: 'new', replaced,
        mayReplace: held.filter((one) => one.retirable && check?.replaces.includes(one.id))
          .map(({ content, id }) => ({ content, id })) }
  })
}
