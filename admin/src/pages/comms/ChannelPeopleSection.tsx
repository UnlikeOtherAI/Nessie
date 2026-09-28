import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { QueryState } from '../../components/shared/QueryState'
import {
  useCommsGrantCandidates,
  useCommsGrants,
  useCommsManagement,
  type CommsGrant,
} from '../../facades/comms/management'

/** Who may read, answer and manage a channel, and who watches its inbox. */
export const ChannelPeopleSection = ({ endpointId }: { endpointId: string }) => {
  const { t } = useTranslation('comms')
  const grants = useCommsGrants(endpointId)
  const management = useCommsManagement(endpointId)
  const candidates = useCommsGrantCandidates(endpointId, grants.data?.canManage === true)
  const [selectedUserId, setSelectedUserId] = useState('')
  const [selectedRole, setSelectedRole] = useState<CommsGrant['role']>('responder')
  const [actionError, setActionError] = useState('')
  const people = candidates.data?.users ?? []
  const run = async (action: () => Promise<unknown>) => {
    setActionError('')
    try { await action() } catch { setActionError(t('accounts.changeError')) }
  }
  return (
    <section aria-labelledby="comms-channel-people" className="space-y-3 border-t border-[color:var(--sep)] py-4">
      <h3 className="text-sm font-semibold text-[color:var(--tx)]" id="comms-channel-people">{t('accounts.access')}</h3>
      <QueryState errorLabel={t('accounts.grantsError')} loadingLabel={t('accounts.grantsLoading')} query={grants}>
        {() => (
          <>
            {(grants.data?.grants ?? []).map((grant) => (
              <div className="flex flex-wrap items-center justify-between gap-2 py-1 text-sm" key={grant.userId}>
                <span className="min-w-0 [overflow-wrap:anywhere]">{grant.displayName} · {t(`accounts.roles.${grant.role}`)}</span>
                {grants.data?.canManage ? (
                  <div className="flex items-center gap-2">
                    <select
                      aria-label={t('accounts.roleFor', { name: grant.displayName })}
                      className="admin-input"
                      onChange={(event) => void run(() => management.grant.mutateAsync({
                        userId: grant.userId,
                        role: event.target.value as CommsGrant['role'],
                      }))}
                      value={grant.role}
                    >
                      <option value="responder">{t('accounts.roles.responder')}</option>
                      <option value="manager">{t('accounts.roles.manager')}</option>
                    </select>
                    <button className="admin-button admin-button-secondary admin-button-compact" onClick={() => void run(() => management.removeGrant.mutateAsync(grant.userId))} type="button">
                      {t('accounts.remove')}
                    </button>
                  </div>
                ) : null}
              </div>
            ))}
            {grants.data?.canManage ? (
              <>
                <div className="flex flex-wrap items-center gap-2 pt-2">
                  <select aria-label={t('accounts.addPerson')} className="admin-input" onChange={(event) => setSelectedUserId(event.target.value)} value={selectedUserId}>
                    <option value="">{t('accounts.addPerson')}</option>
                    {people.map((person) => <option key={person.id} value={person.id}>{person.displayName}</option>)}
                  </select>
                  <select aria-label={t('accounts.grantRole')} className="admin-input" onChange={(event) => setSelectedRole(event.target.value as CommsGrant['role'])} value={selectedRole}>
                    <option value="responder">{t('accounts.roles.responder')}</option>
                    <option value="manager">{t('accounts.roles.manager')}</option>
                  </select>
                  <button
                    className="admin-button admin-button-secondary admin-button-compact"
                    disabled={!selectedUserId}
                    onClick={() => void run(() => management.grant.mutateAsync({
                      userId: selectedUserId, role: selectedRole,
                    }))}
                    type="button"
                  >
                    {t('accounts.addAccess')}
                  </button>
                </div>
                {candidates.isError ? <p role="alert" className="text-xs text-[color:var(--danger-text)]">{t('accounts.grantsError')}</p> : null}
                <label className="block text-xs font-semibold text-[color:var(--tx3)]" htmlFor="comms-monitor">{t('accounts.monitor')}</label>
                <select
                  className="admin-input"
                  id="comms-monitor"
                  onChange={(event) => void run(() => management.monitor.mutateAsync(event.target.value))}
                  value={grants.data?.monitorUserId ?? ''}
                >
                  <option value="">{t('accounts.chooseMonitor')}</option>
                  {(grants.data?.grants ?? []).map((grant) => (
                    <option key={grant.userId} value={grant.userId}>{grant.displayName}</option>
                  ))}
                </select>
              </>
            ) : null}
          </>
        )}
      </QueryState>
      {actionError ? <p role="alert" className="text-sm text-[color:var(--danger-text)]">{actionError}</p> : null}
    </section>
  )
}
