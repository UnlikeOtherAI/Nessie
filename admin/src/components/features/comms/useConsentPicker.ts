import type { CommsCapabilityId } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useAuthorizeCommsConnection } from '../../../facades/connections/authorization'
import { useCapabilityApproved, useCommsProviders } from '../../../facades/connections/hooks'

export function useConsentPicker<Id extends CommsCapabilityId>(
  provider: 'google' | 'microsoft', initiallySelected: readonly Id[], startFailedLabel: string,
) {
  const { t } = useTranslation('settingsConnections')
  const providers = useCommsProviders()
  const { isApproved } = useCapabilityApproved(provider)
  const start = useAuthorizeCommsConnection()
  const [selected, setSelected] = useState<Id[]>([...initiallySelected])
  const [error, setError] = useState<string | null>(null)
  const available = providers.data?.providers.some((entry) => entry.provider === provider && entry.available) === true
  // A permission the operator has not approved for this installation's sign-in
  // is shown, but never requested: asking the provider for it would show
  // everyone its unverified-app warning.
  const approvedOnly = (ids: readonly Id[]): Id[] => ids.filter((id) => isApproved(id))

  const connect = async (ids: Id[]) => {
    if (!available || start.isPending || !ids.length || ids.some(id => !isApproved(id))) return
    setError(null)
    try {
      await start.authorize({ capabilities: ids, provider })
    } catch {
      setError(startFailedLabel)
    }
  }

  const toggle = (id: Id, on: boolean) => setSelected(current => on
    ? [...current.filter(entry => entry !== id), id] : current.filter(entry => entry !== id))
  return { t, providers, isApproved, start, selected, toggle, error, available, approvedOnly, connect }
}
