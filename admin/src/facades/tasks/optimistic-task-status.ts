import type { Query, QueryClient } from '@tanstack/react-query'
import type { TaskStatus } from '@nessie/schemas'
import { taskKeys } from './keys'

export type TaskStatusReceipt = {
  query: Query
  previous: unknown[]
  optimistic: unknown
  dataUpdateCount: number
}

/** Only the arrays this transition actually patches belong to its rollback. */
export const patchOptimisticTaskStatus = (
  client: QueryClient, id: string, status: TaskStatus,
): TaskStatusReceipt[] => {
  const receipts: TaskStatusReceipt[] = []
  for (const query of client.getQueryCache().findAll({ queryKey: taskKeys.all })) {
    const data = query.state.data
    const matches = (task: unknown): task is { id: unknown; status: unknown } =>
      task !== null && typeof task === 'object' && 'id' in task && 'status' in task && task.id === id
    if (!Array.isArray(data) || !data.some(matches)) continue
    const patched = data.map((task: unknown) => matches(task) ? { ...task, status } : task)
    client.setQueryData(query.queryKey, patched)
    receipts.push({ query, previous: data, optimistic: query.state.data,
      dataUpdateCount: query.state.dataUpdateCount })
  }
  return receipts
}

/** A refusal, replacement, mutation or newer read outranks this older patch. */
export const rollbackOptimisticTaskStatus = (client: QueryClient, receipts: readonly TaskStatusReceipt[]): void => {
  for (const receipt of receipts) {
    const query = client.getQueryCache().get(receipt.query.queryHash)
    if (query !== receipt.query || query.state.data !== receipt.optimistic
      || query.state.dataUpdateCount !== receipt.dataUpdateCount) continue
    client.setQueryData(query.queryKey, receipt.previous)
  }
}
