import type { ExecutorRecordResponse } from '@nessie/schemas'

export const executorGroupStatus = (executors: Pick<ExecutorRecordResponse, 'status'>[]) => {
  const online = executors.filter((executor) => executor.status === 'online').length
  if (executors.length === 0) return { kind: 'none' as const, token: '--tx3' }
  if (online === executors.length) return { kind: 'allOnline' as const, token: '--success' }
  if (online === 0) return { kind: 'allOffline' as const, token: '--danger' }
  return { kind: 'someOffline' as const, token: '--warning' }
}
