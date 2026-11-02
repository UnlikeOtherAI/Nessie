import { userDisplayLabel } from '../../lib/user-display-label'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CommsEndpoint } from '@nessie/schemas'
import { Select } from '../../components/shared/FormControls'
import { FormField } from '../../components/shared/FormField'
import { QueryState } from '../../components/shared/QueryState'
import { UserAvatar } from '../../components/shared/UserAvatar'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import {
  useCommsGrantCandidates,
  useCommsGrants,
  useCommsManagement,
  type CommsGrant,
} from '../../facades/comms/management'

/**
 * Who may read, answer and manage a channel, as a short list with a role
 * beside each name — each with their presence mark, so whether anyone who can
 * answer is around shows here too — and the one way to add somebody. A shared
 * mailbox also names whose access Nessie reads it with.
 */
export const ChannelPeopleSection = ({ endpointId, provider }: {
  endpointId: string
  provider: CommsEndpoint['provider']
}) => {
  const { t } = useTranslation('comms')
  const { token } = useAuthSession()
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
  const roleOptions = (
    <>
      <option value="responder">{t('accounts.roles.responder')}</option>
      <option value="manager">{t('accounts.roles.manager')}</option>
    </>
  )
  return (
    <section aria-labelledby="comms-channel-people" className="space-y-3 border-t border-[color:var(--sep)] py-4">
      <div>
        <h3 className="text-sm font-semibold text-[color:var(--tx)]" id="comms-channel-people">{t('accounts.access')}</h3>
        <p className="text-sm text-[color:var(--tx3)]">{t('accounts.accessHelp')}</p>
      </div>
      <QueryState errorLabel={t('accounts.grantsError')} loadingLabel={t('accounts.grantsLoading')} query={grants}>
        {() => (
          <>
            <ul className="divide-y divide-[color:var(--sep)]">
              {(grants.data?.grants ?? []).map((grant) => (
                <li className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm" key={grant.userId}>
                  <span className="flex min-w-0 items-center gap-2">
                    <UserAvatar
                      displayName={userDisplayLabel(grant.displayName)} showPresence size={24}
                      token={token} userId={grant.userId}
                    />
                    <span className="min-w-0 font-medium text-[color:var(--tx)] [overflow-wrap:anywhere]">
                      {userDisplayLabel(grant.displayName)}
                    </span>
                  </span>
                  {grants.data?.canManage ? (
                    <span className="flex items-center gap-2">
                      <Select
                        aria-label={t('accounts.roleFor', { name: userDisplayLabel(grant.displayName) })}
                        onChange={(event) => void run(() => management.grant.mutateAsync({
                          userId: grant.userId,
                          role: event.target.value as CommsGrant['role'],
                        }))}
                        size="compact"
                        value={grant.role}
                      >
                        {roleOptions}
                      </Select>
                      <button className="admin-button admin-button-secondary admin-button-compact"
                        onClick={() => void run(() => management.removeGrant.mutateAsync(grant.userId))} type="button">
                        {t('accounts.remove')}
                      </button>
                    </span>
                  ) : (
                    <span className="text-[color:var(--tx3)]">{t(`accounts.roles.${grant.role}`)}</span>
                  )}
                </li>
              ))}
            </ul>
            {grants.data?.canManage ? (
              <div className="grid gap-3">
                <div className="flex flex-wrap items-end gap-2">
                  <FormField className="min-w-0 flex-[1_1_12rem]" label={t('accounts.addPerson')}>
                    <Select onChange={(event) => setSelectedUserId(event.target.value)} size="compact" value={selectedUserId}>
                      <option value="">{t('accounts.choosePerson')}</option>
                      {people.map((person) => (
                        <option key={person.id} value={person.id}>{userDisplayLabel(person.displayName)}</option>
                      ))}
                    </Select>
                  </FormField>
                  <FormField className="min-w-0 flex-[1_1_8rem] sm:flex-none" label={t('accounts.grantRole')}>
                    <Select onChange={(event) => setSelectedRole(event.target.value as CommsGrant['role'])}
                      size="compact" value={selectedRole}>
                      {roleOptions}
                    </Select>
                  </FormField>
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
                {provider === 'email' ? (
                  <FormField help={t('accounts.monitorHelp')} id="comms-monitor" label={t('accounts.monitor')}>
                    <Select
                      onChange={(event) => void run(() => management.monitor.mutateAsync(event.target.value))}
                      value={grants.data?.monitorUserId ?? ''}
                    >
                      <option value="">{t('accounts.chooseMonitor')}</option>
                      {(grants.data?.grants ?? []).map((grant) => (
                        <option key={grant.userId} value={grant.userId}>{userDisplayLabel(grant.displayName)}</option>
                      ))}
                    </Select>
                  </FormField>
                ) : null}
              </div>
            ) : null}
          </>
        )}
      </QueryState>
      {actionError ? <p role="alert" className="text-sm text-[color:var(--danger-text)]">{actionError}</p> : null}
    </section>
  )
}
