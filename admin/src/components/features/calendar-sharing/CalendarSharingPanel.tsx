import { microsoftCapabilityIsGranted } from '@nessie/schemas/microsoft-capabilities'
import { useTranslation } from 'react-i18next'

import { Button } from '../../primitives/Button'
import { useCommsConnections } from '../../../facades/connections/hooks'
import { useConnectCalendar } from '../../../facades/team-calendar/hooks'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { CalendarVisibilityChoice } from './CalendarVisibilityChoice'

/**
 * Settings › Connected accounts › Email: what the person's team sees of their
 * connected calendar, beside the accounts that hold it, and the one step a
 * Microsoft account connected for mail needs before its calendar can be read.
 */
export const useCalendarSharing = () => {
  const { t } = useTranslation('settingsConnections')
  const openRoute = useOpenRoute()
  const connections = useCommsConnections()
  const calendar = useConnectCalendar()
  const microsoft = (connections.data?.connections ?? []).filter((connection) =>
    connection.provider === 'microsoft' && connection.status !== 'disconnected')
  const needsCalendar = microsoft.filter((connection) => !microsoftCapabilityIsGranted('calendar.read', connection.grantedScopes))
  // An account whose provider stopped letting Nessie read its calendar: the
  // remedy its owner's alert names (docs/standards/capability-health-alerts.md).
  const refused = (connections.data?.connections ?? []).filter((connection) =>
    (connection.provider === 'google' || connection.provider === 'microsoft')
    && connection.status !== 'disconnected' && connection.healthReason === 'calendar_not_allowed')
  // Agents change a Microsoft calendar's events only with this second, separate step.
  const readOnly = microsoft.filter((connection) => microsoftCapabilityIsGranted('calendar.read', connection.grantedScopes)
    && !microsoftCapabilityIsGranted('calendar.write', connection.grantedScopes))
  return { t, openRoute, calendar, connections, needsCalendar, refused, readOnly }
}

export const CalendarSharingPanel = () => {
  const { t, openRoute, calendar, needsCalendar, refused, readOnly } = useCalendarSharing()
  return (
    <section aria-labelledby="calendar-sharing-title" className="grid max-w-3xl gap-3 rounded-lg border border-[color:var(--line)] p-4">
      <div className="grid gap-1">
        <h2 className="text-base font-semibold text-[color:var(--tx)]" id="calendar-sharing-title">{t('calendarSharing.title')}</h2>
        <p className="text-sm text-[color:var(--tx2)]">{t('calendarSharing.description')}</p>
        {/* Where the choice shows: the team's calendar, with everyone's time side by side. */}
        <button
          className="justify-self-start text-sm font-medium text-[color:var(--accent)] underline-offset-2 hover:underline"
          data-calendar-doorway=""
          onClick={() => void openRoute('/calendar?tab=team')}
          type="button"
        >
          {t('calendarSharing.openTeamCalendar')}
        </button>
      </div>
      <CalendarVisibilityChoice
        labels={{
          ariaLabel: t('calendarSharing.title'),
          guests: t('calendarSharing.guests'),
          everything: t('calendarSharing.everything'),
          busy: t('calendarSharing.busy'),
          nothing: t('calendarSharing.nothing'),
          help: {
            guests: t('calendarSharing.guestsHelp'),
            everything: t('calendarSharing.everythingHelp'),
            busy: t('calendarSharing.busyHelp'),
            nothing: t('calendarSharing.nothingHelp'),
          },
          saveFailed: t('calendarSharing.saveFailed'),
        }}
      />
      {needsCalendar.map((connection) => (
        <div className="flex flex-wrap items-center gap-3 text-sm text-[color:var(--tx2)]" key={connection.id}>
          <span>{t('calendarSharing.microsoftNeedsCalendar', { account: connection.externalUserId })}</span>
          <Button
            disabled={calendar.isPending}
            onClick={() => void calendar.connect({ provider: 'microsoft', connectionId: connection.id })}
            variant="primary"
          >
            {t('calendarSharing.allowCalendar')}
          </Button>
        </div>
      ))}
      {refused.map((connection) => (
        <div className="flex flex-wrap items-center gap-3 text-sm text-[color:var(--tx2)]"
          data-calendar-refused={connection.id} key={connection.id}>
          <span>{t('calendarSharing.calendarRefused', { account: connection.externalUserId })}</span>
          <Button
            disabled={calendar.isPending}
            onClick={() => void calendar.connect({ provider: connection.provider === 'google' ? 'google' : 'microsoft',
              connectionId: connection.id })}
            variant="primary"
          >
            {t('calendarSharing.allowCalendar')}
          </Button>
        </div>
      ))}
      {readOnly.map((connection) => (
        <div className="flex flex-wrap items-center gap-3 text-sm text-[color:var(--tx2)]" key={connection.id}>
          <span>{t('calendarSharing.microsoftReadOnly', { account: connection.externalUserId })}</span>
          <Button
            disabled={calendar.isPending}
            onClick={() => void calendar.connect({ provider: 'microsoft', connectionId: connection.id, allowChanges: true })}
          >
            {t('calendarSharing.allowChanges')}
          </Button>
        </div>
      ))}
    </section>
  )
}
