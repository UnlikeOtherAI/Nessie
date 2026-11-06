import {
  ExecutorSoftwareStatusSchema, ExecutorSoftwareUpdateRequestSchema,
  type ExecutorSoftwareStatus, type ExecutorSoftwareUpdateRequest,
} from '@nessie/schemas'

export type SoftwareUpdateRequestRecord = ExecutorSoftwareUpdateRequest & { acceptedAt?: string }

export const softwareUpdateRequestRecord = (value: unknown): SoftwareUpdateRequestRecord | undefined => {
  if (!value || typeof value !== 'object') return undefined
  const record = value as Record<string, unknown>
  const parsed = ExecutorSoftwareUpdateRequestSchema.safeParse({
    requestId: record.requestId, requestedAt: record.requestedAt,
  })
  if (!parsed.success) return undefined
  return { ...parsed.data, ...(typeof record.acceptedAt === 'string' ? { acceptedAt: record.acceptedAt } : {}) }
}

/** A saved version remains useful offline; installation needs this connection's own report. */
export const executorSoftwareRecord = (row: {
  softwareStatus?: unknown; softwareObservedAt?: Date | null; softwareUpdateRequest?: unknown
  softwareConnectionEpoch?: bigint | null; activeConnectionEpoch?: bigint
}): { software?: ExecutorSoftwareStatus; softwareObservedAt?: string; softwareUpdateRequested?: boolean } => {
  const parsed = ExecutorSoftwareStatusSchema.safeParse(row.softwareStatus)
  if (!parsed.success || !row.softwareObservedAt) return {}
  const request = softwareUpdateRequestRecord(row.softwareUpdateRequest)
  return {
    software: { ...parsed.data, canInstall: parsed.data.canInstall
      && row.softwareConnectionEpoch !== undefined && row.softwareConnectionEpoch !== null
      && row.softwareConnectionEpoch === row.activeConnectionEpoch },
    softwareObservedAt: row.softwareObservedAt.toISOString(),
    softwareUpdateRequested: Boolean(request && !request.acceptedAt),
  }
}
