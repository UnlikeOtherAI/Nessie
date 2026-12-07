import { FinanceCashRecoveryKeySchema } from '@nessie/schemas/finance-cash-recovery'
import { readStored, removeStored, writeStored } from '../../lib/draft-storage'
import { scopedContentStorageKey, type TeamContentContext } from '../../lib/team-content-context'

const prefix = 'finance:check-operation:'

// Separate from the replay slot. Reading a receipt must never issue a fresh key for a retried command.
export function markCashOperation(scope: TeamContentContext, key: string, uncertain: boolean) {
  const slot = scopedContentStorageKey(prefix + key, scope)
  if (!slot) return
  if (uncertain) writeStored(slot, true)
  else removeStored(slot)
}

export function uncertainCashOperations() {
  const start = scopedContentStorageKey(prefix)
  if (!start) return []
  const keys: string[] = []
  try {
    for (let index = 0; index < window.localStorage.length; index++) {
      const slot = window.localStorage.key(index)
      if (!slot?.startsWith(start) || readStored(slot) !== true) continue
      const parsed = FinanceCashRecoveryKeySchema.safeParse(slot.slice(start.length))
      if (parsed.success) keys.push(parsed.data)
    }
  } catch { return [] }
  return keys.sort()
}
