import {
  loadThoughtDisclosureLineage,
  thoughtIdsInTeam,
  thoughtOfRecord,
  type AccessibleScopes,
  type ThoughtDisclosureLineage,
} from '@nessie/memory'
import type { RememberDescriptor, RunExecuteJobPayload } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'

import {
  agentMemoryEnabled,
  isBlockDescriptor,
  learnedDescriptorText,
  loadQuestionVector,
  recallLearnedMemories,
  reportLearnedUse,
  runMemoryPerson,
  type LearnedRecall,
} from '../learned-memory.js'
import type { RecallJudge } from './recall-judge.js'
import type { ExecutionDependencies, RunContext } from './types.js'

/**
 * The learned half of the one recall entry point (`recallMemories`): the
 * memory service's card and discover, asked beside the thought search and held
 * to the same gate (docs/standards/agent-memories.md → "Learned recall and
 * admission").
 */

/**
 * What a recall needs: the thought search's, the memory service beside it
 * (none when absent), and Jev for automatic recall's relevance judge (none off Ledger).
 */
export type RecallDeps = Pick<ExecutionDependencies, 'decisionClient' | 'learnedMemory' | 'prisma' | 'searchConfig'>

type Scopes = Pick<AccessibleScopes, 'audienceIds' | 'audienceTypes'>
type Queryable = ExecutionDependencies['searchConfig']['pool']

export const scopeKeysOf = (scopes: Scopes): string[] =>
  scopes.audienceTypes.flatMap((type, index) => scopes.audienceIds[index] ? [`${type}:${scopes.audienceIds[index]}`] : [])

/**
 * The places a search the person asked for may reach in the memory service:
 * theirs, less any private room but this one. A memory Nessie cannot place
 * carries no sources it can see, so a private conversation's — whose words
 * only their author may share — stays with what carries its lineage.
 */
const requestedLearnedKeys = async (prisma: PrismaClient, reach: Scopes, channelId: string): Promise<string[]> => {
  const keys = scopeKeysOf(reach)
  const channelIds = keys.filter((key) => key.startsWith('channel:')).map((key) => key.slice('channel:'.length))
  const open = new Set((await prisma.channel.findMany({
    select: { id: true }, where: { id: { in: channelIds }, visibility: 'public' },
  })).map((row) => row.id))
  return keys.filter((key) => !key.startsWith('channel:') || open.has(key.slice('channel:'.length))
    || key === `channel:${channelId}`)
}

/**
 * Discovered memories held to the gate thoughts pass. One admitted from a
 * Nessie thought is placed by that thought: live, in the run's team, visible
 * to the running agent and the output's audience the way the indexed search
 * judges it, and its audience and whole lineage judged by `admit` exactly as
 * recall judges the thought itself. One Nessie cannot place has no sources it
 * can see, so only a search the person asked for takes it — inside the places
 * that search sent, the person's own reach, as the Memories view's search
 * does — and automatic recall in a room never does.
 */
const placeDescriptors = async (
  db: Queryable,
  descriptors: readonly RememberDescriptor[],
  input: {
    admit: (lineage: ThoughtDisclosureLineage) => boolean
    agentId: string
    organizationId: string
    output: { audienceId: string; audienceType: 'channel' | 'user' }
    requested: boolean
    teamId: string
  },
): Promise<{ descriptors: RememberDescriptor[]; lineages: ThoughtDisclosureLineage[] }> => {
  const ids = [...new Set(descriptors.flatMap((descriptor) => thoughtOfRecord(descriptor.recordId) ?? []))]
  const placed = new Map<string, ThoughtDisclosureLineage>()
  if (ids.length > 0) {
    const live = await db.query(
      `SELECT t.id FROM thoughts t
       WHERE t.id = ANY($1::uuid[]) AND t.organization_id = $2::uuid AND t.deleted_at IS NULL
         AND t.audience_type IS NOT NULL AND t.audience_id IS NOT NULL
         AND COALESCE(t.metadata->>'suppressed', '') <> 'true'
         AND COALESCE(t.metadata->>'suppressionState', '') <> 'suppressed'
         AND t.metadata->>'remember_pending_failure' IS NULL
         AND (t.private_to_agent_id IS NULL OR t.private_to_agent_id = $5::uuid)
         AND thought_audience_compatible_with_output(
           t.audience_type, t.audience_id, $3::"ThoughtAudienceType", $4::uuid, t.organization_id)`,
      [ids, input.organizationId, input.output.audienceType, input.output.audienceId, input.agentId],
    )
    const inTeam = await thoughtIdsInTeam(db, (live.rows as { id: string }[]).map((row) => row.id), input.teamId)
    for (const lineage of await loadThoughtDisclosureLineage(db, [...inTeam])) {
      if (input.admit(lineage)) placed.set(lineage.thoughtId, lineage)
    }
  }
  const kept = descriptors.filter((descriptor) => {
    const thoughtId = thoughtOfRecord(descriptor.recordId)
    return thoughtId ? placed.has(thoughtId) : input.requested
  })
  const keptIds = new Set(kept.flatMap((descriptor) => thoughtOfRecord(descriptor.recordId) ?? []))
  return { descriptors: kept, lineages: [...placed.values()].filter((lineage) => keptIds.has(lineage.thoughtId)) }
}

