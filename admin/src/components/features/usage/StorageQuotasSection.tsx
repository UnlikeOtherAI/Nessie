import { Skeleton } from '../../primitives/Skeleton'
import { Input } from '../../shared/FormControls'
import { KeyValueList } from '../../shared/KeyValueList'
import { Section } from '../../shared/PageBody'
import { SaveStatus } from '../../shared/SaveStatus'
import { formatBytes } from './usage-format'
import { gbOf, useStorageQuotas } from './useStorageQuotas'

export const StorageQuotasSection = ({ scopeKey }: { scopeKey: string }) => {
  const { t, quotas, typed, setTyped, invalid, leave, autosave } = useStorageQuotas({ scopeKey })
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
