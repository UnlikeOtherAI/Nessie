import type { MemoryConnectionCheck } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { useCheckMemoryConnection, useMemoryConnection } from '../../../facades/memory/hooks'
import { Notice } from '../../primitives/Notice'
import { Section } from '../../shared/PageBody'

const Leg = ({ label, leg }: { label: string; leg: MemoryConnectionCheck['read'] }) => {
  const { t } = useTranslation('settingsConnections')
  return (
    <li className="flex flex-wrap items-baseline justify-between gap-2 border-t border-[color:var(--sep)] py-2 first:border-t-0">
      <span className="text-sm font-medium text-[color:var(--tx)]">{label}</span>
      <span className={['text-sm', leg.ok ? 'text-[color:var(--success-text)]' : 'text-[color:var(--danger-text)]'].join(' ')}>
        {leg.ok ? t('integrations.memory.works') : t(`integrations.memory.failures.${leg.failure ?? 'unavailable'}`)}
      </span>
    </li>
  )
}

/**
 * Memory's page in Apps › Integrations: whether this Nessie is connected to
 * the memory service, and Check connection — one read and one write as the
 * person pressing it, each through its own UOA delegation and the service's
 * source check, writing no memory. Nothing here is a setting a person types:
 * the address is the operator's, and the grant is made in UnlikeOtherAI
 * (docs/standards/agent-memories.md → "Pairing").
 */
export const MemoryConnectionPanel = () => {
  const { i18n, t } = useTranslation('settingsConnections')
  const connection = useMemoryConnection()
  const check = useCheckMemoryConnection()
  const status = connection.data
  return (
    <Section title={t('integrations.memory.title')}>
      <div className="grid gap-3" data-testid="memory-connection">
        {status?.configured ? (
          <p className="text-sm text-[color:var(--tx2)]">
            {t('integrations.memory.service', { service: status.service ?? '' })}
          </p>
        ) : null}
        {status && !status.configured ? (
          <Notice size="sm" tone="warning">{t('integrations.memory.notConfigured')}</Notice>
        ) : null}
        {status?.configured && !status.identityReady ? (
          <Notice size="sm" tone="warning">{t('integrations.memory.identityRequired')}</Notice>
        ) : null}
        <div>
          <button
            className="admin-button admin-button-primary admin-button-compact"
            disabled={!status?.configured || check.isPending}
            onClick={() => {
              // A check that could not run says so below (`check.isError`).
              void check.mutateAsync().catch(() => undefined)
            }}
            type="button"
          >
            {check.isPending ? t('integrations.memory.checking') : t('integrations.memory.check')}
          </button>
        </div>
        {check.isError ? (
          <p className="text-sm text-[color:var(--danger-text)]" role="alert">{t('integrations.memory.checkFailed')}</p>
        ) : null}
        {check.data ? (
          <div className="grid gap-1" role="status">
            <ul className="grid">
              <Leg label={t('integrations.memory.read')} leg={check.data.read} />
              <Leg label={t('integrations.memory.write')} leg={check.data.write} />
            </ul>
            <p className="text-xs text-[color:var(--tx3)]">
              {t('integrations.memory.checkedAt', {
                time: new Date(check.data.checkedAt).toLocaleTimeString(i18n.language),
              })}
            </p>
          </div>
        ) : null}
      </div>
    </Section>
  )
}
