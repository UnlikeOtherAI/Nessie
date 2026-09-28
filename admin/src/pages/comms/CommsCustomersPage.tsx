import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router-dom'

import { EmptyState } from '../../components/shared/EmptyState'
import { PageBody } from '../../components/shared/PageBody'
import { QueryState } from '../../components/shared/QueryState'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { customerRecordSeed } from '../../components/features/comms/customer-avatar'
import { CustomerIdentityTile } from '../../components/features/comms/CustomerIdentityTile'
import {
  useCreateCustomer, useCustomerAuthorities, useCustomers, useLinkCustomer,
  type CustomerKey,
} from '../../facades/comms-crm/hooks'

export const CommsCustomersPage = () => {
  const { t } = useTranslation('commsCrm')
  const [params] = useSearchParams()
  const conversationId = params.get('conversationId')
  const authorities = useCustomerAuthorities(conversationId ?? '')
  const [teamId, setTeamId] = useState('')
  const [query, setQuery] = useState('')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [notice, setNotice] = useState('')
  const customerPage = useCustomers(teamId, query, conversationId ?? '')
  const customerRecords = customerPage.data?.pages.flatMap((page) => page.records) ?? []
  const customerScopes = customerPage.data?.pages[0]?.scopes ?? []
  const create = useCreateCustomer()
  const link = useLinkCustomer(conversationId ?? '')
  const authorityData = authorities.isSuccess ? authorities.data : null
  const configuredTeams = authorityData?.teams.filter((team) =>
    authorityData.authorities.some((authority) => authority.teamId === team.id)) ?? []
  const canLink = Boolean(conversationId && authorityData?.canLink)

  const linkRecord = async (key: CustomerKey) => {
    if (!conversationId) return
    try {
      await link.mutateAsync(key)
      setNotice(t('customers.linked'))
    } catch {
      setNotice(t('customers.linkFailed'))
    }
  }

  const createRecord = async () => {
    if (!teamId || !name.trim()) return
    try {
      const customer = await create.mutateAsync({
        teamId, displayName: name.trim(), ...(email.trim() ? { email: email.trim() } : {}),
      })
      setName('')
      setEmail('')
      if (conversationId) await linkRecord(customer.key)
      else setNotice(t('customers.created'))
    } catch {
      setNotice(t('customers.createFailed'))
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader title={t('customers.title')} />
      <PageBody>
        <div className="grid w-full gap-5">
          <QueryState query={authorities} loadingLabel={t('loading')} errorLabel={t('customers.loadFailed')}>
            {() => configuredTeams.length ? (
              <label className="grid gap-1 text-sm text-[var(--tx2)]">
                <span>{t('customers.team')}</span>
                <select className="admin-input" value={teamId} onChange={(event) => setTeamId(event.target.value)}>
                  <option value="">{t('customers.allTeams')}</option>
                  {configuredTeams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
                </select>
              </label>
            ) : <EmptyState action={<Link to="/comms/crm-settings">{t('customers.setup')}</Link>}>
              {t('customers.noAuthority')}
            </EmptyState>}
          </QueryState>
          {configuredTeams.length ? <>
            <label className="grid gap-1 text-sm text-[var(--tx2)]">
              <span>{t('customers.search')}</span>
              <input className="admin-input" onChange={(event) => setQuery(event.target.value)} value={query} />
            </label>
            <QueryState query={customerPage} loadingLabel={t('loading')} errorLabel={t('customers.loadFailed')}>
              {() => <div className="grid gap-2">
                {customerScopes.filter((scope) => scope.status !== 'ready')
                  .map((scope) => <p role="status" className="text-sm text-[var(--tx2)]" key={scope.teamId}>
                    {t('customers.connectionFor', {
                      team: authorityData?.teams.find((team) => team.id === scope.teamId)?.name ?? scope.teamId,
                      provider: scope.provider === 'deepcrm' ? 'DeepCRM' : 'HubSpot',
                    })}{' '}
                    <Link to="/comms/crm-settings">{t('customers.setup')}</Link>
                  </p>)}
                {customerRecords.length ? customerRecords.map((customer) => <div
                  className="admin-card flex items-center justify-between gap-3 p-3"
                  key={`${customer.key.provider}:${customer.key.teamId}:${customer.key.recordId}`}
                >
                  <CustomerIdentityTile name={customer.displayName} seed={customerRecordSeed(customer.key)} size={32} />
                  <div className="min-w-0 flex-1">
                    <Link className="font-medium text-[var(--tx)]" to={`/comms/customers/${customer.key.provider}/${encodeURIComponent(customer.key.teamId)}/${encodeURIComponent(customer.key.recordId)}${conversationId ? `?conversationId=${encodeURIComponent(conversationId)}` : ''}`}>
                      {customer.displayName}
                    </Link>
                    {customer.companyLabel ? <p className="text-sm text-[var(--tx2)]">{customer.companyLabel}</p> : null}
                  </div>
                  {canLink ? <button className="admin-button admin-button-secondary" disabled={link.isPending}
                    onClick={() => void linkRecord(customer.key)} type="button">{t('customers.link')}</button> : null}
                </div>) : <EmptyState>{t('customers.empty')}</EmptyState>}
                {!teamId ? customerScopes.filter((scope) => scope.nextCursor).map((scope) => (
                  <button className="admin-button admin-button-secondary justify-self-start" key={scope.teamId}
                    onClick={() => setTeamId(scope.teamId)} type="button">
                    {t('customers.moreFrom', {
                      team: authorityData?.teams.find((team) => team.id === scope.teamId)?.name ?? scope.teamId,
                    })}
                  </button>
                )) : null}
                {teamId && customerPage.hasNextPage ? <button className="admin-button admin-button-secondary justify-self-start"
                  disabled={customerPage.isFetchingNextPage} onClick={() => void customerPage.fetchNextPage()} type="button">
                  {customerPage.isFetchingNextPage ? t('customers.loadingMore') : t('customers.more')}
                </button> : null}
              </div>}
            </QueryState>
            {teamId && (!conversationId || canLink) ? <div className="admin-card grid gap-3 p-4">
              <h2 className="font-semibold text-[var(--tx)]">{t('customers.createTitle')}</h2>
              <input aria-label={t('customers.name')} className="admin-input" onChange={(event) => setName(event.target.value)}
                placeholder={t('customers.name')} value={name} />
              <input aria-label={t('customers.email')} className="admin-input" onChange={(event) => setEmail(event.target.value)}
                placeholder={t('customers.email')} type="email" value={email} />
              <button className="admin-button admin-button-primary justify-self-start" disabled={!name.trim() || create.isPending}
                onClick={() => void createRecord()} type="button">{t('customers.create')}</button>
            </div> : null}
            {notice ? <p role="status" className="text-sm text-[var(--tx2)]">{notice}</p> : null}
          </> : null}
        </div>
      </PageBody>
    </div>
  )
}

export default CommsCustomersPage
