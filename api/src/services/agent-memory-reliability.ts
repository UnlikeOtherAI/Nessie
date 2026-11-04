import type { AuthorizedActionContext } from '@nessie/schemas'
import { memoryReliabilityGrant } from '@nessie/memory'
import type { AgentMemoriesDeps } from './agent-memories.js'
import { AgentMemoryError, readAgentMemory } from './agent-memories.js'
import { isLearnedThoughtId, loadLearnedThought, setLearnedThoughtReliable } from './agent-learned-thoughts.js'

/** Uses the detail view's live source and cohort authority; a local id never bypasses Remember. */
export const setAgentMemoryReliable = async (deps: AgentMemoriesDeps, actor: AuthorizedActionContext,
  agentId: string, revisionId: string, reliable: boolean): Promise<{ acknowledged: true }> => {
  if (isLearnedThoughtId(revisionId)) {
    const { linked } = await loadLearnedThought(deps, actor, agentId, revisionId)
    if (linked) return setAgentMemoryReliable(deps, actor, agentId, linked, reliable)
    await setLearnedThoughtReliable(deps, actor, agentId, revisionId, reliable)
    return { acknowledged: true }
  }
  const memory = await readAgentMemory(deps, actor, agentId, revisionId)
  if (!memory.canForget || !deps.client || !['procedure', 'template', 'example'].includes(memory.role)) {
    throw new AgentMemoryError(403, 'MEMORY_WRITE_DENIED', 'You cannot change this memory.')
  }
  let person = { actor, agentId, destinationId: `knowledge:${agentId}`, grantId: '' }
  const materialised = await deps.client.human('materialise', { revisionId, mode: 'inspection', maxTokens: 1_000_000 }, person)
  if (materialised.status !== 'materialised') throw new AgentMemoryError(404, 'MEMORY_NOT_FOUND', 'Memory not found')
  person = { ...person, grantId: memoryReliabilityGrant({ markdownHash: materialised.revision.canonicalHash,
    role: materialised.revision.role, risk: materialised.revision.risk }) }
  if (reliable) {
    if (!materialised.revision.bundleHash) throw new AgentMemoryError(409, 'MEMORY_UNAVAILABLE', 'Memory bundle unavailable.')
    await deps.client.human('activate', { revisionId, bundleHash: materialised.revision.bundleHash }, person)
  } else {
    await deps.client.human('suspend', { revisionId, reason: 'marked_unreliable' }, person)
  }
  return { acknowledged: true }
}
