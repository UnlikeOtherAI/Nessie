import type { TaskSetRecord } from '@nessie/schemas'

export type BatchJobAction = 'start' | 'resume' | 'retry' | 'pause' | 'cancel'

/**
 * What a batch job's header offers. Resume waits while an item is still
 * stopping: the server refuses it until that item has let go.
 */
export const batchJobActions = (
  set: Pick<TaskSetRecord, 'status' | 'deliveryStatus' | 'currentItemId'>,
): { action: BatchJobAction; primary: boolean; waiting: boolean }[] => {
  const offered: { action: BatchJobAction; primary: boolean; waiting: boolean }[] = []
  const offer = (action: BatchJobAction, primary = false, waiting = false) =>
    offered.push({ action, primary, waiting })
  if (set.status === 'draft' || set.status === 'ready') offer('start', true)
  if (set.status === 'paused' || set.status === 'blocked') offer('resume', true, Boolean(set.currentItemId))
  if (set.status === 'completed' && set.deliveryStatus === 'blocked') offer('retry', true)
  if (['running', 'waiting', 'importing'].includes(set.status)) offer('pause')
  if (!['completed', 'cancelled'].includes(set.status)) offer('cancel')
  return offered
}
