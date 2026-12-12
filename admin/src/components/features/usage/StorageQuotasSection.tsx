import { Skeleton } from '../../primitives/Skeleton'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useAutosave } from '../../../hooks/useAutosave'
import { useApiClient } from '../../../providers/ApiClientProvider'
import { usageKeys } from '../../../facades/usage/keys'
import { Input } from '../../shared/FormControls'
import { KeyValueList } from '../../shared/KeyValueList'
import { Section } from '../../shared/PageBody'
import { SaveStatus } from '../../shared/SaveStatus'
import { formatBytes } from './usage-format'

type Quota = { scopeType: 'organization' | 'team' | 'project'; scopeId: string;
  name: string; limitBytes: string | null; usedBytes: string }
type QuotaList = { quotas: Quota[] }
const BYTES_PER_GB = 1024 ** 3

/** What a limit field holds, as the GB it says; '' is unlimited. */
const gbOf = (quota: Quota): string => quota.limitBytes ? String(Number(quota.limitBytes) / BYTES_PER_GB) : ''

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
export const StorageQuotasSection = ({ scopeKey }: { scopeKey: string }) => {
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

  const leave = (quota: Quota) => {
    const text = typed[quota.scopeId]
    if (text === undefined) return
    const limitBytes = bytesOf(text)
    if (limitBytes === undefined) {
      setInvalid(quota.scopeId)
      return
    }
    setInvalid(null)
    if (limitBytes === quota.limitBytes) return
    autosave.save({ [quota.scopeId]: { limitBytes, quota } })
  }

  return <Section title={t('storage.title')} description={t('storage.intro')}>
    {quotas.isLoading ? <Skeleton label={t('storage.loading')} variant="list" /> : null}
    {quotas.isError ? <p role="alert">{t('storage.loadError')}</p> : null}
    {quotas.data ? <>
      <KeyValueList items={quotas.data.quotas.map((quota) => ({
        label: quota.name,
        value: <div className="flex flex-wrap items-center justify-end gap-2">
          <span>{t('storage.used', { used: formatBytes(Number(quota.usedBytes)),
            limit: quota.limitBytes === null ? t('storage.unlimited')
              : formatBytes(Number(quota.limitBytes)) })}</span>
          <Input aria-invalid={invalid === quota.scopeId || undefined}
            aria-label={t('storage.limitFor', { scope: quota.name })} className="w-24" inputMode="decimal"
            onBlur={() => leave(quota)}
            onChange={(event) => {
              const value = event.target.value
              setTyped((current) => ({ ...current, [quota.scopeId]: value }))
            }}
            onKeyDown={(event) => { if (event.key === 'Enter') leave(quota) }}
            placeholder="GB" size="compact" value={typed[quota.scopeId] ?? gbOf(quota)} />
        </div>,
      }))} />
      <p className="text-xs text-[color:var(--tx3)]">{t('storage.limitLabel')}</p>
      {invalid ? <p className="text-xs text-[color:var(--danger-text)]" role="alert">{t('storage.limitInvalid')}</p> : null}
      <SaveStatus error={autosave.state === 'failed' ? t('storage.saveError') : null}
        onRetry={autosave.retry} state={autosave.state} />
    </> : null}
  </Section>
}
