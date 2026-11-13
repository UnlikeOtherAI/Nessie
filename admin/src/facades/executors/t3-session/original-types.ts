import type { ExecutorT3Request, ExecutorT3Result, ExecutorT3Routing } from '@nessie/schemas/t3-session'

/** Aliases of the generated original contracts, never a flattened native conversation. */
export type T3ThreadProjection = Extract<ExecutorT3Result,
  { method: 'orchestration.getThreadProjection' }>['result']
export type T3ProjectedItem = T3ThreadProjection['visibleTurnItems'][number]
export type T3TurnItem = T3ProjectedItem['item']
export type T3ItemInput = Extract<ExecutorT3Request, { method: 'orchestration.getTurnItem' }>['input']
export type T3ItemResult = Extract<ExecutorT3Result, { method: 'orchestration.getTurnItem' }>['result']
export type T3DetailSource = Pick<ExecutorT3Routing, 'executorId' | 'environmentId'>
export type T3ThreadStreamItem = Extract<ExecutorT3Result, { method: 'orchestration.subscribeThread' }>['result']
export type T3HistoryWindow = Pick<Extract<T3ThreadStreamItem, { kind: 'snapshot' }>,
  'historyCursor' | 'hasMoreHistory'>

/** Preserve source order and distinguish inherited rows whose item IDs happen to match. */
export const t3ProjectedItemKey = (row: T3ProjectedItem): string =>
  JSON.stringify([row.sourceThreadId, row.sourceItemId])

/** A lazy item read cannot replace a row from another original thread. */
export const matchesT3Item = (input: T3ItemInput, result: T3ItemResult): boolean =>
  result.item !== null && result.item.id === input.itemId && result.item.threadId === input.threadId
