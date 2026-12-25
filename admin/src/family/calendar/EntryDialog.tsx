import { useRef, useState, type FormEvent } from 'react'
import type { NessieCalendar, NessieCalendarEvent, TeamCalendarRosterPerson } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { Icon } from '../../components/primitives/icons'
import { Disclosure } from '../../components/shared/Disclosure'
import { Input, Textarea } from '../../components/shared/FormControls'
import { FormField } from '../../components/shared/FormField'
import { UserAvatar } from '../../components/shared/UserAvatar'
import { addDays, dayKey } from '../../components/features/team-calendar/days'
import { useNessieCalendarActions } from '../../facades/team-calendar/nessie-calendars'
import { claimError } from '../../lib/claimed-errors'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { FamilyButton, FamilyFormDialog } from '../shell'
import {
  emptyEntryDraft, entryDraftOf, entryWriteOf, familyPeopleOf, hourAfter, nextHour, type EntryDraft,
  type EntryProblem,
} from './week'
import { firstName } from './WhoseWeek'

/** What the dialog is open on: a new entry for a day, or one that is there. */
export type EntryTarget =
  /** `person`: whose week the page was showing, so the entry starts as theirs. */
  | { kind: 'new'; day: string; person?: string | null }
  | { kind: 'existing'; calendar: NessieCalendar; event: NessieCalendarEvent }

const PROBLEM_COPY = {
  day: 'entry.dayRequired', lastDay: 'entry.lastDayInvalid', time: 'entry.timeInvalid', title: 'entry.titleRequired',
} as const

/**
 * An entry of the family's calendar, in the order a person says it: what,
 * when, who, where. It is the whole day until "Add a time" shows a start and
 * an end an hour later. Who is never filled in silently: unless the page was
 * showing one person's week, the faces wait for a press. A child's own entry
 * is theirs, and the form names who can see it. A last day and a note sit
 * under More. The calendar is the team's own, kept in Nessie
 * (docs/standards/nessie-calendars.md): the first entry makes it when the
 * family has none. An entry the reader may not change is shown with its
 * fields closed.
 */