/**
 * What automatic recall keeps of the gated discoveries: the judge's pick of
 * those the block would show and, as before, the rest of the search's first
 * `limit`, which the block never shows.
 */
const judgedDescriptors = async (
  judge: RecallJudge,
  gated: readonly RememberDescriptor[],
  limit: number,
): Promise<RememberDescriptor[]> => {
  const shown = await judge.select(
    gated.filter(isBlockDescriptor).map((descriptor) => ({ descriptor, id: descriptor.revisionId })),
    (candidate) => learnedDescriptorText(candidate.descriptor),
    limit,
  )
  return [
    ...shown.map((candidate) => candidate.descriptor),
    ...gated.slice(0, limit).filter((descriptor) => !isBlockDescriptor(descriptor)),
  ]
}

/**
 * The learned half of one recall: the card and one discover, in the places the
 * gate computed — the room's for automatic recall, the person's for a search
 * they asked for — with the question's own embedding when it has one, then
 * held to the gate. Automatic recall's judge then picks among the discovered
 * memories the block would show, from a deeper search, before any is reported
 * or admitted. What was loaded is reported afterwards, never waited for.
 * Null when the service is not set up, the agent's memory is off, or there is
 * no person whose session fits the run's team.
 */
export const learnedRecallFor = async (
  deps: RecallDeps,
  context: RunContext,
  payload: Pick<RunExecuteJobPayload, 'actorContext'> & { messageId?: string },
  input: {
    admit: (lineage: ThoughtDisclosureLineage) => boolean
    contained: Scopes
    /** Automatic recall's relevance judge; a search the person asked for has none. */
    judge?: RecallJudge | null
    limit: number
    query: string
    reach: Scopes
    requestedBy: string | null
    teamId: string
  },
): Promise<{ learned: LearnedRecall; lineages: ThoughtDisclosureLineage[] } | null> => {
  const service = deps.learnedMemory ?? null
  if (!service || !(await agentMemoryEnabled(deps.prisma, context.agent.id))) return null
  const person = await runMemoryPerson(deps.prisma, payload.actorContext, {
    agentId: context.agent.id, channelId: context.channel.id, runId: context.run.id, teamId: input.teamId,
  })
  if (!person) return null
  const requested = input.requestedBy !== null
  const [scopeKeys, queryVector] = await Promise.all([
    requested ? requestedLearnedKeys(deps.prisma, input.reach, context.channel.id) : scopeKeysOf(input.contained),
    loadQuestionVector(deps.prisma, {
      embeddingModel: deps.searchConfig.modelClient.embeddingModel, messageId: payload.messageId,
    }).catch(() => null),
  ])
  const judge = requested ? null : input.judge ?? null
  const recall = await recallLearnedMemories(service, person, {
    limit: judge ? judge.depth(input.limit) : input.limit, query: input.query, queryVector, scopeKeys,
  })
  const gated = await placeDescriptors(deps.searchConfig.pool, recall.descriptors, {
    admit: input.admit,
    agentId: context.agent.id,
    organizationId: context.channel.organizationId,
    output: input.requestedBy
      ? { audienceId: input.requestedBy, audienceType: 'user' }
      : { audienceId: context.channel.id, audienceType: 'channel' },
    requested,
    teamId: input.teamId,
  })
  const descriptors = judge ? await judgedDescriptors(judge, gated.descriptors, input.limit) : gated.descriptors
  const keptThoughts = new Set(descriptors.flatMap((descriptor) => thoughtOfRecord(descriptor.recordId) ?? []))
  const placed = {
    descriptors,
    lineages: gated.lineages.filter((lineage) => keptThoughts.has(lineage.thoughtId)),
  }
  reportLearnedUse(service, person, {
    descriptors: placed.descriptors, kind: requested ? 'selected' : 'retrieved', runId: context.run.id,
  })
  // A personal memory Nessie cannot place, found by a search the person asked
  // for, is their own estate (rule 4); a placed one brings its own lineage.
  const ownEstate = input.requestedBy && placed.descriptors.some((descriptor) =>
    descriptor.cohort.scope === 'personal' && !thoughtOfRecord(descriptor.recordId))
    ? [{ scopeId: input.requestedBy, scopeType: 'user' }]
    : []
  return {
    learned: { ...recall, descriptors: placed.descriptors, scopes: [...recall.scopes, ...ownEstate] },
    lineages: placed.lineages,
  }
}

/**
 * The learned revisions a run's recalled thoughts already show: those admitted
 * from a recalled thought, by record or by the revision it was admitted as.
 * Loaded once, as the thought.
 */
export const learnedShownByThoughts = (
  memories: readonly { id: string; metadata?: unknown }[],
  learned: LearnedRecall,
): Set<string> => {
  const thoughtIds = new Set(memories.map((memory) => memory.id))
  const shown = new Set(memories.flatMap((memory) => {
    const revision = (memory.metadata as Record<string, unknown> | null | undefined)?.['remember_revision_id']
    return typeof revision === 'string' ? [revision] : []
  }))
  for (const item of [...learned.entries, ...learned.descriptors]) {
    const thoughtId = thoughtOfRecord(item.recordId)
    if (thoughtId && thoughtIds.has(thoughtId)) shown.add(item.revisionId)
  }
  return shown
}
