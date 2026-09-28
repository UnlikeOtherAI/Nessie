import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'

import { EmptyState } from '../../components/shared/EmptyState'
import { PageBody } from '../../components/shared/PageBody'
import { QueryState } from '../../components/shared/QueryState'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import {
  useCustomerAuthorities,
  useSelectCustomerAuthority,
  useStartDeepCrmConnection,
} from '../../facades/comms-crm/hooks'

export const CommsCrmSettingsPage = () => {
  const { t } = useTranslation('commsCrm')
  const navigate = useNavigate()
  const authorities = useCustomerAuthorities()
  const select = useSelectCustomerAuthority()
  const connect = useStartDeepCrmConnection()
  const [requestedTeamId, setRequestedTeamId] = useState('')
  const [requestedProvider, setRequestedProvider] = useState<'deepcrm' | 'hubspot' | null>(null)
  const [objectType, setObjectType] = useState('')
  const [displayNameAttribute, setDisplayNameAttribute] = useState('')
  const [emailAttribute, setEmailAttribute] = useState('')
  const [accessToken, setAccessToken] = useState('')
  const [dedicatedScopeConfirmed, setDedicatedScopeConfirmed] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  const data = authorities.data
  const teamId = requestedTeamId || data?.teams[0]?.id || ''
  const team = data?.teams.find((row) => row.id === teamId)
  const current = data?.authorities.find((row) => row.teamId === teamId)
  const provider = requestedProvider ?? current?.provider ?? 'deepcrm'

  const save = async () => {
    if (!teamId) return
    setNotice(null)
    try {
      if (provider === 'deepcrm') {
        await select.mutateAsync({
          teamId,
          body: {
            provider,
            objectType: objectType.trim() || current?.objectType || '',
            displayNameAttribute: displayNameAttribute.trim() || current?.displayNameAttribute || '',
            ...(emailAttribute.trim() || current?.emailAttribute
              ? { emailAttribute: emailAttribute.trim() || current?.emailAttribute } : {}),
          },
        })
      } else {
        await select.mutateAsync({
          teamId,
          body: { provider, accessToken, dedicatedScopeConfirmed },
        })
        setAccessToken('')
      }
      setNotice(t('settings.saved'))
    } catch {
      setNotice(t('settings.saveFailed'))
    }
  }

  const startConnection = async () => {
    if (!teamId) return
    setNotice(null)
    const popup = window.open('', '_blank')
    try {
      const url = await connect.mutateAsync(teamId)
      if (popup && !popup.closed) popup.location.replace(url)
      else window.location.assign(url)
    } catch {
      popup?.close()
      setNotice(t('settings.connectFailed'))
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader
        backLabel={t('settings.back')}
        onBack={() => void navigate('/comms/settings')}
        title={t('settings.title')}
        subtitle={t('settings.subtitle')}
      />
      <PageBody>
        <QueryState
          query={authorities}
          loadingLabel={t('loading')}
          errorLabel={t('settings.loadFailed')}
        >
          {() => data?.teams.length ? (
            <div className="mx-auto grid max-w-2xl gap-5">
              <label className="grid gap-1 text-sm text-[var(--tx2)]">
                <span>{t('settings.team')}</span>
                <select className="admin-input" value={teamId} onChange={(event) => {
                  setRequestedTeamId(event.target.value)
                  setRequestedProvider(null)
                  setNotice(null)
                }}>
                  {data.teams.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
                </select>
              </label>
              {team && !team.canConfigure ? (
                <p className="text-sm text-[var(--tx2)]">{t('settings.adminRequired')}</p>
              ) : null}
              {team && !team.externalTeamId && provider === 'deepcrm' ? (
                <p className="text-sm text-[var(--danger-text)]">{t('settings.uoaRequired')}</p>
              ) : null}
              <div className="grid gap-2">
                <label className="flex items-center gap-2 text-sm text-[var(--tx)]">
                  <input checked={provider === 'deepcrm'} disabled={!team?.canConfigure}
                    name="crm-provider" onChange={() => setRequestedProvider('deepcrm')} type="radio" />
                  {t('settings.deepCrm')}
                </label>
                <label className="flex items-center gap-2 text-sm text-[var(--tx)]">
                  <input checked={provider === 'hubspot'} disabled={!team?.canConfigure}
                    name="crm-provider" onChange={() => setRequestedProvider('hubspot')} type="radio" />
                  {t('settings.hubSpot')}
                </label>
              </div>
              {provider === 'deepcrm' ? (
                <div className="grid gap-3">
                  <p className="text-sm text-[var(--tx2)]">{t('settings.deepCrmDescription')}</p>
                  <label className="grid gap-1 text-sm text-[var(--tx2)]">
                    <span>{t('settings.objectType')}</span>
                    <input className="admin-input" disabled={!team?.canConfigure}
                      onChange={(event) => setObjectType(event.target.value)}
                      placeholder={current?.objectType ?? ''} value={objectType} />
                  </label>
                  <label className="grid gap-1 text-sm text-[var(--tx2)]">
                    <span>{t('settings.displayNameAttribute')}</span>
                    <input className="admin-input" disabled={!team?.canConfigure}
                      onChange={(event) => setDisplayNameAttribute(event.target.value)}
                      placeholder={current?.displayNameAttribute ?? ''} value={displayNameAttribute} />
                  </label>
                  <label className="grid gap-1 text-sm text-[var(--tx2)]">
                    <span>{t('settings.emailAttribute')}</span>
                    <input className="admin-input" disabled={!team?.canConfigure}
                      onChange={(event) => setEmailAttribute(event.target.value)}
                      placeholder={current?.emailAttribute ?? ''} value={emailAttribute} />
                  </label>
                  {current?.provider === 'deepcrm' ? (
                    <div className="flex flex-wrap items-center gap-3 text-sm text-[var(--tx2)]">
                      <span>{current.myConnection?.lifecycleState === 'active'
                        ? t('settings.connected') : t('settings.connectNeeded')}</span>
                      <button className="admin-button admin-button-secondary" disabled={connect.isPending}
                        onClick={() => void startConnection()} type="button">
                        {current.myConnection?.lifecycleState === 'active'
                          ? t('settings.reconnectMine') : t('settings.connectMine')}
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="grid gap-3">
                  <p className="text-sm text-[var(--tx2)]">{t('settings.hubSpotDescription')}</p>
                  {current?.provider === 'hubspot' && current.providerAccountId ? (
                    <p className="text-sm text-[var(--tx2)]">
                      {t('settings.portalId')}: {current.providerAccountId}
                    </p>
                  ) : null}
                  <label className="grid gap-1 text-sm text-[var(--tx2)]">
                    <span>{t('settings.serviceToken')}</span>
                    <input autoComplete="off" className="admin-input" disabled={!team?.canConfigure}
                      onChange={(event) => setAccessToken(event.target.value)} type="password" value={accessToken} />
                  </label>
                  <label className="flex items-start gap-2 text-sm text-[var(--tx2)]">
                    <input checked={dedicatedScopeConfirmed} disabled={!team?.canConfigure}
                      onChange={(event) => setDedicatedScopeConfirmed(event.target.checked)} type="checkbox" />
                    {t('settings.dedicatedScope')}
                  </label>
                </div>
              )}
              {team?.canConfigure ? (
                <button className="admin-button admin-button-primary justify-self-start" disabled={select.isPending || (provider === 'deepcrm' && !team.externalTeamId)}
                  onClick={() => void save()} type="button">{t('settings.save')}</button>
              ) : null}
              {notice ? <p role="status" className="text-sm text-[var(--tx2)]">{notice}</p> : null}
            </div>
          ) : <EmptyState>{t('settings.noTeams')}</EmptyState>}
        </QueryState>
      </PageBody>
    </div>
  )
}

export default CommsCrmSettingsPage
