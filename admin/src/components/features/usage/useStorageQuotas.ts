import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useAutosave } from '../../../hooks/useAutosave'
import { useApiClient } from '../../../providers/ApiClientProvider'
import { usageKeys } from '../../../facades/usage/keys'
import { BYTES_PER_GB } from './usage-format'

type Quota = { scopeType: 'organization' | 'team' | 'project'; scopeId: string;
  name: string; limitBytes: string | null; usedBytes: string }
type QuotaList = { quotas: Quota[] }

/** What a limit field holds, as the GB it says; '' is unlimited. */
export const gbOf = (quota: Quota): string => quota.limitBytes ? String(Number(quota.limitBytes) / BYTES_PER_GB) : ''

/** The bytes a typed limit means, null for unlimited, or undefined when it is not a limit at all. */
const bytesOf = (typed: string): string | null | undefined => {
  if (!typed.trim()) return null
  const parsed = Number(typed)
  if (!Number.isFinite(parsed) || parsed < 0 || parsed * BYTES_PER_GB > Number.MAX_SAFE_INTEGER) return undefined
  return String(Math.round(parsed * BYTES_PER_GB))
}

/**
 * Storage quotas: each scope's limit beside what it stores, saved when its
 * field is left (docs/standards/design-system.md → "Settings save as they
 * change"). A limit that is not a number is held with its rule under the
 * list, and sent once it is one.
 */
export const useStorageQuotas = ({ scopeKey }: { scopeKey: string }) => {
  const { t } = useTranslation('billing')
  const api = useApiClient()
  const queryClient = useQueryClient()
  // What each field holds while it differs from what is stored.
  const [typed, setTyped] = useState<Record<string, string>>({})
  const [invalid, setInvalid] = useState<string | null>(null)
  const queryKey = usageKeys.storageQuotas(scopeKey)
  const quotas = useQuery<QuotaList>({ queryKey,
    queryFn: () => api.get('/api/v1/billing-platform/storage/quotas'), retry: false })

  const autosave = useAutosave<Record<string, { limitBytes: string | null; quota: Quota }>>(async (patch) => {
    for (const { limitBytes, quota } of Object.values(patch)) {
      await api.put('/api/v1/billing-platform/storage/quotas', {
        scopeType: quota.scopeType,
        ...(quota.scopeType === 'project' ? { scopeId: quota.scopeId } : {}),
        limitBytes,
      })
    }
    await queryClient.invalidateQueries({ queryKey })
    setTyped((current) => Object.fromEntries(Object.entries(current).filter(([scopeId]) => !(scopeId in patch))))
  }, (patch) => {
    // Refused: each field goes back to the limit that is stored.
    setTyped((current) => Object.fromEntries(Object.entries(current).filter(([scopeId]) => !(scopeId in patch))))
  })

  const leave = (quota: Quota, text = typed[quota.scopeId]) => {
    if (text === undefined) return
    const limitBytes = bytesOf(text)
    if (limitBytes === undefined) {
      setInvalid(quota.scopeId)
      return false
    }
    setInvalid(null)
    if (limitBytes !== quota.limitBytes) autosave.save({ [quota.scopeId]: { limitBytes, quota } })
    return true
  }

  return { t, quotas, typed, setTyped, invalid, setInvalid, leave, autosave }
}
