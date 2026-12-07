import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ConnectedMailCalendarInvite } from '@nessie/schemas'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { type MailAddress, useRespondMailCalendarRsvp } from '../../../facades/mail/hooks'
import { Icon } from '../../primitives/icons'

type CalendarResponseChoice = 'accept' | 'decline' | 'tentative'

export const MailCalendarInviteCard = ({
  address,
  invite,
  messageId,
  threadId,
}: {
  address: MailAddress
  invite: ConnectedMailCalendarInvite
  messageId: string
  threadId: string
}) => {
  const { t, i18n } = useTranslation('mailConnections')
  const respond = useRespondMailCalendarRsvp()
  const [conflicts, setConflicts] = useState<Array<{ end: string; start: string; title: string }>>([])
  const [lastDispatched, setLastDispatched] = useState<string | null>(null)
  const [selectedChoice, setSelectedChoice] = useState<CalendarResponseChoice | null>(() => {
    if (invite.status === 'accepted') return 'accept'
    if (invite.status === 'tentative') return 'tentative'
    if (invite.status === 'declined') return 'decline'
    return null
  })

  const formatDateRange = () => {
    const start = new Date(invite.startsAt)
    if (Number.isNaN(start.getTime())) return invite.startsAt
    const fmt = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' })
    if (!invite.endsAt) return fmt.format(start)
    const end = new Date(invite.endsAt)
    if (Number.isNaN(end.getTime())) return fmt.format(start)
    return `${fmt.format(start)} – ${new Intl.DateTimeFormat(i18n.language, { timeStyle: 'short' }).format(end)}`
  }

  const handleRsvp = (response: CalendarResponseChoice) => {
    respond.mutate(
      {
        address,
        body: {
          inviteUid: invite.uid,
          messageId,
          response,
        },
        threadId,
      },
      {
        onSuccess: (result) => {
          setSelectedChoice(response)
          setConflicts(result.conflicts ?? [])
          setLastDispatched(result.dispatchedVia)
        },
      },
    )
  }

  return (
    <div
      className="my-3 rounded-xl border border-[color:var(--sep)] bg-[color:var(--panel)] p-3.5"
      data-testid="mail-calendar-invite"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.05em] text-[color:var(--tx3)]">
            <Icon name="calendar" size="xs" />
            <span>{t('calendar.inviteLabel')}</span>
          </div>
          <p className="mt-1 text-sm font-semibold text-[color:var(--tx)]">{invite.summary}</p>
          <p className="mt-0.5 text-xs text-[color:var(--tx2)]">{formatDateRange()}</p>
          {invite.location ? (
            <p className="mt-0.5 text-xs text-[color:var(--tx3)]">
              {t('calendar.location', { location: invite.location })}
            </p>
          ) : null}
          {invite.organizer ? (
            <p className="mt-0.5 text-xs text-[color:var(--tx3)]">
              {t('calendar.organizer', { organizer: invite.organizer })}
            </p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(['accept', 'tentative', 'decline'] as const).map((choice) => {
            const active = selectedChoice === choice
            return (
              <button
                aria-pressed={active}
                className={`admin-button admin-button-compact text-xs ${
                  active ? 'admin-button-primary' : 'admin-button-secondary'
                }`}
                disabled={respond.isPending}
                key={choice}
                onClick={() => handleRsvp(choice)}
                type="button"
              >
                {t(`calendar.rsvp.${choice}`)}
              </button>
            )
          })}
        </div>
      </div>

      {respond.isError ? (
        <p className="mt-2 text-xs text-[color:var(--danger-text)]">
          {formErrorMessage(respond.error, t('calendar.rsvpFailed'))}
        </p>
      ) : null}

      {lastDispatched ? (
        <p className="mt-2 text-xs text-[color:var(--tx3)]">
          {t('calendar.rsvpSent', { via: lastDispatched })}
        </p>
      ) : null}

      {conflicts.length > 0 ? (
        <div className="mt-2 rounded-lg border border-[var(--warning-border)] bg-[var(--warning-soft)] p-2.5 text-xs text-[color:var(--warning-text)]">
          <p className="font-semibold">{t('calendar.conflictsHeading', { count: conflicts.length })}</p>
          <ul className="mt-1 list-disc pl-4">
            {conflicts.map((conflict, index) => (
              <li key={`${conflict.title}:${conflict.start}:${index}`}>
                {conflict.title} ({new Intl.DateTimeFormat(i18n.language, { timeStyle: 'short' }).format(new Date(conflict.start))})
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  )
}
