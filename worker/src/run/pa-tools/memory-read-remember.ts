import { thoughtOfRecord, type SearchResult } from '@nessie/memory'

import { runMemoryPerson } from '../learned-memory.js'
import { recallMemories } from '../execute/memory.js'
import type { RecallDeps } from '../execute/learned-recall.js'
import type { RunContext } from '../execute/types.js'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { resolveRunTeamId } from './access.js'
import { requireMemoryRun } from './memory-tools.js'

/** Linked bytes always come from Remember. Every dependency also passes the current Nessie gate. */
export const readRememberBody = async (context: BuiltinToolRuntimeContext, memory: SearchResult) => {
  const { capture, run } = requireMemoryRun(context, 'memory_read')
  return readRememberBundle({ prisma: context.prisma, learnedMemory: context.learnedMemory,
    searchConfig: { modelClient: capture.modelClient, pool: capture.pool } }, run, context.actorContext, memory)
}

export const readRememberBundle = async (deps: RecallDeps, run: RunContext,
  actorContext: RunExecuteJobPayload['actorContext'], memory: SearchResult) => {
  const metadata = memory.metadata as Record<string, unknown> | undefined
  const revisionId = metadata?.['remember_revision_id']
  if (typeof revisionId !== 'string') return null
  if (!deps.learnedMemory) throw new Error('The linked memory service is unavailable.')
  const person = await runMemoryPerson(deps.prisma, actorContext, { agentId: run.agent.id,
    channelId: run.channel.id, runId: run.run.id,
    teamId: resolveRunTeamId({ actorContext, channel: run.channel }) })
  if (!person) throw new Error('This run has no current memory delegation.')
  const materialised = await deps.learnedMemory.client.human('materialise', {
    revisionId, mode: 'inspection', maxTokens: 100_000,
  }, person)
  if (materialised.status !== 'materialised') throw new Error(`Memory unavailable: ${materialised.reason}`)
  if (materialised.revision.revisionId !== revisionId
    || thoughtOfRecord(materialised.revision.recordId) !== memory.id) throw new Error('The memory revision changed.')
  const revisions = [materialised.revision, ...materialised.dependencies]
  const identity = person.actor.actionContext.uoaIdentity!
  const spans = []
  for (const revision of revisions) {
    const id = thoughtOfRecord(revision.recordId)
    if (!id || revision.cohort.organizationId !== identity.organizationId
      || revision.cohort.teamId !== identity.teamId || revision.teamId !== identity.teamId
      || (revision.cohort.scope === 'personal' && revision.cohort.subject !== identity.subject)
      || ['superseded', 'tombstoned'].includes(revision.state)) throw new Error('This memory bundle is unavailable here.')
    const fresh = await recallMemories({ prisma: deps.prisma, learnedMemory: deps.learnedMemory,
      searchConfig: deps.searchConfig }, run,
    { actorContext }, '', undefined,
    { exactMemoryId: id, requestedBy: run.consumedSources.requester() })
    if (fresh.memories.length !== 1) throw new Error('A memory dependency is no longer readable here.')
    const placed = fresh.memories[0]!.metadata as Record<string, unknown> | null | undefined
    if (placed?.['remember_revision_id'] !== revision.revisionId) {
      throw new Error('A memory dependency revision changed.')
    }
    const graph = materialised.sourceGraph.find(entry => entry.revisionId === revision.revisionId)
    if (!graph?.sources.length) throw new Error('The memory bundle has incomplete source lineage.')
    const scopeKeys = new Set(fresh.lineages.flatMap(lineage => [
      `${lineage.audienceType}:${lineage.audienceId}`,
      ...lineage.sources.map(source => `channel:${source.sourceChannelId}`),
    ]))
    if (graph.sources.some(source => !source.scopeKey || !scopeKeys.has(source.scopeKey))) {
      throw new Error('A memory dependency carries an unplaced source.')
    }
    spans.push(...graph.sources)
  }
  if (spans.length > 100) throw new Error('The memory bundle exceeds the source limit.')
  return { content: revisions.map(revision => revision.markdown).join('\n\n'),
    state: materialised.revision.state, revisionId, bundleHash: materialised.revision.bundleHash, sourceSpans: spans }
}
