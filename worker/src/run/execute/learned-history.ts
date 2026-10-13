import type { PrismaClient } from '@prisma/client'
import { thoughtOfRecord } from '@nessie/memory'
import { effectiveCompanyHistoryPolicy, filterCompanyChatDerivedRecords,
  type CompanyHistoryPolicy } from '@nessie/runtime'
import type { RememberCardEntry } from '@nessie/schemas'
import type { LearnedRecall } from '../learned-memory.js'

/** Remember is still the memory authority. Its source pointers must also fit
 * the current product history window before learned text enters model context. */
export const filterCompanyLearnedRecall = async (
  prisma: PrismaClient, organizationId: string, recall: LearnedRecall, history: CompanyHistoryPolicy,
): Promise<LearnedRecall> => {
  history = effectiveCompanyHistoryPolicy(history)
  if (history.since === null) return recall
  const thoughtIds = [...new Set([...recall.descriptors, ...recall.entries, ...recall.slots]
    .flatMap(item => thoughtOfRecord(item.recordId) ?? []))]
  const rows = thoughtIds.length ? await prisma.thought.findMany({
    where: { id: { in: thoughtIds }, organizationId, deletedAt: null }, select: { id: true, metadata: true },
  }) : []
  const visibleThoughts = new Set((await filterCompanyChatDerivedRecords(prisma, organizationId, rows, history))
    .map(row => row.id))
  const candidates = [...recall.entries, ...recall.slots].map(entry => {
    const thoughtId = thoughtOfRecord(entry.recordId)
    // Independent knowledge documents retain their ordinary access rules.
    // Other untraceable derived source kinds cannot prove a chat window.
    const traceable = entry.sources.length > 0
      && entry.sources.every(source => source.kind === 'message' || source.kind === 'knowledge_version')
    return { entry, metadata: thoughtId
      ? visibleThoughts.has(thoughtId) ? undefined : { memory_origin: 'post_run_consolidation' }
      : traceable
      ? entry.sources.some(source => source.kind === 'message')
        ? { source_message_ids: entry.sources.filter(source => source.kind === 'message').map(source => source.id) }
        : undefined
      : { memory_origin: 'post_run_consolidation' } }
  })
  const visible = new Set((await filterCompanyChatDerivedRecords(prisma, organizationId, candidates, history))
    .map(row => row.entry))
  const keep = (entry: RememberCardEntry) => visible.has(entry)
  return { ...recall, entries: recall.entries.filter(keep), slots: recall.slots.filter(keep),
    descriptors: recall.descriptors.filter(item => {
      const id = thoughtOfRecord(item.recordId)
      return id !== null && visibleThoughts.has(id)
    }) }
}
