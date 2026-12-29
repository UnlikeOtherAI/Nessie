import { useMemo, useState, type FormEvent } from 'react'
import {
  MEETING_MAX_GUESTS, MeetingCreateSchema, type MeetingAccess, type MeetingRefusal, type TeamCalendarRosterPerson,
} from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import {
  meetingRefusalOf, useMeetingAccess, useScheduleMeeting, useTeamGuestAddresses,
} from '../../../facades/team-calendar/meetings'
import { userDisplayLabel } from '../../../lib/user-display-label'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { Dialog } from '../../shared/Dialog'
import { Input, Textarea } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'
import { QueryState } from '../../shared/QueryState'
import { guestAddressesOf } from './calendar-address'
import { dayKey } from './days'

/** A local date and time as `<input type="datetime-local">` writes it. */
const localInputValue = (date: Date): string =>
  `${dayKey(date)}T${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`

const MeetingSetup = ({ reason }: { reason: NonNullable<MeetingAccess['refusal']> }) => {
  const { t } = useTranslation('teamCalendar')
  const openRoute = useOpenRoute()
  return (
    <div className="tcal-schedule-refusal" data-meeting-refusal={reason} role="alert">
      <p>{reason === 'no_provider' ? t('schedule.noProvider') : t(`schedule.refusal.${reason}`)}</p>
      {reason !== 'no_provider' ? (
        <button className="admin-button" onClick={() => void openRoute('/settings/accounts?tab=mail')} type="button">
          {t('schedule.openAccounts')}
        </button>
      ) : null}
    </div>
  )
}

/**
 * Schedule a meeting from the Calendar: one event on the organiser's own
 * calendar, with the guests invited by its provider. The teammates on screen
 * are filled in by the addresses the directory shows for them, and the
 * organiser reads the list before anything is sent. Nobody else's calendar is
 * written; each guest answers in their own.
 */
export const ScheduleMeetingDialog = ({ teamId, slot, people, guests, onClose, onCreated }: {
  teamId: string | null
  /** The time the meeting opens on. */
  slot: { start: Date; end: Date }
  /** The teammates to invite, other than the organiser. */
  people: readonly TeamCalendarRosterPerson[]
  /** Addresses to invite besides the teammates, such as a client. */
  guests?: readonly string[]
  onClose: () => void
  onCreated: (invited: number) => void
}) => {
  const { t } = useTranslation('teamCalendar')
  const { t: common } = useTranslation('common')
  const access = useMeetingAccess(teamId)
  const checking = access.isLoading || !access.isFetchedAfterMount
  const ready = !checking && !access.isError && access.data?.refusal === null
  const schedule = useScheduleMeeting()
  const invitable = useMemo(() => people.filter((person) => !person.self), [people])
  const { addresses, loading: loadingGuests } = useTeamGuestAddresses(teamId, ready && invitable.length > 0)
  const waiting = loadingGuests || schedule.isPending
  const [title, setTitle] = useState('')
  const [start, setStart] = useState(() => localInputValue(slot.start))
  const [end, setEnd] = useState(() => localInputValue(slot.end))
  const [location, setLocation] = useState('')
  // Null until the organiser edits the field: until then it follows the directory as it arrives.
  const [edited, setEdited] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [refusal, setRefusal] = useState<MeetingRefusal | null>(null)

  const filled = useMemo(() => [
    ...invitable.flatMap((person) => addresses.get(person.userId) ?? []),
    ...(guests ?? []),
  ].join(', '), [addresses, guests, invitable])
  const guestText = edited ?? filled
  // A teammate the directory gives no address for is named, so the organiser can add one.
  const unaddressed = invitable.filter((person) => !addresses.has(person.userId))

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!ready || waiting) return
    setRefusal(null)
    const from = new Date(start)
    const until = new Date(end)
    const parsed = MeetingCreateSchema.safeParse({
      title,
      start: Number.isNaN(from.getTime()) ? '' : from.toISOString(),
      end: Number.isNaN(until.getTime()) ? '' : until.toISOString(),
      guests: guestAddressesOf(guestText),
      ...(location.trim() ? { location } : {}),
    })
    if (!parsed.success) {
      const field = parsed.error.issues[0]?.path[0]
      setError(t(field === 'title' ? 'schedule.titleRequired'
        : field === 'guests' ? 'schedule.guestsInvalid' : 'schedule.timeInvalid', { max: MEETING_MAX_GUESTS }))
      return
    }
    setError(null)
    try {
      const created = await schedule.mutateAsync(parsed.data)
      onCreated(created.invited)
    } catch (failure) {
      const reason = meetingRefusalOf(failure)
      setRefusal(reason)
      if (!reason) setError(t('schedule.failed'))
    }
  }

  return (
    <Dialog
      dismissDisabled={schedule.isPending}
      footer={(
        <div className="tcal-dialog-actions">
          <button className="admin-button" disabled={schedule.isPending} onClick={onClose} type="button">{t('schedule.cancel')}</button>
          {ready ? (
            <button className="admin-button admin-button-primary" disabled={waiting}
              form="tcal-schedule-form" type="submit">
              {t('schedule.create')}
            </button>
          ) : null}
        </div>
      )}
      onClose={onClose}
      open
      size="lg"
      title={t('schedule.title')}
    >
      {!ready ? (
        <QueryState errorLabel={t('schedule.accessFailed')} loadingLabel={t('schedule.title')}
          query={{ isLoading: checking, isError: access.isError, refetch: access.refetch }}>
          {() => access.data?.refusal ? <MeetingSetup reason={access.data.refusal} /> : null}
        </QueryState>
      ) : (
        <form className="tcal-schedule-form" id="tcal-schedule-form" noValidate onSubmit={(event) => void submit(event)}>
          <FormField id="tcal-schedule-title" label={t('schedule.what')} required>
            <Input autoComplete="off" disabled={schedule.isPending} onChange={(event) => setTitle(event.target.value)} value={title} />
          </FormField>
          <div className="tcal-schedule-when">
            <FormField id="tcal-schedule-start" label={t('schedule.start')} required>
              <Input disabled={schedule.isPending}
                onChange={(event) => setStart(event.target.value)} type="datetime-local" value={start} />
            </FormField>
            <FormField id="tcal-schedule-end" label={t('schedule.end')} required>
              <Input disabled={schedule.isPending} min={start}
                onChange={(event) => setEnd(event.target.value)} type="datetime-local" value={end} />
            </FormField>
          </div>
          <FormField help={t('schedule.guestsHelp')} id="tcal-schedule-guests" label={t('schedule.guests')}>
            <Textarea disabled={waiting} onChange={(event) => setEdited(event.target.value)}
              rows={3} value={guestText} />
          </FormField>
          {loadingGuests ? (
            <p className="tcal-schedule-note" role="status">{common('loading')}</p>
          ) : unaddressed.length > 0 && edited === null ? (
            <p className="tcal-schedule-note">
              {t('schedule.noAddress', {
                names: unaddressed.map((person) => userDisplayLabel(person.displayName)).join(', '),
              })}
            </p>
          ) : null}
          <FormField id="tcal-schedule-location" label={t('schedule.where')}>
            <Input autoComplete="off" disabled={schedule.isPending} onChange={(event) => setLocation(event.target.value)} value={location} />
          </FormField>
          {refusal ? <MeetingSetup reason={refusal} /> : <p className="tcal-schedule-note">{t('schedule.howItWorks')}</p>}
          {error ? <p className="tcal-schedule-note tcal-error" role="alert">{error}</p> : null}
        </form>
      )}
    </Dialog>
  )
}
