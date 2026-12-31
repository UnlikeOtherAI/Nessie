import { learningMetadataOf, lockRecallApply, markRecallApplied } from '@nessie/memory'

import { memoryTextBoundary } from '../execute/memory-budget.js'
import { recallMemories } from '../execute/memory.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { requireMemoryRun } from './memory-tools.js'
import { memoryRecordKind } from '../memory-record-kind.js'
import { readRememberBody } from './memory-read-remember.js'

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
  const linked = await readRememberBody(context, memory)
  if (linked) run.consumedSources.recordAdmittedVersion?.({ kind: 'remember_revision', id: memory.id,
    version: linked.revisionId, hash: linked.bundleHash })
  const content = linked?.content ?? memory.content
  if (offset >= content.length) throw new Error('The offset is beyond this memory.')
  if (memoryTextBoundary(content, offset) !== offset) throw new Error('The offset must start at a Unicode character boundary.')
  // recallMemories stamped all lineage into the sink before returning these bytes.
  const db = await capture.pool.connect()
  try {
    await db.query('BEGIN')
    await lockRecallApply({ organizationId: run.channel.organizationId, runId: run.run.id, thoughtId: memory.id }, db)
    const applied = await markRecallApplied({ organizationId: run.channel.organizationId,
      runId: run.run.id, thoughtId: memory.id, learned: linked, channelId: run.channel.id,
      requesterUserId: run.consumedSources.requester()?.userId ?? null }, db)
    if (!applied) throw new Error('This memory was withdrawn before it could be read.')
    if (linked) {
      const eventId = `memory-use:${applied.recallId}:applied`
      await db.query(`INSERT INTO queue_jobs (topic, payload, idempotency_key, max_attempts)
        VALUES ('memory.outcome.report', $1::jsonb, $2, 1000)
        ON CONFLICT (idempotency_key) DO NOTHING
        RETURNING pg_notify('nessie_queue', topic)`,
      [JSON.stringify({ actorContext: context.actorContext, eventId, recallId: applied.recallId, thoughtId: memory.id,
        runId: run.run.id, rememberRevisionId: linked.revisionId, rememberBundleHash: linked.bundleHash,
        kind: 'applied', sourceSpans: linked.sourceSpans }), eventId])
    }
    await db.query('COMMIT')
  } catch (error) { await db.query('ROLLBACK'); throw error } finally { db.release() }
  const end = memoryTextBoundary(content, Math.min(content.length, offset + PAGE_CHARS))
  const kind = memoryRecordKind(memory.metadata)
  return JSON.stringify({ id: memory.id, state: linked?.state ?? learning?.state ?? null,
    content: content.slice(offset, end), nextOffset: end < content.length ? end : null,
    evidence: kind === 'episode'
      ? 'An episode contains unverified requests and agent replies. A successful memory_read or retained evidence '
        + 'proves this memory was retrieved, not that any earlier search, document read or task succeeded.'
      : kind === 'summary' ? 'This is a derived conversation summary. Check the original for exact wording and qualifiers.'
        : 'Reading is not proof that this procedure applies or succeeds.' })
}
