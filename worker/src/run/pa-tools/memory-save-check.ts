import { auditSaveCheck, auditThought, captureThought, checkMemorySave, computeFingerprint, embedForCapture,
  isWidenableKind, loadHeldMemories, lockHeldMemory, recordAskedAgain, restateMemory, supersedeMemory, withTransaction,
  type CaptureThoughtInput } from '@nessie/memory'
import { originalHumanAuthorId, type LedgerAttribution, type MemorySaveKind } from '@nessie/runtime'
import { redactDetectedSecrets } from '@nessie/schemas'

import { runDelegationFacts } from '../execute/memory.js'
import { heldPreferences } from '../execute/personal-preference-recall.js'
import { resolveRunLiveEntitlements } from '../run-live-authority.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { reportUnfollowedMemory, traceUnfollowedMemory, type UnfollowedMemory } from './repeated-ask.js'

/**
 * `memory_save` beside what is already held
 * (docs/standards/agent-memories.md → "Before a memory is saved"). The agent
 * heard the conversation, so it names the memory a new one replaces and says
 * whether a wish is meant to last. Jev reads every save beside what is held
 * and only raises what it sees. A saved wish the last reply went without is
 * traced to its cause.
 */

type Run = NonNullable<BuiltinToolRuntimeContext['runContext']>
type Capture = NonNullable<BuiltinToolRuntimeContext['memoryCaptureConfig']>

type Held = {
  id: string
  content: string
  createdAt: Date
  metadata: Record<string, unknown>
  /** A newer word here may retire it: it was said here, and no other service holds it too. */
  retirable: boolean
  /** A run may have been refused it on purpose, so its absence from one is no fault. */
  mayHaveBeenKeptOut: boolean
}

/** What a new memory is read beside. */
type HeldHere = {
  /** The memories that count here the way the new one will, the named one first. */
  held: Held[]
  /** Ones that do not, because this run is not told them: the same words are still a new memory. */
  notTold: string[]
}

