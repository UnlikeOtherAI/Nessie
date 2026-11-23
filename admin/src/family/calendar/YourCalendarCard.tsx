import type { TeamCalendarOwnConnection, TeamCalendarPerson } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { CalendarVisibilityChoice } from '../../components/features/calendar-sharing/CalendarVisibilityChoice'
import { useOwnCalendar } from '../../components/features/team-calendar/useOwnCalendar'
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
  const own = useOwnCalendar(self)
  return (
    <FamilyCard className="fcal-yours" title={t('yours.title')}>
      <div className="fcal-yours-body">
        {own.connected.map((connection) => (
          <p className="fcal-yours-line" key={connection.id}>{t('yours.connected', { account: connection.account })}</p>
        ))}
        {own.notConnected ? (
          <div className="fcal-yours-step">
            <p className="fcal-yours-line">{own.noProvider ? t('yours.noProvider') : t('yours.notConnected')}</p>
            <div className="fcal-yours-actions">
              {own.canConnect.google ? (
                <FamilyButton disabled={own.isPending} onClick={() => own.connect({ provider: 'google' })}>
                  {t('yours.connectGoogle')}
                </FamilyButton>
              ) : null}
              {own.canConnect.microsoft ? (
                <FamilyButton disabled={own.isPending} onClick={() => own.connect({ provider: 'microsoft' })} tone="quiet">
                  {t('yours.connectMicrosoft')}
                </FamilyButton>
              ) : null}
            </div>
          </div>
        ) : null}
        {own.attention.map((connection) => (
          <div className="fcal-yours-step" key={connection.id}>
            <p className="fcal-yours-line">{t(stepCopy(connection.state), { account: connection.account })}</p>
            {connection.state === 'unavailable' ? null : (
              <FamilyButton
                disabled={own.isPending}
                onClick={() => own.connect({ provider: connection.provider, connectionId: connection.id })}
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
      </div>
    </FamilyCard>
  )
}
