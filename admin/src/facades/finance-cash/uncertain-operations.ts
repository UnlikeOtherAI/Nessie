import { FinanceCashRecoveryKeySchema } from '@nessie/schemas/finance-cash-recovery'
import { readStored, removeStored, writeStored } from '../../lib/draft-storage'
import { scopedContentStorageKey, type TeamContentContext } from '../../lib/team-content-context'

const prefix = 'finance:check-operation:'

/** `entityId` is null when the team keeps no named businesses, and on reminders saved before they were. */
export type UncertainCashOperation = { key: string; entityId: string | null }

// Separate from the replay slot. Reading a receipt must never issue a fresh key for a retried command.
export function markCashOperation(
  scope: TeamContentContext, key: string, uncertain: boolean, entityId: string | null = null,
) {
  const slot = scopedContentStorageKey(prefix + key, scope)
  if (!slot) return
  if (uncertain) writeStored(slot, entityId ?? true)
  else removeStored(slot)
}

export function uncertainCashOperations(): UncertainCashOperation[] {
  const start = scopedContentStorageKey(prefix)
  if (!start) return []
  const operations: UncertainCashOperation[] = []
  try {
    for (let index = 0; index < window.localStorage.length; index++) {
      const slot = window.localStorage.key(index)
      if (!slot?.startsWith(start)) continue
      const stored = readStored(slot)
      if (stored !== true && typeof stored !== 'string') continue
      const parsed = FinanceCashRecoveryKeySchema.safeParse(slot.slice(start.length))
      if (parsed.success) operations.push({ key: parsed.data, entityId: stored === true ? null : stored })
    }
  } catch { return [] }
  return operations.sort((left, right) => left.key < right.key ? -1 : 1)
}
