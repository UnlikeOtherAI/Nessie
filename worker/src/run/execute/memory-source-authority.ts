import { hashJsonValue } from '@deep/agent'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import { recallMemories, REPLACED_THOUGHT_VERSION } from './memory.js'
import { readRememberBundle } from '../pa-tools/memory-read-remember.js'
import type { AdmittedSourceVersion } from './disclosure-basis.js'
import type { ExecutionDependencies, RunContext } from './types.js'

/** A retained note or tool result never turns a forgotten memory into a fresh grant. */
export const authorizeMemorySource = async (deps: ExecutionDependencies, payload: RunExecuteJobPayload,
  context: RunContext, source: AdmittedSourceVersion): Promise<void> => {
  // An earlier version read with history is rechecked as one: still replaced, never forgotten, still readable.
  const replaced = source.kind === 'thought' && source.version === REPLACED_THOUGHT_VERSION
  const found = await recallMemories(deps, context, payload, '', undefined,
    { exactMemoryId: source.id, replacedVersion: replaced,
      recheckOwnReplacement: source.kind === 'thought' && source.version === '1',
      requestedBy: context.consumedSources.requester() })
  const memory = found.memories[0]
  if (!memory) throw new Error('A retained memory was withdrawn or is no longer readable')
  if (source.kind === 'thought') {
    if ((source.version !== '1' && !replaced) || hashJsonValue(memory.content) !== source.hash) {
      throw new Error('A retained memory changed')
    }
    return
  }
  const linked = await readRememberBundle(deps, context, payload.actorContext, memory)
  if (!linked || linked.revisionId !== source.version || linked.bundleHash !== source.hash) {
    throw new Error('A retained linked memory changed or is unavailable')
  }
}
