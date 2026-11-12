import assert from 'node:assert/strict'

export type StoredUsageRow = {
  organizationId: string
  attachmentId: string | null
  operation: string
  projectId: string | null
  teamId: string | null
  spaceId: string | null
  uploaderId: string | null
  deltaBytes: bigint
}

type Row = Record<string, unknown>
/** Serialized unit fixture only. Real locking, rollback and restart checks live in knowledge-transformations-db. */
export const fileDeletionFixture = (attachments: Map<string, Row>, usage: unknown[]) => {
  const receipts = new Map<string, Row>()
  const matches = (row: Row, where: Row): boolean => Object.entries(where).every(([key, value]) => {
    if (key === 'OR') return (value as Row[]).some(arm => matches(row, arm))
    if (value && typeof value === 'object') {
      const comparison = value as Row
      if ('lte' in comparison) return (row[key] as Date) <= (comparison['lte'] as Date)
      if ('lt' in comparison) return (row[key] as Date) < (comparison['lt'] as Date)
      throw new Error(`Unsupported fixture predicate: ${key}`)
    }
    return row[key] === value
  })
  return {
    $queryRaw: async (query: { sql: string; values: unknown[] }) => {
      assert.match(query.sql, /FROM attachments/)
      assert.match(query.sql, /FOR UPDATE/)
      return [...attachments.values()].filter(row => row.organizationId === query.values[0]
        && query.values.slice(1).includes(row.id))
    },
    knowledgePageVersion: { count: async () => 0 },
    attachmentDeletionReceipt: {
      count: async ({ where }: { where: Row }) => [...receipts.values()].filter(row => matches(row, where)).length,
      create: async ({ data }: { data: Row }) => {
        const id = data['attachmentId'] as string
        assert.equal(receipts.has(id), false)
        const row = { leaseToken: null, leaseUntil: null, nextAttemptAt: new Date(), attempts: 0,
          completedAt: null, ...data }
        receipts.set(id, row)
        return row
      },
      findUniqueOrThrow: async ({ where }: { where: { attachmentId: string } }) => {
        const row = receipts.get(where.attachmentId)
        assert.ok(row)
        return { ...row }
      },
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        let count = 0
        for (const row of receipts.values()) if (matches(row, where)) {
          for (const [key, value] of Object.entries(data)) {
            row[key] = value && typeof value === 'object' && 'increment' in value
              ? Number(row[key]) + Number(value.increment) : value
          }
          count++
        }
        return { count }
      },
    },
    transaction: async <T>(run: () => Promise<T>): Promise<T> => {
      const savedFiles = structuredClone(attachments)
      const savedReceipts = structuredClone(receipts)
      const savedUsage = [...usage]
      try { return await run() } catch (error) {
        attachments.clear(); for (const [key, value] of savedFiles) attachments.set(key, value)
        receipts.clear(); for (const [key, value] of savedReceipts) receipts.set(key, value)
        usage.splice(0, usage.length, ...savedUsage)
        throw error
      }
    },
  }
}
