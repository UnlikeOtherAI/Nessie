import type { TeamCalendarOwnConnection, TeamCalendarPerson } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { CalendarVisibilityChoice } from '../../components/features/calendar-sharing/CalendarVisibilityChoice'
import { useCommsProviders } from '../../facades/connections/hooks'
import { useConnectCalendar } from '../../facades/team-calendar/hooks'
import { FamilyButton, FamilyCard } from '../shell'

const stepCopy = (state: TeamCalendarOwnConnection['state']) =>
  state === 'needs_permission' ? 'yours.needsPermission'
    : state === 'needs_reauthorization' ? 'yours.needsReconnect' : 'yours.unavailable'

/**
 * The reader's own calendar: how it stands, the one next step when it needs
 * one (connect, allow the calendar on a Microsoft account, sign in again), and
 * what the family sees of it.
 */
export const YourCalendarCard = ({ self }: { self: TeamCalendarPerson | undefined }) => {
  const { t } = useTranslation('family-calendar')
  const providers = useCommsProviders()
  const calendar = useConnectCalendar()
  const available = (provider: 'google' | 'microsoft') =>
    providers.data?.providers.some((entry) => entry.provider === provider && entry.available) ?? false
  const connections = self?.connections ?? []
  const attention = connections.filter((connection) => connection.state !== 'connected')
  const connected = connections.filter((connection) => connection.state === 'connected')
  const noProvider = !providers.isLoading && !available('google') && !available('microsoft')
  return (
    <FamilyCard className="fcal-yours" title={t('yours.title')}>
      <div className="fcal-yours-body">
        {connected.map((connection) => (
          <p className="fcal-yours-line" key={connection.id}>{t('yours.connected', { account: connection.account })}</p>
        ))}
        {self?.calendar === 'not_connected' ? (
          <div className="fcal-yours-step">
            <p className="fcal-yours-line">{noProvider ? t('yours.noProvider') : t('yours.notConnected')}</p>
            <div className="fcal-yours-actions">
              {available('google') ? (
                <FamilyButton disabled={calendar.isPending} onClick={() => void calendar.connect({ provider: 'google' })}>
                  {t('yours.connectGoogle')}
                </FamilyButton>
              ) : null}
              {available('microsoft') ? (
                <FamilyButton disabled={calendar.isPending} onClick={() => void calendar.connect({ provider: 'microsoft' })} tone="quiet">
                  {t('yours.connectMicrosoft')}
                </FamilyButton>
              ) : null}
            </div>
          </div>
        ) : null}
        {attention.map((connection) => (
          <div className="fcal-yours-step" key={connection.id}>
            <p className="fcal-yours-line">{t(stepCopy(connection.state), { account: connection.account })}</p>
            {connection.state === 'unavailable' ? null : (
              <FamilyButton
                disabled={calendar.isPending}
                onClick={() => void calendar.connect({ provider: connection.provider, connectionId: connection.id })}
              >
                {t(connection.state === 'needs_permission' ? 'yours.allowCalendar' : 'yours.reconnect')}
              </FamilyButton>
            )}
          </div>
        ))}
        <div className="fcal-yours-sharing">
          <h3 className="fcal-yours-subtitle">{t('sharing.title')}</h3>
          <CalendarVisibilityChoice
            labels={{
              ariaLabel: t('sharing.title'),
              everything: t('sharing.everything'),
              busy: t('sharing.busy'),
              nothing: t('sharing.nothing'),
              help: {
                everything: t('sharing.everythingHelp'),
                busy: t('sharing.busyHelp'),
                nothing: t('sharing.nothingHelp'),
              },
              saveFailed: t('sharing.saveFailed'),
            }}
          />
        </div>
      </div>
    </FamilyCard>
  )
}
