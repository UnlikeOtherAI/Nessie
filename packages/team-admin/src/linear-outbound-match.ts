import type { NormalisedItem, OutboundChange } from '@nessie/board-sources'

/** Compare only Linear's supported absolute updates, from a fresh authenticated issue read.
 * An unread value never proves an uncertain write succeeded. */
export const linearOutboundMatches = (item: NormalisedItem, change: OutboundChange): boolean => {
  if (change.stateId !== undefined && item.stateId !== change.stateId) return false
  if (change.title !== undefined && item.title !== change.title) return false
  if (change.description !== undefined && item.description !== change.description) return false
  if (change.assigneeExternalUserId !== undefined
    && (item.assignee?.externalUserId ?? null) !== change.assigneeExternalUserId) return false
  if (change.priority !== undefined && item.priority !== (change.priority ?? 'none')) return false
  if (change.dueDate !== undefined && item.dueDate !== change.dueDate) return false
  if (change.labelIds !== undefined && JSON.stringify(item.labels.map(row => row.id).sort())
    !== JSON.stringify([...change.labelIds].sort())) return false
  if (change.fields && (Object.keys(change.fields).some(key => key !== 'estimate')
    || change.fields.estimate !== undefined && item.fields.estimate !== change.fields.estimate)) return false
  return Object.keys(change).length > 0
}
