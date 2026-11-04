import type { AuthorizedActionContext } from '@nessie/schemas'
import { memoryReliabilityGrant, mirrorRememberLearningState, thoughtOfRecord, thoughtRecordId } from '@nessie/memory'
import type { AgentMemoriesDeps } from './agent-memories.js'
import { AgentMemoryError, readAgentMemory } from './agent-memories.js'
import { isLearnedThoughtId, loadLearnedThought, setLearnedThoughtReliable } from './agent-learned-thoughts.js'

/** Uses the detail view's live source and cohort authority; a local id never bypasses Remember. */
export const setAgentMemoryReliable = async (deps: AgentMemoriesDeps, actor: AuthorizedActionContext,
  agentId: string, revisionId: string, reliable: boolean, expectedThoughtId?: string,
): Promise<{ acknowledged: true }> => {
  if (isLearnedThoughtId(revisionId)) {
    const { linked, thought } = await loadLearnedThought(deps, actor, agentId, revisionId)
    if (linked) return setAgentMemoryReliable(deps, actor, agentId, linked, reliable, thought.id)
    await setLearnedThoughtReliable(deps, actor, agentId, revisionId, reliable)
    return { acknowledged: true }
  }
  const memory = await readAgentMemory(deps, actor, agentId, revisionId)
  if (!memory.canForget || !deps.client || !['procedure', 'template', 'example'].includes(memory.role)) {
    throw new AgentMemoryError(403, 'MEMORY_WRITE_DENIED', 'You cannot change this memory.')
  }
  const reader = { actor, agentId, destinationId: `knowledge:${agentId}` }
  const materialised = await deps.client.human('materialise', { revisionId, mode: 'inspection', maxTokens: 1_000_000 }, reader)
  if (materialised.status !== 'materialised') throw new AgentMemoryError(404, 'MEMORY_NOT_FOUND', 'Memory not found')
  if (materialised.revision.revisionId !== revisionId
    || expectedThoughtId && materialised.revision.recordId !== thoughtRecordId(expectedThoughtId)) {
    throw new AgentMemoryError(404, 'MEMORY_NOT_FOUND', 'Memory not found')
  }
  if (reliable && materialised.revision.risk === 'consequential_write') {
    throw new AgentMemoryError(409, 'MEMORY_TRIAL_REQUIRED', 'This procedure needs independent verification before activation.')
  }
  const person = { ...reader, grantId: memoryReliabilityGrant({ markdownHash: materialised.revision.canonicalHash,
    role: materialised.revision.role, risk: materialised.revision.risk }) }
  if (reliable) {
    if (!materialised.revision.bundleHash) throw new AgentMemoryError(409, 'MEMORY_UNAVAILABLE', 'Memory bundle unavailable.')
    await deps.client.human('activate', { revisionId, bundleHash: materialised.revision.bundleHash }, person)
  } else {
    await deps.client.human('suspend', { revisionId, reason: 'marked_unreliable' }, person)
  }
  const current = await deps.client.human('materialise', { revisionId, mode: 'inspection', maxTokens: 1_000_000 }, reader)
  if (current.status !== 'materialised' || current.revision.revisionId !== revisionId) {
    throw new AgentMemoryError(503, 'MEMORY_UNAVAILABLE', 'Memory lifecycle unavailable.')
  }
  const thoughtId = thoughtOfRecord(current.revision.recordId)
  if (thoughtId) await mirrorRememberLearningState(deps.pool, { thoughtId, revisionId,
    state: current.revision.state, stateReason: current.revision.stateReason ?? null,
    stateAt: current.revision.stateAt ?? current.revision.createdAt })
  return { acknowledged: true }
}
