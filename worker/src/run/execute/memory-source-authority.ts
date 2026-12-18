import { hashJsonValue } from '@deep/agent'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import { recallMemories, REPLACED_THOUGHT_VERSION } from './memory.js'
import { readRememberBundle } from '../pa-tools/memory-read-remember.js'
import type { AdmittedSourceVersion } from './disclosure-basis.js'
import type { ExecutionDependencies, RunContext } from './types.js'

/**
 * A retained note or tool result never turns a forgotten memory into a fresh
 * grant. One that a newer memory replaced while a run held it, in that very run
 * when somebody changes their mind, is history rather than withdrawn: the run
 * goes on with what it read, under the gate that history is read through.
 */
export const authorizeMemorySource = async (deps: ExecutionDependencies, payload: RunExecuteJobPayload,
  context: RunContext, source: AdmittedSourceVersion): Promise<void> => {
  // An earlier version read with history is rechecked as one: still replaced, never forgotten, still readable.
  const replaced = source.kind === 'thought' && source.version === REPLACED_THOUGHT_VERSION
  const read = async (replacedVersion: boolean) => (await recallMemories(deps, context, payload, '', undefined,
    { exactMemoryId: source.id, replacedVersion, requestedBy: context.consumedSources.requester() })).memories[0]
  const memory = await read(replaced) ?? (source.kind === 'thought' && !replaced ? await read(true) : undefined)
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
