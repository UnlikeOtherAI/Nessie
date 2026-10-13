import type { PrismaClient } from '@prisma/client'
import { companyMessageHistoryWhere, effectiveCompanyHistoryPolicy,
  type CompanyHistoryPolicy } from './company-history.js'

type ChatDerivedRecord = { metadata?: unknown }
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const source = (record: ChatDerivedRecord): { ids: string[]; traceable: boolean } | null => {
  const metadata = record.metadata
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return null
  const value = metadata as Record<string, unknown>
  const singular = value['source_message_id']
  const plural = value['source_message_ids']
  const derived = value['memory_origin'] === 'agent_memory_save' || value['memory_origin'] === 'post_run_consolidation'
  if (singular === undefined && plural === undefined && !derived) return null
  const references: unknown[] = [
    ...(singular === undefined ? [] : [singular]),
    ...(Array.isArray(plural) ? plural : plural === undefined ? [] : [null]),
  ]
  const ids = [...new Set(references.filter((id): id is string => typeof id === 'string' && uuid.test(id)))]
  return { ids, traceable: references.length > 0
    && references.every(id => typeof id === 'string' && uuid.test(id)) }
}

/** A saved summary/preference cannot turn a hidden chat source into readable history.
 * Callers still apply the existing thought/team/disclosure predicate independently.
 * Unknown derived provenance is retained in storage and withheld only while limited. */
export const filterCompanyChatDerivedRecords = async <T extends ChatDerivedRecord>(
  prisma: Pick<PrismaClient, 'message'>, organizationId: string, records: readonly T[], history: CompanyHistoryPolicy,
): Promise<T[]> => {
  history = effectiveCompanyHistoryPolicy(history)
  if (history.since === null) return [...records]
  const sources = records.map(source)
  const ids = [...new Set(sources.flatMap(item => item?.ids ?? []))]
  const readable = ids.length ? await prisma.message.findMany({ where: {
    id: { in: ids }, deletedAt: null, thread: { channel: { organizationId } },
    ...companyMessageHistoryWhere(history),
  }, select: { id: true } }) : []
  const allowed = new Set(readable.map(message => message.id))
  return records.filter((_record, index) => {
    const item = sources[index]
    return !item || item.traceable && item.ids.every(id => allowed.has(id))
  })
}