export const EntryDialog = ({ child, familyCalendar, familyName, onClose, onSaved, people, selfId, target }: {
  /** A child's form: the entry is theirs, and nobody else is chosen. */
  child: boolean
  /** The calendar a new entry goes on; null until the family has one. */
  familyCalendar: NessieCalendar | null
  familyName: string
  onClose: () => void
  /** The entry as the calendar now holds it; `added` when it was not there before. */
  onSaved: (event: NessieCalendarEvent, added: boolean) => void
  people: readonly TeamCalendarRosterPerson[]
  /** The reader: a child's new entry is theirs. */
  selfId: string | null
  target: EntryTarget
}) => {
  const { t, i18n } = useTranslation('family-calendar')
  const { token } = useAuthSession()
  const { createCalendar, removeEvent, saveEvent } = useNessieCalendarActions()
  const existing = target.kind === 'existing' ? target : null
  const readOnly = existing ? !existing.calendar.canChange : false
  const personal = existing?.calendar.kind === 'person'
  const [draft, setDraft] = useState<EntryDraft>(() => (target.kind === 'existing'
    ? entryDraftOf(target.event) : emptyEntryDraft(target.day, child ? selfId : target.person ?? null)))
  const [problem, setProblem] = useState<EntryProblem | 'failed' | null>(null)
  const [asking, setAsking] = useState(false)
  const [more, setMore] = useState(() => Boolean(draft.lastDay || draft.notes))
  const what = useRef<HTMLInputElement>(null)
  const busy = createCalendar.isPending || saveEvent.isPending || removeEvent.isPending
  const colours = familyPeopleOf(people)
  const [now] = useState(() => new Date())
  const todayKey = dayKey(now)
  const tomorrowKey = dayKey(addDays(now, 1))
  const set = (change: Partial<EntryDraft>) => {
    setDraft((current) => ({ ...current, ...change }))
    // The faces were what the form waited for: an answer clears the reminder.
    if (change.whoChosen) setProblem((current) => (current === 'who' ? null : current))
  }
  const toggle = (userId: string) => {
    const next = draft.people.includes(userId) ? draft.people.filter((id) => id !== userId) : [...draft.people, userId]
    // With the last face let go nobody is chosen again: that is not "everyone".
    set({ people: next, whoChosen: next.length > 0 })
  }
  const setStart = (start: string) => {
    if (!start) { set({ end: '', start: '' }); return }
    // The end follows the start while it is still the hour the form offered.
    const follows = !draft.end || draft.end === hourAfter(draft.start)
    set({ start, ...(follows ? { end: hourAfter(start) } : {}) })
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (readOnly) return
    const write = entryWriteOf(personal ? { ...draft, people: [], whoChosen: true } : draft)
    if ('problem' in write) { setProblem(write.problem); return }
    setProblem(null)
    try {
      // A person's own calendar names nobody: its entries are that person's time.
      const entry = personal ? { ...write.event, everyone: false } : write.event
      const calendarId = existing?.calendar.id ?? familyCalendar?.id
        ?? (await createCalendar.mutateAsync({ kind: 'team', name: familyName })).id
      onSaved(await saveEvent.mutateAsync({ calendarId, event: entry, eventId: existing?.event.id }), !existing)
    } catch (failure) {
      claimError(failure)
      setProblem('failed')
    }
  }
  const remove = async () => {
    if (!existing) return
    try {
      await removeEvent.mutateAsync(existing.event.id)
      onClose()
    } catch (failure) {
      claimError(failure)
      setProblem('failed')
    }
  }
  const error = problem === 'failed' ? t('entry.failed')
    : problem && problem !== 'who' ? t(PROBLEM_COPY[problem]) : null
  const others = people.filter((person) => !person.self).map((person) => firstName(person.displayName))
  const audience = child && !personal && others.length > 0
    ? t('entry.audience', {
      names: new Intl.ListFormat(i18n.language, { style: 'long', type: 'conjunction' }).format(others),
    }) : null

  return (
    <FamilyFormDialog
      cancelLabel={readOnly ? t('entry.close') : t('entry.cancel')}
      error={error ? <p className="family-error" role="alert">{error}</p> : null}
      formClassName="fcal-add-form"
      formId="fcal-entry-form"
      hideSubmit={readOnly}
      initialFocusRef={existing ? undefined : what}
      onClose={onClose}
      onSubmit={(event) => void submit(event)}
      open
      pending={busy}
      submitLabel={existing ? t('entry.save') : t('entry.add')}
      submitTestId="fcal-entry-save"
      title={readOnly ? draft.title : existing ? t('entry.editTitle') : t('entry.newTitle')}
    >
      <fieldset className="fcal-entry-fields" disabled={readOnly || busy}>
        <FormField id="fcal-entry-what" label={t('entry.what')} required>
          <Input autoComplete="off" maxLength={500} onChange={(event) => set({ title: event.target.value })}
            placeholder={t('entry.whatPlaceholder')} ref={what} value={draft.title} />
        </FormField>

        <div aria-label={t('entry.when')} className="fcal-field" role="group">
          <span className="fcal-field-label">{t('entry.when')}</span>
          <div className="fcal-when-days">
            <button aria-pressed={draft.day === todayKey} className="fcal-chip" data-testid="fcal-when-today"
              onClick={() => set({ day: todayKey })} type="button">{t('today')}</button>
            <button aria-pressed={draft.day === tomorrowKey} className="fcal-chip" data-testid="fcal-when-tomorrow"
              onClick={() => set({ day: tomorrowKey })} type="button">{t('tomorrow')}</button>
            <Input aria-label={t('entry.day')} className="fcal-when-day" data-testid="fcal-entry-day"
              onChange={(event) => set({ day: event.target.value })} type="date" value={draft.day} />
          </div>
          {draft.start ? (
            <div className="fcal-when-times">
              <FormField id="fcal-entry-start" label={t('entry.from')}>
                <Input onChange={(event) => setStart(event.target.value)} type="time" value={draft.start} />
              </FormField>
              <FormField id="fcal-entry-end" label={t('entry.until')}>
                <Input onChange={(event) => set({ end: event.target.value })} type="time" value={draft.end} />
              </FormField>
              <button className="family-link-button fcal-whole-day" data-testid="fcal-whole-day"
                onClick={() => setStart('')} type="button">{t('entry.wholeDay')}</button>
            </div>
          ) : (
            <div className="fcal-when-allday">
              <span>{t('allDay')}</span>
              <FamilyButton data-testid="fcal-add-time" onClick={() => setStart(nextHour(new Date()))} tone="quiet">
                {t('entry.addTime')}
              </FamilyButton>
            </div>
          )}
        </div>

        {personal || child ? null : (
          <div aria-label={t('entry.who')} className="fcal-field" data-invalid={problem === 'who' ? '' : undefined}
            role="group">
            <span className="fcal-field-label">{t('entry.who')}</span>
            <div className="fcal-who-choices">
              <button aria-pressed={draft.whoChosen && draft.people.length === 0} className="fcal-who-choice"
                data-everyone="" data-person-colour="family" data-testid="fcal-who-everyone"
                onClick={() => set({ people: [], whoChosen: true })} type="button">
                <Icon name="users" size="lg" />
                {t('entry.everyone')}
              </button>
              {people.map((person) => (
                <button aria-pressed={draft.people.includes(person.userId)} className="fcal-who-choice"
                  data-person-colour={colours.get(person.userId)?.colour} data-testid="fcal-who-person"
                  key={person.userId}
                  onClick={() => toggle(person.userId)} type="button">
                  <UserAvatar displayName={person.displayName} size={28} token={token} userId={person.userId} />
                  {person.self ? t('people.you') : firstName(person.displayName)}
                </button>
              ))}
            </div>
            {problem === 'who' ? (
              <p className="family-error" data-testid="fcal-who-required" role="alert">{t('entry.whoRequired')}</p>
            ) : null}
          </div>
        )}

        <FormField id="fcal-entry-where" label={t('entry.where')}>
          <Input autoComplete="off" maxLength={500} onChange={(event) => set({ location: event.target.value })}
            value={draft.location} />
        </FormField>

        <Disclosure data-testid="fcal-entry-more" label={t('entry.more')} onOpenChange={setMore} open={more}>
          <FormField help={t('entry.lastDayHelp')} id="fcal-entry-last-day" label={t('entry.lastDay')}>
            <Input min={draft.day} onChange={(event) => set({ lastDay: event.target.value })} type="date"
              value={draft.lastDay} />
          </FormField>
          <FormField id="fcal-entry-note" label={t('entry.note')}>
            <Textarea maxLength={20_000} onChange={(event) => set({ notes: event.target.value })} rows={2}
              value={draft.notes} />
          </FormField>
        </Disclosure>
      </fieldset>
      {audience && !readOnly ? (
        <p className="fcal-audience" data-testid="fcal-audience">
          {existing ? audience : `${t('entry.yours')} ${audience}`}
        </p>
      ) : null}
      {existing && !readOnly ? (
        asking ? (
          <div className="fcal-remove-ask" role="group">
            <span>{t('entry.removeAsk')}</span>
            <FamilyButton disabled={busy} onClick={() => setAsking(false)} tone="quiet">{t('entry.keep')}</FamilyButton>
            <FamilyButton data-testid="fcal-entry-remove-confirm" disabled={busy} onClick={() => void remove()}>
              {t('entry.remove')}
            </FamilyButton>
          </div>
        ) : (
          <button className="family-link-button fcal-remove" data-testid="fcal-entry-remove" disabled={busy}
            onClick={() => setAsking(true)} type="button">
            {t('entry.remove')}
          </button>
        )
      ) : null}
      {readOnly ? <p className="family-muted">{t('entry.readOnly')}</p> : null}
    </FamilyFormDialog>
  )
}
