import {
  thoughtOfRecord,
  type AccessibleScopes,
  type ThoughtDisclosureLineage,
} from '@nessie/memory'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'

import {
  agentMemoryEnabled,
  loadQuestionVector,
  recallLearnedMemories,
  reportLearnedUse,
  runMemoryPerson,
  type LearnedRecall,
} from '../learned-memory.js'
import type { ExecutionDependencies, RunContext } from './types.js'
import { placeLearnedRecall } from './learned-placement.js'

/**
 * The learned half of the one recall entry point (`recallMemories`): the
 * memory service's card and discover, asked beside the thought search and held
 * to the same gate (docs/standards/agent-memories.md → "Learned recall and
 * admission").
 */

/** What a recall needs: the thought search's, and the memory service beside it (none when absent). */
export type RecallDeps = Pick<ExecutionDependencies, 'learnedMemory' | 'prisma' | 'searchConfig'>

type Scopes = Pick<AccessibleScopes, 'audienceIds' | 'audienceTypes'>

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
    select: { id: true }, where: { id: { in: channelIds }, visibility: 'public',
      type: 'standard', systemChannelType: null, deletedAt: null, project: { deletedAt: null } },
  })).map((row) => row.id))
  return keys.filter((key) => !key.startsWith('channel:') || open.has(key.slice('channel:'.length))
    || key === `channel:${channelId}`)
}

/**
 * The learned half of one recall: the card and one discover, in the places the
 * gate computed — the room's for automatic recall, the person's for a search
 * they asked for — with the question's own embedding when it has one, then
 * held to the gate. What was loaded is reported afterwards, never waited for.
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
    limit: number
    query: string
    reach: Scopes
    refreshScopes: () => Promise<Scopes>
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
  const recall = await recallLearnedMemories(service, person, {
    limit: input.limit, query: input.query, queryVector, scopeKeys,
  })
  const fresh = await input.refreshScopes()
  const allowed = new Set(scopeKeysOf(fresh))
  if (!allowed.size) return null
  const placed = await placeLearnedRecall(deps.searchConfig.pool, {
    ...recall,
    entries: recall.entries.filter(entry => entry.sources.every(source =>
      source.scopeKey !== undefined && allowed.has(source.scopeKey))),
  }, {
    admit: input.admit, agentId: context.agent.id, organizationId: context.channel.organizationId,
    requested, teamId: input.teamId, scopes: fresh, userId: person.actor.actor.actorId,
  })
  reportLearnedUse(service, person, {
    descriptors: placed.learned.descriptors, kind: requested ? 'selected' : 'retrieved', runId: context.run.id,
  })
  // A personal memory Nessie cannot place, found by a search the person asked
  // for, is their own estate (rule 4); a placed one brings its own lineage.
  const ownEstate = input.requestedBy && placed.learned.descriptors.some((descriptor) =>
    descriptor.cohort.scope === 'personal' && !thoughtOfRecord(descriptor.recordId))
    ? [{ scopeId: input.requestedBy, scopeType: 'user' }]
    : []
  return {
    learned: { ...placed.learned, scopes: [...placed.learned.scopes, ...ownEstate] },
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
