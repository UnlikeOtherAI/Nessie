import { captureThought, checkMemorySave, embedForCapture, loadHeldMemories, restateMemory, supersedeMemory,
  withTransaction, type CaptureThoughtInput, type SaveCheck } from '@nessie/memory'
import { originalHumanAuthorId, type LedgerAttribution, type MemorySaveKind } from '@nessie/runtime'
import { NESSIE_SUPPORT_REPORT_TOOL, redactDetectedSecrets } from '@nessie/schemas'

import { runDelegationFacts } from '../execute/memory.js'
import { heldPreferences } from '../execute/personal-preference-recall.js'
import { resolveRunLiveEntitlements } from '../run-live-authority.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { traceUnfollowedMemory } from './repeated-ask.js'

/**
 * `memory_save` beside what is already held
 * (docs/standards/agent-memories.md → "Before a memory is saved"): one Jev
 * call decides whether the memory is kept, and what it replaces. A wish that
 * was saved and still had to be repeated is traced to its cause.
 */

type Run = NonNullable<BuiltinToolRuntimeContext['runContext']>
type Capture = NonNullable<BuiltinToolRuntimeContext['memoryCaptureConfig']>

type Held = {
  id: string
  content: string
  createdAt: Date
  /** Runs that were told it when it was said, not by recall. */
  toldRunIds: string[]
  /** A newer word here may retire it: it was said here, and no other service holds it too. */
  retirable: boolean
  /** Kept out of this run on purpose, so its absence is no fault. */
  withheld: boolean
}

type CheckInput = {
  asker: { messageId: string; userId: string } | null
  capture: Capture
  kind: MemorySaveKind
  run: Run
  teamId: string
  usage: LedgerAttribution
  memory: CaptureThoughtInput
}

const recordOf = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

/** The asking person's preferences that count here, read exactly as a run is told them. */
const preferencesHere = async (context: BuiltinToolRuntimeContext, { capture, run }: CheckInput): Promise<Held[]> => {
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
  return held.map(({ createdAt, memory, saidHere, withheld }) => {
    const metadata = recordOf(memory.metadata)
    return { content: memory.content, createdAt, id: memory.id, withheld,
      retirable: saidHere && typeof metadata['remember_revision_id'] !== 'string',
      toldRunIds: [metadata['source_run_id'], metadata['last_repeated_run_id']]
        .filter((id): id is string => typeof id === 'string') }
  })
}

const heldHere = async (context: BuiltinToolRuntimeContext, input: CheckInput,
  embedding: readonly number[] | null): Promise<Held[]> => {
  if (input.kind === 'preference') return preferencesHere(context, input)
  const { capture, kind, run, teamId } = input
  return (await loadHeldMemories(capture.pool, {
    audienceId: run.channel.id, audienceType: 'channel', channelId: run.channel.id, embedding,
    embeddingModel: capture.modelClient.embeddingModel, kind, organizationId: run.channel.organizationId, teamId,
  })).map((memory) => ({ ...memory, retirable: true, toldRunIds: [], withheld: false }))
}

/** What the person wrote in this turn, the messages it was folded from included. */
const turnText = async (context: BuiltinToolRuntimeContext, input: CheckInput): Promise<string | null> => {
  const { asker, run } = input
  if (!asker) return null
  const messages = await context.prisma.message.findMany({
    where: { deletedAt: null, id: { in: [...new Set([asker.messageId, ...context.run?.batchMessageIds ?? []])] },
      threadId: run.run.threadId },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { agentId: true, content: true, metadata: true, onBehalfOfUserId: true, role: true, userId: true },
  })
  const said = messages.filter((message) => originalHumanAuthorId(message) === asker.userId)
    .map((message) => message.content.trim()).filter(Boolean)
  return said.length > 0 ? redactDetectedSecrets(said.join('\n')) : null
}

/**
 * Somebody said a held memory again. Their newest word counts as newest, and
 * when the reply before went without it the cause is recorded.
 */
const repeated = async (context: BuiltinToolRuntimeContext, input: CheckInput, held: Held,
  said: SaveCheck['said']): Promise<number> => {
  const { asker, kind, run } = input
  if (!asker || !said) return 0
  // A preference said twice was not followed the first time. A fact said twice
  // may only have come up again, unless the person shows they told it before.
  const missed = (kind === 'preference' || said === 'again') && run.recallFloor && !held.withheld
    ? await traceUnfollowedMemory(context.prisma, { agentId: run.agent.id, channelId: run.channel.id,
      heldSince: held.createdAt, kind, memoryId: held.id, runId: run.run.id, toldRunIds: held.toldRunIds,
      userId: asker.userId })
    : null
  return restateMemory(input.capture.pool, { askedAgain: missed !== null, runId: run.run.id, thoughtId: held.id })
}

export type SavedMemory =
  | { kept: 'new'; id: string; replaced: string[] }
  | { kept: 'held'; id: string; note: string }
  | { kept: 'nothing' }

/** What the agent is told to do about a wish somebody had to repeat. */
const repeatNote = (context: BuiltinToolRuntimeContext, times: number): string => {
  if (times === 0) return ''
  const asked = ' They have had to ask for this again, so follow it strictly from this reply on.'
  return times > 1 && context.resolvedBuiltinToolIds?.has(NESSIE_SUPPORT_REPORT_TOOL)
    ? `${asked} It keeps happening, which is a fault worth reporting: offer it with ${NESSIE_SUPPORT_REPORT_TOOL}.`
    : asked
}

export const saveCheckedMemory = async (
  context: BuiltinToolRuntimeContext, input: CheckInput,
): Promise<SavedMemory> => {
  const { asker, capture, memory } = input
  const embedding = await embedForCapture(memory.content, capture, input.usage)
  // Reading what is held is a help, never a condition of saving.
  const [held, latestMessage] = await Promise.all([
    heldHere(context, input, embedding), turnText(context, input),
  ]).catch((error: unknown) => {
    console.warn('[worker.memory] held memories could not be read, saving unchecked:', {
      error: error instanceof Error ? error.name : 'unknown', runId: input.run.run.id })
    return [[], null] as [Held[], null]
  })
  const check = await checkMemorySave(context.decide, { held, judgeLasting: true, latestMessage,
    proposed: memory.content })
  const find = (id: string | null): Held | undefined => held.find((candidate) => candidate.id === id)
  const retired = (check?.replaces ?? []).filter((id) => find(id)?.retirable)
  const same = find(check?.sameAs ?? null)
  if (same) {
    for (const thoughtId of retired) await supersedeMemory(capture.pool, { supersededBy: same.id, thoughtId })
    return { id: same.id, kept: 'held', note: repeatNote(context, await repeated(context, input, same, check!.said)) }
  }
  if (check?.passing && retired.length === 0) return { kept: 'nothing' }
  const saved = await withTransaction(capture.pool, async (db) => {
    const thought = await captureThought({ ...memory, embedding,
      metadata: { ...memory.metadata, ...(retired[0] ? { supersedes: retired[0] } : {}) } }, capture, db)
    for (const thoughtId of retired) {
      if (thoughtId !== thought.id) await supersedeMemory(db, { supersededBy: thought.id, thoughtId })
    }
    return thought
  })
  if (!saved.isDuplicate) return { id: saved.id, kept: 'new', replaced: retired }
  // Word for word the same, found without a sure answer from Jev: it still
  // counts as their newest word, and nothing is concluded about why.
  if (asker) await restateMemory(capture.pool, { askedAgain: false, runId: input.run.run.id, thoughtId: saved.id })
  return { id: saved.id, kept: 'held', note: '' }
}