type SaveInput = {
  asker: { messageId: string; userId: string } | null
  capture: Capture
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
const preferencesHere = async (context: BuiltinToolRuntimeContext, { capture, run }: SaveInput): Promise<HeldHere> => {
  const { actorContext } = context
  const floor = run.recallFloor ?? { holdsProjectWriteTools: false }
  const userId = actorContext.actor.actorId
  const preferences = await heldPreferences(
    { learnedMemory: null, prisma: context.prisma,
      searchConfig: { lexicalOnly: capture.lexicalOnly, modelClient: capture.modelClient, pool: capture.pool } },
    run, { actorContext, interactive: context.run?.interactive === true, messageId: context.run?.messageId },
    { ...floor, facts: runDelegationFacts(run), entitlements: await resolveRunLiveEntitlements(context.prisma, {
      actorContext, organizationId: run.channel.organizationId,
      uoaIdentity: actorContext.actionContext.uoaIdentity, userId }) })
  const held: Held[] = []
  const notTold: string[] = []
  for (const { basis, createdAt, memory, saidHere, withheld } of preferences) {
    // One said elsewhere, or kept out of this run, would not be followed here
    // the way a new one is, so it is never "already there".
    if (!saidHere || withheld) { notTold.push(memory.id); continue }
    const metadata = recordOf(memory.metadata)
    held.push({ content: memory.content, createdAt, id: memory.id, metadata, mayHaveBeenKeptOut: basis.length > 0,
      retirable: !heldElsewhere(metadata) })
  }
  return { held, notTold }
}

const heldHere = async (context: BuiltinToolRuntimeContext, input: SaveInput,
  embedding: readonly number[] | null): Promise<HeldHere> => {
  const { asker, capture, kind, replaces, run, teamId } = input
  if (kind === 'preference') {
    const { held, notTold } = await preferencesHere(context, input)
    return { held: [...held.filter(({ id }) => id === replaces), ...held.filter(({ id }) => id !== replaces)], notTold }
  }
  const rows = await loadHeldMemories(capture.pool, {
    audienceId: run.channel.id, audienceType: 'channel', channelId: run.channel.id, embedding,
    embeddingModel: capture.modelClient.embeddingModel, kind, named: replaces,
    organizationId: run.channel.organizationId, teamId,
  })
  // A run that may write to a project is not told what a closed room remembers.
  const mayHaveBeenKeptOut = run.channel.visibility !== 'public' && run.recallFloor?.holdsProjectWriteTools !== false
  return { notTold: [], held: rows
    // Nobody records whom a saved fact is about, so a fact about a colleague is left out: a second line at worst.
    .filter(({ metadata }) => [undefined, null, asker?.userId].includes(metadata['subject_user_id'] as string | undefined))
    // A way of working and a fact never stand in for each other.
    .filter((row) => isWidenableKind(row.kind) === isWidenableKind(kind))
    // With nobody asking, what a conversation no longer holds to is settled after the run, from what was said.
    .map((row) => ({ ...row, mayHaveBeenKeptOut, retirable: asker !== null && !heldElsewhere(row.metadata) })) }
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

export type SavedMemory = {
  kept: 'new' | 'held'
  id: string
  /** The memory it retired, at the agent's word. */
  replaced: string | null
  /** The agent named one to replace, and Jev reads the two as standing side by side. */
  besideNamed: boolean
  /** Held memories Jev is sure it changes, left for the agent to decide. */
  mayReplace: string[]
  /** Their message says that the last reply went without it. */
  missed: boolean
  /** How often that was said in the last month, this time included. */
  timesAskedAgain: number
  /** Nothing yet: the person seems to mean this one answer, which the agent can tell better. */
} | { kept: 'unconfirmed' }

/** Why the last reply went without a memory their message says it should have followed. */
const unfollowedOf = (context: BuiltinToolRuntimeContext, { asker, run }: SaveInput, held: Held,
  turn: Turn | null): Promise<UnfollowedMemory | null> | null => {
  if (!asker || !turn || !run.recallFloor) return null
  const { metadata } = held
  // A wish corrected on a memory page is new text under an old run's name: no run was told it by saving.
  const toldRunIds = metadata['local_previous_revision_id'] ? []
    : [metadata['source_run_id'], metadata['last_repeated_run_id']].filter((id): id is string => typeof id === 'string')
  return traceUnfollowedMemory(context.prisma, { agentId: run.agent.id, complaint: turn.first,
    heldSince: held.createdAt, mayHaveBeenKeptOut: held.mayHaveBeenKeptOut, memoryId: held.id,
    threadId: run.run.threadId, toldRunIds, userId: asker.userId })
}

const saveBeside = async (context: BuiltinToolRuntimeContext, input: SaveInput,
  asked: Set<string>): Promise<SavedMemory> => {
  const { asker, capture, kind, memory, replaces, run, usage } = input
  const runId = run.run.id
  const embedding = await embedForCapture(memory.content, capture, usage)
  // Reading what is held is a help, never a condition of saving.
  const [{ held, notTold }, turn] = await Promise.all([heldHere(context, input, embedding), turnOf(context, input)])
    .catch((error: unknown) => {
      console.warn('[worker.memory] held memories could not be read, saving unchecked:', {
        error: error instanceof Error ? error.name : 'unknown', runId })
      return [{ held: [], notTold: [] }, null] as [HeldHere, null]
    })
  const named = held.find(({ id, retirable }) => id === replaces && retirable)
  // Asked directly, as the embedding above is: the run's own evaluator carries
  // the whole prompt along, and the two together pass what Jev can read.
  const client = context.mayClassify ? capture.decisionClient : undefined
  const check = client ? await checkMemorySave(
    (question) => client.evaluate({ ...question, signal: context.signal, usage }),
    { held, latestMessage: turn?.text, proposed: memory.content, replacing: named !== undefined,
      wish: kind === 'preference' }) : null
  // Naming one that says the same is the agent's word that the new text says it better.
  const same = held.find(({ id }) => id === check?.sameAs && id !== named?.id)
  // Asked once for each text, and the same save sent again is the answer.
  const question = computeFingerprint(memory.content)
  const settled = asked.has(question)
  if (check?.passing && !same && !settled) {
    asked.add(question)
    console.info('[worker.memory] a save was asked about before it was kept', { runId, ...check.verdict })
    return { kept: 'unconfirmed' }
  }
  // Two that stand side by side are both kept, until the agent sends it again; one the person said nothing of stays.
  const beside = named && check?.separate.includes(named.id) && !asked.has(`${question}:${named.id}`)
  if (beside) asked.add(`${question}:${named.id}`)
  const retiring = beside || check?.notTheirs ? undefined : named
  const concerned = same ?? named
  const unfollowed = check?.missed && concerned ? await unfollowedOf(context, input, concerned, turn) : null
  const saved = await withTransaction(capture.pool, async (db) => {
    const replaced = retiring && await lockHeldMemory(db, retiring.id) ? retiring.id : null
    const again = same && await restateMemory(db, { runId, thoughtId: same.id }) ? same.id : null
    const thought = again ? null : await captureThought({ ...memory, embedding, notHeldAs: notTold,
      metadata: { ...memory.metadata, ...(replaced ? { supersedes: replaced } : {}) } }, capture, db)
    // Word for word the same counts as their newest word too.
    if (thought?.isDuplicate) await restateMemory(db, { runId, thoughtId: thought.id })
    const id = again ?? thought!.id
    const retired = replaced !== id ? replaced : null
    if (retired) {
      await supersedeMemory(db, { supersededBy: id, thoughtId: retired })
      await auditThought(db, { action: 'replaced', actorId: run.agent.id, actorType: 'agent', thoughtId: retired,
        diff: { messageId: asker?.messageId, nextId: id, requestedBy: asker?.userId, runId } })
    }
    const kept = again || thought!.isDuplicate ? 'held' as const : 'new' as const
    if (check) await auditSaveCheck(db, { agentId: run.agent.id, askedWhetherItLasts: settled, runId, thoughtId: id,
      outcome: retired ? 'replaced' : beside ? 'kept_both' : kept, verdict: check.verdict })
    const complaint = unfollowed && asker && turn ? await recordAskedAgain(db, { cause: unfollowed.cause,
      messageId: turn.first.id, replaced: retired, runId, userId: asker.userId,
      // What was said about one that stays is said about that one, not about its new neighbour.
      thoughtId: concerned === named && named && !retired ? named.id : id }) : null
    return { complaint, id, kept, retired }
  })
  if (unfollowed && saved.complaint?.recorded) reportUnfollowedMemory(unfollowed, { id: concerned!.id, kind })
  return { besideNamed: beside === true, id: saved.id, kept: saved.kept, missed: saved.complaint !== null,
    mayReplace: held.filter(({ id, retirable }) => retirable && id !== named?.id && check?.replaces.includes(id))
      .map(({ id }) => id),
    replaced: saved.retired, timesAskedAgain: saved.complaint?.times ?? 0 }
}

/** One at a time within a run, so two saves of one turn read each other. */
export const saveCheckedMemory = async (
  context: BuiltinToolRuntimeContext, input: SaveInput,
): Promise<SavedMemory> => {
  const saves = input.run.memorySaves ??= { asked: new Set(), last: Promise.resolve() }
  const saving = saves.last.then(() => saveBeside(context, input, saves.asked))
  saves.last = saving.catch(() => undefined)
  return saving
}
