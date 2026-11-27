import { useRef, useState } from 'react'
import type { FinanceCashCommand } from '@nessie/schemas/finance-cash'
import { submitCash } from '../../../../facades/finance-cash/api'
import { useApiClient } from '../../../../providers/ApiClientProvider'

export function useBankMutation(canUse: () => boolean) {
  const api = useApiClient()
  const pending = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>()
  async function run(command: FinanceCashCommand, onSaved: (id: string) => void) {
    if (pending.current || !canUse()) return
    pending.current = true
    setBusy(true)
    setError(undefined)
    try {
      const result = await submitCash(api, command, canUse)
      onSaved(result.resultId)
    } catch (failure) { setError(failure) }
    finally { pending.current = false; setBusy(false) }
  }
  return { busy, error, clear: () => setError(undefined), run }
}
