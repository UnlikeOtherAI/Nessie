import { learningMetadataOf, markRecallApplied } from '@nessie/memory'

import { recallMemories } from '../execute/memory.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { requireMemoryRun } from './memory-tools.js'

const PAGE_CHARS = 4000

/** Every page is freshly authorized; only the ledger mark is deduplicated. */
export const runMemoryReadTool = async (
  context: BuiltinToolRuntimeContext, input: { id: string; offset?: unknown },
): Promise<string> => {
  const { capture, run } = requireMemoryRun(context, 'memory_read')
  if (!input.id || input.id.length > 512) throw new Error('memory_read needs an exact memory id.')
  const offset = input.offset === undefined ? 0 : input.offset
  if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0) {
    throw new Error('memory_read offset must be a nonnegative integer.')
  }
  const { memories } = await recallMemories({ prisma: context.prisma,
    searchConfig: { modelClient: capture.modelClient, pool: capture.pool }, learnedMemory: context.learnedMemory },
  run, { actorContext: context.actorContext }, '', undefined,
  { exactMemoryId: input.id, requestedBy: run.consumedSources.requester() })
  const memory = memories[0]
  if (!memory) throw new Error('This memory is unavailable or its source is not readable here.')
  const learning = learningMetadataOf(memory.metadata)
  if (learning && ['tombstoned', 'superseded'].includes(learning.state)) throw new Error('This memory was retired.')
  if (offset >= memory.content.length) throw new Error('The offset is beyond this memory.')
  // recallMemories stamped all lineage into the sink before returning these bytes.
  await markRecallApplied({ organizationId: run.channel.organizationId, runId: run.run.id, thoughtId: memory.id,
    channelId: run.channel.id, requesterUserId: run.consumedSources.requester()?.userId ?? null }, capture.pool)
  const end = Math.min(memory.content.length, offset + PAGE_CHARS)
  return JSON.stringify({ id: memory.id, state: learning?.state ?? null,
    content: memory.content.slice(offset, end), nextOffset: end < memory.content.length ? end : null,
    evidence: 'Reading is not proof that this procedure applies or succeeds.' })
}
