import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useApiClient } from '../../../providers/ApiClientProvider'
import { usageKeys } from '../../../facades/usage/keys'
import { Input, Select } from '../../shared/FormControls'
import { Section } from '../../shared/PageBody'
import { formatBytes } from './usage-format'

type Quota = { scopeType: 'organization' | 'team' | 'project'; scopeId: string;
  name: string; limitBytes: string | null; usedBytes: string }
type QuotaList = { quotas: Quota[] }
const BYTES_PER_GB = 1024 ** 3

export const StorageQuotasSection = ({ scopeKey }: { scopeKey: string }) => {
  const { t } = useTranslation('billing')
  const api = useApiClient()
  const queryClient = useQueryClient()
  const [selected, setSelected] = useState('')
  const [limitGb, setLimitGb] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(false)
  const queryKey = usageKeys.storageQuotas(scopeKey)
  const quotas = useQuery<QuotaList>({ queryKey,
    queryFn: () => api.get('/api/storage/quotas'), retry: false })
  const chosen = quotas.data?.quotas.find((quota) => quota.scopeId === selected)

  const save = async () => {
    if (!chosen || saving) return
    const parsed = limitGb.trim() ? Number(limitGb) : null
    if (parsed !== null && (!Number.isFinite(parsed) || parsed < 0
      || parsed * BYTES_PER_GB > Number.MAX_SAFE_INTEGER)) {
      setError(true)
      return
    }
    setError(false)
    setSaving(true)
    try {
      await api.put('/api/storage/quotas', {
        scopeType: chosen.scopeType,
        ...(chosen.scopeType === 'project' ? { scopeId: chosen.scopeId } : {}),
        limitBytes: parsed === null ? null : String(Math.round(parsed * BYTES_PER_GB)),
      })
      await queryClient.invalidateQueries({ queryKey })
    } catch {
      setError(true)
    } finally {
      setSaving(false)
    }
  }

  return <Section title={t('storage.title')} description={t('storage.intro')}>
    {quotas.isLoading ? <p role="status">{t('storage.loading')}</p> : null}
    {quotas.isError ? <p role="alert">{t('storage.loadError')}</p> : null}
    {quotas.data ? <>
      <ul className="divide-y divide-[color:var(--bd)] border-y border-[color:var(--bd)]">
        {quotas.data.quotas.map((quota) => <li className="flex flex-wrap justify-between gap-3 py-3 text-sm" key={quota.scopeId}>
          <span>{quota.name}</span>
          <span>{t('storage.used', { used: formatBytes(Number(quota.usedBytes)),
            limit: quota.limitBytes === null ? t('storage.unlimited')
              : formatBytes(Number(quota.limitBytes)) })}</span>
        </li>)}
      </ul>
      <div className="grid max-w-xl gap-3">
        <label className="grid gap-1 text-sm">{t('storage.scopeLabel')}
          <Select value={selected} onChange={(event) => {
            const value = event.target.value
            const next = quotas.data?.quotas.find((quota) => quota.scopeId === value)
            setSelected(value)
            setLimitGb(next?.limitBytes ? String(Number(next.limitBytes) / BYTES_PER_GB) : '')
          }}>
            <option value="">{t('storage.selectScope')}</option>
            {quotas.data.quotas.map((quota) => <option key={quota.scopeId} value={quota.scopeId}>{quota.name}</option>)}
          </Select>
        </label>
        {chosen ? <label className="grid gap-1 text-sm">{t('storage.limitLabel')}
          <Input inputMode="decimal" value={limitGb} onChange={(event) => setLimitGb(event.target.value)} />
        </label> : null}
        {chosen ? <button className="admin-button w-fit" disabled={saving}
          onClick={() => { void save() }} type="button">{saving ? t('storage.saving') : t('storage.save')}</button> : null}
        {error ? <p role="alert">{t('storage.saveError')}</p> : null}
      </div>
    </> : null}
  </Section>
}
