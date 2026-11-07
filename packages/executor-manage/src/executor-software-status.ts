import { ExecutorSoftwareStatusSchema, ExecutorSoftwareUpdateRequestSchema,
  type ExecutorSoftwareStatus } from '@nessie/schemas'

type SoftwareRow = {
  software?: unknown
  softwareObservedAt?: Date | null
  softwareUpdateRequest?: unknown
}

/** An acknowledged request stays recorded; a restart must never recreate it under a new id. */
export const pendingExecutorSoftwareUpdate = (row: SoftwareRow) => {
  const request = ExecutorSoftwareUpdateRequestSchema.safeParse(row.softwareUpdateRequest)
  const status = ExecutorSoftwareStatusSchema.safeParse(row.software)
  return request.success && (!status.success || status.data.requestId !== request.data.requestId)
    ? request.data : undefined
}

export const executorSoftwareView = (row: SoftwareRow) => {
  const status = ExecutorSoftwareStatusSchema.safeParse(row.software)
  return status.success ? {
    software: status.data,
    ...(row.softwareObservedAt ? { softwareObservedAt: row.softwareObservedAt.toISOString() } : {}),
    softwareUpdateRequested: Boolean(pendingExecutorSoftwareUpdate(row)),
  } : {}
}

/** Called after signature and epoch verification. Replayed observations cannot regress update progress. */
export const prepareExecutorSoftwareHeartbeat = (
  row: SoftwareRow, input: { software?: ExecutorSoftwareStatus; observedAt: string },
) => {
  const observedAt = new Date(input.observedAt)
  const data = input.software && (!row.softwareObservedAt || observedAt > row.softwareObservedAt)
    ? { software: input.software, softwareObservedAt: observedAt } : {}
  const request = pendingExecutorSoftwareUpdate({ ...row, ...data })
  return { data, response: input.software?.canInstall && request ? { softwareUpdateRequest: request } : {} }
}
