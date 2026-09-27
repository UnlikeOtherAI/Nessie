import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { ExecutorMachineLeaseRecord } from '@nessie/schemas'
import { useEndExecutorLease, useExecutorMachineLeases } from '../../../facades/executors/leases'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useActorNames } from '../../shared/ActorName'
import { DataTable } from '../../shared/DataTable'
import { FormError } from '../../shared/FormActions'
import { QueryState } from '../../shared/QueryState'
import { executorLeaseUntil } from './executor-lease-presentation'

/** Mirrors the API's bound (`MACHINE_LEASE_LIMIT`), so a full list says so. */
const MACHINE_LEASE_LIMIT = 50

const Conversation = ({ lease }: { lease: ExecutorMachineLeaseRecord }) => {
  const { t } = useTranslation('executors')
  return lease.conversation
    ? <Link className="underline-offset-2 hover:underline" to={`/channels/${lease.conversation.channelId}`}>{lease.conversation.label}</Link>
    : <span className="text-[color:var(--tx3)]">{t('panel.conversationMissing')}</span>
}

/**
 * Who can still reach this machine through local apps, for the people who
 * manage it: a live conversation lease lets the person who started local apps
 * keep them for their own follow-ups in that conversation. End here is the
 * same End the holder has beside their composer; it stops future reach.
 *
 * The API names an agent or a conversation only when this reader could see
 * it themselves, so a missing name is a boundary, not a gap.
 */
export const ExecutorLeasesPanel = ({ executorId }: { executorId: string }) => {
  const { t, i18n } = useTranslation('executors')
  const locale = i18n.resolvedLanguage ?? i18n.language
  const query = useExecutorMachineLeases(executorId)
  const end = useEndExecutorLease()
  const nameOf = useActorNames()
  const [endError, setEndError] = useState<string | null>(null)
  const leases = query.data ?? []
  const endLease = (leaseId: string) => {
    setEndError(null)
    end.mutate(leaseId, {
      onError: (error) => setEndError(formErrorMessage(error, t('lease.endFailed'))),
    })
  }
  return (
    <section aria-labelledby="executor-leases-heading" className="grid gap-3">
      <div className="grid gap-1">
        <h2 className="text-sm font-semibold text-[color:var(--tx)]" id="executor-leases-heading">{t('panel.title')}</h2>
        <p className="text-sm text-[color:var(--tx3)]">
          {t('panel.description')}
        </p>
      </div>
      <QueryState className="py-4" errorLabel={t('panel.loadError')} loadingLabel={t('panel.loading')} query={query}>
        {() => (
          <div className="grid gap-3">
            <FormError>{endError}</FormError>
            {leases.length === MACHINE_LEASE_LIMIT
              ? <p className="text-sm text-[color:var(--tx3)]">{t('panel.limit', { count: MACHINE_LEASE_LIMIT })}</p>
              : null}
            <DataTable
              columns={[
                { key: 'agent', header: t('panel.agent'), render: (row) => <div className="grid gap-1">
                  <span>{row.agent.name ?? t('panel.agentMissing')}</span>
                  <span className="grid gap-1 text-xs text-[color:var(--tx3)] sm:hidden">
                    <span>{nameOf('user', row.holderUserId).name}</span>
                    <Conversation lease={row} />
                  </span>
                </div> },
                { key: 'conversation', header: t('panel.conversation'), secondary: true, render: (row) => <Conversation lease={row} /> },
                { key: 'person', header: t('panel.person'), secondary: true, render: (row) => {
                  const holder = nameOf('user', row.holderUserId)
                  return <span title={holder.id}>{holder.name}</span>
                } },
                { key: 'used', header: t('panel.lastUsed'), secondary: true, render: (row) => <div className="grid gap-1">
                  <time dateTime={row.lastUsedAt}>{new Date(row.lastUsedAt).toLocaleString(locale)}</time>
                  <span className="text-xs text-[color:var(--tx3)]">{t('lease.until', { time: executorLeaseUntil(row.expiresAt, locale) })}</span>
                </div> },
                { key: 'end', header: '', width: '1px', render: (row) => (
                  <button
                    aria-label={t('panel.endForPerson', { person: nameOf('user', row.holderUserId).name })}
                    className="admin-button admin-button-secondary"
                    disabled={end.isPending}
                    onClick={() => endLease(row.id)}
                    type="button"
                  >
                    {t('lease.end')}
                  </button>
                ) },
              ]}
              empty={<p className="py-6 text-center text-sm text-[color:var(--tx3)]">{t('panel.empty')}</p>}
              expandable={false}
              label={t('panel.title')}
              rowKey={(row) => row.id}
              rows={leases}
            />
          </div>
        )}
      </QueryState>
    </section>
  )
}
