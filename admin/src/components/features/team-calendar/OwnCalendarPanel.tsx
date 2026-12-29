import type { TeamCalendarOwnConnection, TeamCalendarPerson } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import type { FirstHours } from '../../../facades/team-calendar/availability-settings'
import { QueryState } from '../../shared/QueryState'
import { CalendarVisibilityChoice } from '../calendar-sharing/CalendarVisibilityChoice'
import { TimeOffEditor } from './TimeOffEditor'
import { useOwnCalendar } from './useOwnCalendar'
import { WorkingHoursEditor } from './WorkingHoursEditor'

const stepCopy = (state: TeamCalendarOwnConnection['state']) =>
  state === 'needs_permission' ? 'yours.needsPermission'
    : state === 'needs_reauthorization' ? 'yours.needsReconnect' : 'yours.unavailable'

/**
 * The reader's own calendar on the team's Calendar page: which account is
 * shown, the one next step when it needs one, and what teammates see of it.
 * The choice is the same control as Settings › Connected accounts › Email,
 * with the same words.
 */
export const OwnCalendarPanel = ({ firstHours, now, self }: {
  firstHours: FirstHours
  now: Date
  self: TeamCalendarPerson | undefined
}) => {
  const { t } = useTranslation('teamCalendar')
  const { t: sharing } = useTranslation('settingsConnections')
  const own = useOwnCalendar(self)
  return (
    <section aria-labelledby="tcal-yours-title" className="tcal-yours">
      <div className="tcal-yours-account">
        <h2 className="tcal-yours-title" id="tcal-yours-title">{t('yours.title')}</h2>
        {own.connected.map((connection) => (
          <p className="tcal-yours-line" key={connection.id}>{t('yours.connected', { account: connection.account })}</p>
        ))}
        {own.noAccounts ? (
          <QueryState className="py-1" errorLabel={t('nessie.accountsFailed')} loadingLabel={t('nessie.accountsLoading')}
            query={own.providers} retryLabel={t('nessie.retryAccounts')}>
            {() => (
              <div className="tcal-yours-step">
                <p className="tcal-yours-line">
                  {self?.calendar === 'connected' ? t('nessie.ownKept') : t(own.offered ? 'yours.notConnected' : 'yours.noProvider')}
                </p>
                {own.offered ? (
                  <div className="tcal-yours-actions">
                    {own.canConnect.google ? (
                      <button className="admin-button admin-button-primary" disabled={own.isPending}
                        onClick={() => own.connect({ provider: 'google' })} type="button">
                        {t('yours.connectGoogle')}
                      </button>
                    ) : null}
                    {own.canConnect.microsoft ? (
                      <button className="admin-button" disabled={own.isPending}
                        onClick={() => own.connect({ provider: 'microsoft' })} type="button">
                        {t('yours.connectMicrosoft')}
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            )}
          </QueryState>
        ) : null}
        {own.attention.map((connection) => (
          <div className="tcal-yours-step" data-calendar-step={connection.state} key={connection.id}>
            <p className="tcal-yours-line">{t(stepCopy(connection.state), { account: connection.account })}</p>
            {connection.state === 'unavailable' ? null : (
              <button
                className="admin-button admin-button-primary"
                disabled={own.isPending}
                onClick={() => own.connect({ provider: connection.provider, connectionId: connection.id })}
                type="button"
              >
                {t(connection.state === 'needs_permission' ? 'yours.allowCalendar' : 'yours.reconnect')}
              </button>
            )}
          </div>
        ))}
      </div>
      <div className="tcal-yours-sharing">
        <h2 className="tcal-yours-title">{sharing('calendarSharing.title')}</h2>
        <CalendarVisibilityChoice
          labels={{
            ariaLabel: sharing('calendarSharing.title'),
            guests: sharing('calendarSharing.guests'),
            everything: sharing('calendarSharing.everything'),
            busy: sharing('calendarSharing.busy'),
            nothing: sharing('calendarSharing.nothing'),
            help: {
              guests: sharing('calendarSharing.guestsHelp'),
              everything: sharing('calendarSharing.everythingHelp'),
              busy: sharing('calendarSharing.busyHelp'),
              nothing: sharing('calendarSharing.nothingHelp'),
            },
            saveFailed: sharing('calendarSharing.saveFailed'),
          }}
        />
        <p className="tcal-yours-line">{sharing('calendarSharing.alwaysShown')}</p>
      </div>
      <WorkingHoursEditor first={firstHours} />
      <TimeOffEditor now={now} />
    </section>
  )
}
