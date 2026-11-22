import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CalendarVisibilityChoice } from '../../components/features/calendar-sharing/CalendarVisibilityChoice'
import { useAuthorizeCommsConnection } from '../../facades/connections/authorization'
import { useCommsConnections, useCommsProviders } from '../../facades/connections/hooks'
import { claimError } from '../../lib/claimed-errors'
import { useConnectCalendar } from '../../facades/team-calendar/hooks'
import { FamilyButton, FamilyCard } from '../shell'

const PROVIDERS = ['google', 'microsoft'] as const
type MailProvider = (typeof PROVIDERS)[number]

/** The account still signs in, but its provider stopped letting Nessie read its calendar. */
const calendarRefused = (account: { status: string; healthReason?: string | null }): boolean =>
  account.status === 'active' && account.healthReason === 'calendar_not_allowed'

/**
 * The person's own email and calendar: which accounts are connected, the
 * existing consent flow to connect one (or sign in again, or allow the
 * calendar again when its provider stopped allowing it), and what the family
 * sees of the calendar — the one `CalendarVisibilityChoice` the Calendar page
 * and Settings draw.
 */
export const ConnectionsCard = () => {
  const { t } = useTranslation('family-me')
  const connections = useCommsConnections()
  const providers = useCommsProviders()
  const consent = useAuthorizeCommsConnection()
  const calendar = useConnectCalendar()
  const [failed, setFailed] = useState(false)
  const accounts = (connections.data?.connections ?? []).filter((connection) =>
    (connection.provider === 'google' || connection.provider === 'microsoft') && connection.status !== 'disconnected')
  const available = PROVIDERS.filter((provider) =>
    providers.data?.providers.some((entry) => entry.provider === provider && entry.available))

  const allowCalendar = async (provider: MailProvider, connectionId: string) => {
    setFailed(false)
    try {
      await calendar.connect({ provider, connectionId })
    } catch (error) {
      // The card says it in its own line, so the app-wide toast stays quiet.
      claimError(error)
      setFailed(true)
    }
  }

  const connect = async (provider: MailProvider, connectionId?: string) => {
    setFailed(false)
    try {
      await consent.authorize({ provider, ...(connectionId ? { connectionId } : {}) })
    } catch (error) {
      claimError(error)
      setFailed(true)
    }
  }

  return (
    <FamilyCard className="fme-connections" title={t('connections.title')}>
      {connections.isLoading ? <p className="fme-note">{t('connections.loading')}</p> : null}
      {connections.isError ? (
        <p className="fme-error" role="alert">
          {t('connections.loadFailed')}{' '}
          <button className="fme-link" onClick={() => void connections.refetch()} type="button">{t('retry')}</button>
        </p>
      ) : null}
      {accounts.length > 0 ? (
        <ul className="fme-accounts">
          {accounts.map((account) => (
            <li className="fme-account" key={account.id}>
              <span className="fme-account-text">
                <span className="fme-account-name">{account.externalUserId}</span>
                <span className="fme-note">
                  {account.status !== 'active' ? t('connections.needsSignIn')
                    : calendarRefused(account) ? t('connections.calendarRefused')
                      : t(`connections.connected.${account.provider}`)}
                </span>
              </span>
              {account.status === 'needs_reauthorization' ? (
                <FamilyButton
                  disabled={consent.isPending}
                  onClick={() => void connect(account.provider as MailProvider, account.id)}
                >
                  {t('connections.signInAgain')}
                </FamilyButton>
              ) : calendarRefused(account) ? (
                // The remedy its owner's alert names, as Settings › Accounts offers it.
                <FamilyButton
                  data-testid="fme-allow-calendar"
                  disabled={calendar.isPending}
                  onClick={() => void allowCalendar(account.provider as MailProvider, account.id)}
                >
                  {t('connections.allowCalendar')}
                </FamilyButton>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {connections.isSuccess && accounts.length === 0 ? (
        <p className="fme-note">{available.length > 0 ? t('connections.none') : t('connections.noProvider')}</p>
      ) : null}
      {connections.isSuccess && available.length > 0 ? (
        <div className="fme-actions">
          {available.map((provider, index) => (
            <FamilyButton
              disabled={consent.isPending}
              key={provider}
              onClick={() => void connect(provider)}
              tone={index === 0 && accounts.length === 0 ? 'primary' : 'quiet'}
            >
              {t(`connections.connect.${provider}`)}
            </FamilyButton>
          ))}
        </div>
      ) : null}
      {failed ? <p className="fme-error" role="alert">{t('connections.startFailed')}</p> : null}
      <div className="fme-sharing">
        <h3 className="fme-subtitle">{t('sharing.title')}</h3>
        <CalendarVisibilityChoice
          labels={{
            ariaLabel: t('sharing.title'),
            guests: t('sharing.guests'),
            everything: t('sharing.everything'),
            busy: t('sharing.busy'),
            nothing: t('sharing.nothing'),
            help: {
              guests: t('sharing.guestsHelp'),
              everything: t('sharing.everythingHelp'),
              busy: t('sharing.busyHelp'),
              nothing: t('sharing.nothingHelp'),
            },
            saveFailed: t('sharing.saveFailed'),
          }}
        />
      </div>
    </FamilyCard>
  )
}
