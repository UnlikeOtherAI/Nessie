import { microsoftCapabilityIsGranted } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { useCommsConnections } from '../../../facades/connections/hooks'
import { useConnectCalendar } from '../../../facades/team-calendar/hooks'
import { CalendarVisibilityChoice } from './CalendarVisibilityChoice'

/**
 * Settings › Connected accounts › Email: what the person's team sees of their
 * connected calendar, beside the accounts that hold it, and the one step a
 * Microsoft account connected for mail needs before its calendar can be read.
 */
export const CalendarSharingPanel = () => {
  const { t } = useTranslation('settingsConnections')
  const connections = useCommsConnections()
  const calendar = useConnectCalendar()
  const needsCalendar = (connections.data?.connections ?? []).filter((connection) =>
    connection.provider === 'microsoft' && connection.status !== 'disconnected'
    && !microsoftCapabilityIsGranted('calendar.read', connection.grantedScopes))
  return (
    <section aria-labelledby="calendar-sharing-title" className="grid max-w-3xl gap-3 rounded-lg border border-[color:var(--line)] p-4">
      <div className="grid gap-1">
        <h2 className="text-base font-semibold text-[color:var(--tx)]" id="calendar-sharing-title">{t('calendarSharing.title')}</h2>
        <p className="text-sm text-[color:var(--tx2)]">{t('calendarSharing.description')}</p>
      </div>
      <CalendarVisibilityChoice
        labels={{
          ariaLabel: t('calendarSharing.title'),
          everything: t('calendarSharing.everything'),
          busy: t('calendarSharing.busy'),
          nothing: t('calendarSharing.nothing'),
          help: {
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
          <button
            className="admin-button admin-button-primary"
            disabled={calendar.isPending}
            onClick={() => void calendar.connect({ provider: 'microsoft', connectionId: connection.id })}
            type="button"
          >
            {t('calendarSharing.allowCalendar')}
          </button>
        </div>
      ))}
    </section>
  )
}
