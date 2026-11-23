import { useState, type FormEvent } from 'react'
import {
  NessieEventWriteSchema, type NessieCalendar, type NessieCalendarEvent, type TeamCalendarRosterPerson,
} from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { useNessieCalendarActions } from '../../../facades/team-calendar/nessie-calendars'
import { userDisplayLabel } from '../../../lib/user-display-label'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { Checkbox } from '../../primitives/Checkbox'
import { RecipientBar } from '../../shared/RecipientBar'
import { Dialog } from '../../shared/Dialog'
import { Input, Select, Textarea } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'
import { addDays, dayKey, dayOfKey } from './days'

const pad = (value: number) => String(value).padStart(2, '0')
/** A local date and time as `<input type="datetime-local">` writes it. */
const localInputValue = (date: Date): string => `${dayKey(date)}T${pad(date.getHours())}:${pad(date.getMinutes())}`

export type NessieEventDraft = {
  /** The calendar the dialog opens on. */
  calendarId: string
  /** The event being changed; absent for a new one. */
  event?: NessieCalendarEvent
  /** When a new event starts and ends. */
  start: Date
  end: Date
}

/**
 * Add or change an event on a calendar kept in Nessie
 * (docs/standards/nessie-calendars.md): the calendar, when, where, and the
 * people it takes time from. Nothing is sent to anybody. A person's own
 * calendar names nobody: its events are that person's time.
 */
