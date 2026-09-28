import { useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { QueryState } from '../components/shared/QueryState'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { useCommsEndpoints, useSyncCommsEndpoint } from '../facades/comms/hooks'
import {
  useCommsGrants,
  useCommsGrantCandidates,
  useCommsManagement,
  useEnrollCommsEndpoint,
  type CommsGrant,
} from '../facades/comms/management'
import { useNavigationLayout } from '../navigation/mobile-shell'
import { draftKey, useDraft } from '../navigation/useDraft'

const AccountList = ({ selectedId }: { selectedId?: string }) => {
  const { t } = useTranslation('comms')
  const endpoints = useCommsEndpoints()
  const enroll = useEnrollCommsEndpoint()
  const [mailboxId, setMailboxId] = useState('')
  const selected = endpoints.data?.availableMailboxes.find((mailbox) => mailbox.id === mailboxId)
  const enrollMailbox = async (event: FormEvent) => {
    event.preventDefault()
    if (!selected) return
    await enroll.mutateAsync(selected.id)
    setMailboxId('')
  }
  return (
    <aside className="min-h-0 w-full overflow-y-auto border-r border-[color:var(--sep)] bg-[color:var(--panel)] md:w-[280px] md:shrink-0">
      <QueryState
        errorLabel={t('accounts.error')}
        loadingLabel={t('accounts.loading')}
        query={endpoints}
      >
        {() => (
          <>
            {(endpoints.data?.endpoints ?? []).length === 0 ? (
              <p className="px-3 py-4 text-sm text-[color:var(--tx3)]">{t('accounts.empty')}</p>
            ) : (endpoints.data?.endpoints ?? []).map((endpoint) => (
              <Link
                aria-current={selectedId === endpoint.id ? 'page' : undefined}
                className={`block border-b border-[color:var(--sep)] px-3 py-3 hover:bg-[color:var(--overlay)] ${selectedId === endpoint.id ? 'bg-[color:var(--overlay)]' : ''}`}
                key={endpoint.id}
                to={`/comms/accounts/${encodeURIComponent(endpoint.id)}`}
              >
                <div className="truncate text-sm font-semibold text-[color:var(--tx)]">{endpoint.label}</div>
                <div className="truncate text-xs text-[color:var(--tx3)]">{endpoint.address}</div>
                <div className="mt-1 text-xs text-[color:var(--tx3)]">{t(`accounts.status.${endpoint.status}`)}</div>
              </Link>
            ))}
            {(endpoints.data?.availableMailboxes ?? []).length > 0 ? (
              <form className="space-y-2 border-t border-[color:var(--sep)] p-3" onSubmit={(event) => void enrollMailbox(event)}>
                <label className="block text-xs font-semibold text-[color:var(--tx3)]" htmlFor="comms-add-mailbox">
                  {t('accounts.addMailbox')}
                </label>
                <select
                  className="admin-input w-full"
                  id="comms-add-mailbox"
                  onChange={(event) => setMailboxId(event.target.value)}
                  value={mailboxId}
                >
                  <option value="">{t('accounts.chooseMailbox')}</option>
                  {(endpoints.data?.availableMailboxes ?? []).map((mailbox) => (
                    <option key={mailbox.id} value={mailbox.id}>{mailbox.label} · {mailbox.address}</option>
                  ))}
                </select>
                <p className="text-xs text-[color:var(--tx3)]">{t('accounts.enrollConsequence')}</p>
                <button className="admin-button admin-button-secondary admin-button-compact" disabled={!selected || enroll.isPending} type="submit">
                  {t('accounts.enroll')}
                </button>
                {enroll.isError ? <p role="alert" className="text-xs text-[color:var(--danger-text)]">{t('accounts.enrollError')}</p> : null}
              </form>
            ) : null}
          </>
        )}
      </QueryState>
    </aside>
  )
}

const AccountGrants = ({ endpointId }: { endpointId: string }) => {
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
    <section className="space-y-3 border-t border-[color:var(--sep)] py-4">
      <h2 className="text-sm font-semibold text-[color:var(--tx)]">{t('accounts.access')}</h2>
      <QueryState errorLabel={t('accounts.grantsError')} loadingLabel={t('accounts.grantsLoading')} query={grants}>
        {() => (
          <>
            {(grants.data?.grants ?? []).map((grant) => (
              <div className="flex flex-wrap items-center justify-between gap-2 py-1 text-sm" key={grant.userId}>
                <span>{grant.displayName} · {t(`accounts.roles.${grant.role}`)}</span>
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

const ActivationForm = ({ endpointId }: { endpointId: string }) => {
  const { t } = useTranslation('comms')
  const management = useCommsManagement(endpointId)
  const draft = useDraft(draftKey('comms-activation', endpointId), {
    initial: { priorSenderStoppedAt: '', handoverReference: '' },
    local: { debounceMs: 300 },
  })
  const [error, setError] = useState('')
  const activate = async (event: FormEvent) => {
    event.preventDefault()
    setError('')
    try {
      await management.activate.mutateAsync({
        handoverReference: draft.draft.handoverReference.trim(),
        priorSenderStoppedAt: new Date(draft.draft.priorSenderStoppedAt).toISOString(),
      })
      draft.clear()
    } catch { setError(t('accounts.activateError')) }
  }
  return (
    <form className="space-y-3 border-t border-[color:var(--sep)] py-4" onSubmit={(event) => void activate(event)}>
      <h2 className="text-sm font-semibold text-[color:var(--tx)]">{t('accounts.activateTitle')}</h2>
      <p className="text-sm text-[color:var(--tx3)]">{t('accounts.activateHelp')}</p>
      <label className="block text-sm" htmlFor="comms-prior-sender-stopped">{t('accounts.priorSenderStopped')}</label>
      <input
        className="admin-input"
        id="comms-prior-sender-stopped"
        onChange={(event) => draft.setDraft({ ...draft.draft, priorSenderStoppedAt: event.target.value })}
        required
        type="datetime-local"
        value={draft.draft.priorSenderStoppedAt}
      />
      <label className="block text-sm" htmlFor="comms-handover-reference">{t('accounts.handoverReference')}</label>
      <input
        className="admin-input w-full"
        id="comms-handover-reference"
        minLength={8}
        onChange={(event) => draft.setDraft({ ...draft.draft, handoverReference: event.target.value })}
        required
        value={draft.draft.handoverReference}
      />
      <button className="admin-button admin-button-primary" disabled={management.activate.isPending} type="submit">{t('accounts.activate')}</button>
      {error ? <p role="alert" className="text-sm text-[color:var(--danger-text)]">{error}</p> : null}
    </form>
  )
}

const AccountDetail = ({ id }: { id: string }) => {
  const { t } = useTranslation('comms')
  const endpoints = useCommsEndpoints()
  const sync = useSyncCommsEndpoint()
  const endpoint = endpoints.data?.endpoints.find((item) => item.id === id)
  if (endpoints.isLoading) return <p className="p-4 text-sm text-[color:var(--tx3)]">{t('accounts.loading')}</p>
  if (endpoints.isError || !endpoint) return <p className="p-4 text-sm text-[color:var(--danger-text)]">{t('accounts.error')}</p>
  return (
    <section className="min-h-0 flex-1 overflow-y-auto px-[var(--page-gutter)] py-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[color:var(--tx)]">{endpoint.label}</h2>
          <p className="text-sm text-[color:var(--tx3)]">{endpoint.address}</p>
        </div>
        <span className="text-sm text-[color:var(--tx3)]">{t(`accounts.status.${endpoint.status}`)}</span>
      </div>
      {endpoint.canSync ? (
        <button className="admin-button admin-button-secondary admin-button-compact mt-4" disabled={sync.isPending} onClick={() => sync.mutate(id)} type="button">
          {sync.isPending ? t('sync.running') : t('sync.action')}
        </button>
      ) : null}
      {sync.isError ? <p role="alert" className="mt-2 text-sm text-[color:var(--danger-text)]">{t('sync.error')}</p> : null}
      {!endpoint.historyComplete ? <p className="mt-3 text-sm text-[color:var(--tx3)]">{t('accounts.historyIncomplete')}</p> : null}
      {endpoint.canManage ? <AccountGrants endpointId={id} /> : null}
      {endpoint.status === 'read_only' && endpoint.canManage ? <ActivationForm endpointId={id} /> : null}
    </section>
  )
}

export const CommsAccountsPage = () => {
  const { t } = useTranslation('comms')
  const { id } = useParams<{ id: string }>()
  const layout = useNavigationLayout()
  return (
    <div className="flex h-full min-h-0 w-full flex-col">
      <ScreenHeader title={t('accounts.title')} />
      <div className="flex min-h-0 flex-1">
        {!id || layout === 'split' ? <AccountList selectedId={id} /> : null}
        {id ? <AccountDetail id={id} key={id} /> : layout === 'split' ? (
          <div className="flex flex-1 items-center justify-center text-sm text-[color:var(--tx3)]">{t('accounts.select')}</div>
        ) : null}
      </div>
    </div>
  )
}