export const NessieEventDialog = ({ calendars, draft, people, calendarName, onClose }: {
  /** The calendars the reader may add to. */
  calendars: readonly NessieCalendar[]
  draft: NessieEventDraft
  /** The team, for the people an event names. */
  people: readonly TeamCalendarRosterPerson[]
  calendarName: (calendar: NessieCalendar) => string
  onClose: () => void
}) => {
  const { t } = useTranslation('teamCalendar')
  const { token } = useAuthSession()
  const { saveEvent, removeEvent } = useNessieCalendarActions()
  const existing = draft.event
  const [calendarId, setCalendarId] = useState(draft.calendarId)
  const [title, setTitle] = useState(existing?.title ?? '')
  const [allDay, setAllDay] = useState(existing?.allDay ?? false)
  const [start, setStart] = useState(() => localInputValue(existing ? new Date(existing.start) : draft.start))
  const [end, setEnd] = useState(() => localInputValue(existing ? new Date(existing.end) : draft.end))
  const [location, setLocation] = useState(existing?.location ?? '')
  const [notes, setNotes] = useState(existing?.notes ?? '')
  const [everyone, setEveryone] = useState(existing?.everyone ?? false)
  const [attendees, setAttendees] = useState<readonly string[]>(existing?.attendees ?? [])
  const [away, setAway] = useState(existing?.away ?? false)
  const [error, setError] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)

  const calendar = calendars.find((candidate) => candidate.id === calendarId) ?? calendars[0]
  const personal = calendar?.kind === 'person'
  const busy = saveEvent.isPending || removeEvent.isPending

  // An all-day event runs from local midnight to the midnight after its last day.
  const instants = (): { start: string; end: string } | null => {
    if (allDay) {
      const first = dayOfKey(start.slice(0, 10))
      const last = dayOfKey(end.slice(0, 10))
      return first && last ? { start: first.toISOString(), end: addDays(last, 1).toISOString() } : null
    }
    const from = new Date(start)
    const until = new Date(end)
    return Number.isNaN(from.getTime()) || Number.isNaN(until.getTime())
      ? null : { start: from.toISOString(), end: until.toISOString() }
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!calendar) return
    const when = instants()
    const parsed = NessieEventWriteSchema.safeParse({
      title, start: when?.start ?? '', end: when?.end ?? '', allDay,
      ...(location.trim() ? { location } : {}), ...(notes.trim() ? { notes } : {}),
      away: personal ? false : away, everyone: personal ? false : everyone,
      attendees: personal || everyone ? [] : attendees,
    })
    if (!parsed.success) {
      setError(t(parsed.error.issues[0]?.path[0] === 'title' ? 'nessie.event.titleRequired' : 'nessie.event.timeInvalid'))
      return
    }
    setError(null)
    try {
      await saveEvent.mutateAsync({ calendarId: calendar.id, eventId: existing?.id, event: parsed.data })
      onClose()
    } catch {
      setError(t('nessie.failed'))
    }
  }
  const remove = async () => {
    if (!existing) return
    try {
      await removeEvent.mutateAsync(existing.id)
      onClose()
    } catch {
      setError(t('nessie.failed'))
    }
  }
  // The team as the "To" field's address book: the same field a new message uses.
  const addressBook = people.map((person) => ({ id: person.userId, displayName: userDisplayLabel(person.displayName) }))
  const self = people.find((person) => person.self)

  return (
    <Dialog
      dismissDisabled={busy}
      footer={(
        <div className="tcal-dialog-actions">
          {existing && !asking ? (
            <button className="admin-button tcal-dialog-remove" disabled={busy} onClick={() => setAsking(true)} type="button">
              {t('nessie.event.remove')}
            </button>
          ) : null}
          {asking ? (
            <span className="tcal-dialog-ask" role="group">
              <span>{t('nessie.event.removeAsk')}</span>
              <button className="admin-button" disabled={busy} onClick={() => setAsking(false)} type="button">
                {t('nessie.cancel')}
              </button>
              <button className="admin-button admin-button-danger" disabled={busy} onClick={() => void remove()} type="button">
                {t('nessie.remove')}
              </button>
            </span>
          ) : (
            <>
              <button className="admin-button" disabled={busy} onClick={onClose} type="button">{t('nessie.cancel')}</button>
              <button className="admin-button admin-button-primary" disabled={busy} form="tcal-event-form" type="submit">
                {t('nessie.event.save')}
              </button>
            </>
          )}
        </div>
      )}
      onClose={onClose}
      open
      size="lg"
      title={t(existing ? 'nessie.event.edit' : 'nessie.event.new')}
    >
      <form className="tcal-schedule-form" id="tcal-event-form" noValidate onSubmit={(event) => void submit(event)}>
        <FormField id="tcal-event-calendar" label={t('nessie.event.calendar')}>
          {/* An event stays on the calendar it was added to. */}
          <Select disabled={Boolean(existing)} onChange={(event) => setCalendarId(event.target.value)} value={calendar?.id ?? ''}>
            {calendars.map((option) => <option key={option.id} value={option.id}>{calendarName(option)}</option>)}
          </Select>
        </FormField>
        <FormField id="tcal-event-title" label={t('nessie.event.title')} required>
          <Input autoComplete="off" onChange={(event) => setTitle(event.target.value)} value={title} />
        </FormField>
        <Checkbox checked={allDay} label={t('nessie.event.allDay')} onChange={setAllDay} />
        <div className="tcal-schedule-when">
          <FormField id="tcal-event-start" label={t('nessie.event.start')} required>
            <Input
              onChange={(event) => setStart(allDay ? `${event.target.value}T00:00` : event.target.value)}
              type={allDay ? 'date' : 'datetime-local'}
              value={allDay ? start.slice(0, 10) : start}
            />
          </FormField>
          <FormField id="tcal-event-end" label={t('nessie.event.end')} required>
            <Input
              min={allDay ? start.slice(0, 10) : start}
              onChange={(event) => setEnd(allDay ? `${event.target.value}T00:00` : event.target.value)}
              type={allDay ? 'date' : 'datetime-local'}
              value={allDay ? end.slice(0, 10) : end}
            />
          </FormField>
        </div>
        <FormField id="tcal-event-place" label={t('nessie.event.place')}>
          <Input autoComplete="off" onChange={(event) => setLocation(event.target.value)} value={location} />
        </FormField>
        {personal ? null : (
          <fieldset className="tcal-event-people">
            <legend>{t('nessie.event.people')}</legend>
            <p className="tcal-schedule-note">{t('nessie.event.peopleHelp')}</p>
            <Checkbox checked={everyone} label={t('nessie.event.everyone')} onChange={setEveryone} />
            {everyone ? null : (
              <RecipientBar
                agents={[]}
                label={t('nessie.event.to')}
                onChange={(next) => setAttendees(next.filter((entry) => entry.kind === 'user').map((entry) => entry.id))}
                placeholder={t('nessie.event.addPerson')}
                recipients={attendees.map((id) => ({ id, kind: 'user' as const }))}
                self={self ? { label: t('you'), userId: self.userId } : null}
                token={token}
                users={addressBook}
              />
            )}
            <Checkbox checked={away} label={t('nessie.event.away')} onChange={setAway} />
          </fieldset>
        )}
        <FormField id="tcal-event-notes" label={t('nessie.event.notes')}>
          <Textarea onChange={(event) => setNotes(event.target.value)} rows={3} value={notes} />
        </FormField>
        {error ? <p className="tcal-schedule-note tcal-error" role="alert">{error}</p> : null}
      </form>
    </Dialog>
  )
}
