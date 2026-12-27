import { useState, type FormEvent, type ReactNode } from 'react'
import type { NessieEventDetail } from '@nessie/schemas'
import { AlertTriangle, Plus } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { userDisplayLabel } from '../../../lib/user-display-label'
import { Checkbox } from '../../primitives/Checkbox'
import { TabBar } from '../../primitives/TabBar'
import { Dialog } from '../../shared/Dialog'
import { Input, Select, Textarea } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'
import { RecipientBar } from '../../shared/RecipientBar'
import { BookableField, LinkFields, PersonSelect, PlaceField, RepeatFields, TravelFields } from './EventExtras'
import { fieldsOf, kindsFor, spanOf, withStart, type EventForm, type EventStart } from './event-form'
import { checkSentence, useCalendarWords } from './useCalendarWords'
import { useEventForm } from './useEventForm'
import './calendar.css'

/**
 * What an event may also have. Each is offered by name and opens when it is
 * wanted, or when the event has it already.
 */
const EXTRAS = ['links', 'bookables', 'travel', 'repeat', 'notes'] as const
type Extra = (typeof EXTRAS)[number]
const filled = (form: EventForm): Record<Extra, boolean> => ({
  links: Boolean(form.projectId || form.task || form.client), bookables: form.bookableIds.length > 0,
  travel: form.there.on || form.back.on, repeat: form.repeat.every !== 'never', notes: Boolean(form.notes),
})

/** What was saved, as whoever opened the dialog says it back. */
export type SavedEvent = { id: string; title: string; when: string }

/**
 * Add or change anything on a calendar kept in Nessie: what it is, when,
 * where and who, then whatever else it needs. What the plan would warn about
 * is said while the form is filled in, and never stops it being saved.
 */
export const EventDialog = ({ start, detail, onClose, onSaved }: {
  start?: EventStart | undefined
  detail?: NessieEventDetail | undefined
  onClose: () => void
  onSaved?: ((saved: SavedEvent) => void) | undefined
}) => {
  const { t } = useTranslation('calendarPlan')
  const { me, token } = useAuthSession()
  const words = useCalendarWords()
  const state = useEventForm({ teamId: me?.context.teamId ?? null, start, detail })
  const { form, set, personal, schedule, pending } = state
  const [opened, setOpened] = useState<readonly Extra[]>(() => EXTRAS.filter((extra) => filled(form)[extra]))
  const existing = detail?.event
  const ofShift = Boolean(existing?.shiftId)
  const fields = fieldsOf(form, personal, existing?.leg)
  const changeStart = (change: Partial<Pick<EventForm, 'startDay' | 'startTime'>>) =>
    set(fields.end ? withStart(form, change) : change)
  const roster = schedule?.people ?? []
  const named = form.everyone ? roster : roster.filter((person) => form.attendees.includes(person.userId))
  const offered = EXTRAS.filter((extra) => (extra === 'links' ? fields.links : extra === 'notes' ? !ofShift
    : extra === 'bookables' ? fields.bookables && (schedule?.bookables.length ?? 0) > 0 : fields[extra]))
  const open = offered.filter((extra) => opened.includes(extra) || filled(form)[extra])
  // Shifts are for the people who plan them, as the Shifts tab is.
  const kinds = kindsFor(false).filter((kind) => kind !== 'shift' || schedule?.canPlan || form.kind === 'shift')
  const mayDraft = !personal && !ofShift && (!existing || existing.draft === true)
  const part = { form, set, words }

  const save = async (as: 'draft' | 'published') => {
    const saved = await state.save(as)
    if (!saved) return
    const span = spanOf(form)
    onSaved?.({
      id: saved, title: form.title.trim(), when: span ? words.when(span.start, span.end, form.allDay) : '',
    })
    onClose()
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    // It also opens over a ticket, whose own form must not hear this one.
    event.stopPropagation()
    // Enter in an input must never publish a draft or notify the team.
    if (!pending) void save(mayDraft ? 'draft' : 'published')
  }

  // Whatever calendar the form names is one of the choices, also before the first event has made it.
  const calendars = [
    ...state.changeable.map((calendar) => ({ id: calendar.id, name: words.calendarName(calendar) })),
    ...(state.own ? [] : [{ id: 'mine', name: t('calendar.mine') }]),
    ...(schedule?.canPlan && !schedule.scheduleCalendarId ? [{ id: 'schedule', name: t('calendar.schedule') }] : []),
  ]

  const extras: Record<Extra, ReactNode> = {
    links: <LinkFields {...part} />,
    bookables: (
      <BookableField bookables={schedule?.bookables ?? []} chosen={form.bookableIds} id="cal-event-bookables" label={t('field.bookables')}
        onChange={(bookableIds) => set({ bookableIds })} />
    ),
    travel: <TravelFields {...part} people={named} schedule={schedule} />,
    repeat: <RepeatFields {...part} />,
    notes: (
      <FormField id="cal-event-notes" label={t('field.notes')}>
        <Textarea onChange={(event) => set({ notes: event.target.value })} rows={3} value={form.notes} />
      </FormField>
    ),
  }

  return (
    <Dialog
      dismissDisabled={pending}
      footer={(
        <div className="cal-form-actions">
          <button className="admin-button" disabled={pending} onClick={onClose} type="button">{t('cancel')}</button>
          {mayDraft ? (
            <button className="admin-button" disabled={pending} form="cal-event-form" type="submit">{t('save.draft')}</button>
          ) : null}
          <button className="admin-button admin-button-primary" disabled={pending} form="cal-event-form"
            onClick={mayDraft ? () => void save('published') : undefined} type={mayDraft ? 'button' : 'submit'}>
            {t(mayDraft ? 'save.publish' : existing ? 'save.save' : 'save.add')}
          </button>
        </div>
      )}
      onClose={onClose} open size="lg" title={t(existing ? `edit.${form.kind}` : `new.${form.kind}`)}
    >
      <form className="cal-form" id="cal-event-form" noValidate onSubmit={submit}>
        {existing ? null : (
          <TabBar ariaLabel={t('kind.label')} items={[...kinds, 'block' as const].map((kind) => ({ label: t(`kind.${kind}`), value: kind }))}
            menuLayer="modal" onChange={state.setKind} role="radiogroup" value={form.kind} />
        )}
        {ofShift ? null : <FormField error={state.problem === 'title' ? t('problem.title') : undefined} id="cal-event-title" label={t('field.title')} required>
          <Input autoComplete="off" autoFocus={!existing} onChange={(event) => set({ title: event.target.value })} placeholder={t(`example.${form.kind}`)}
            value={form.title} />
        </FormField>}
        <div className="cal-form-when">
          {fields.start ? <FormField error={state.problem === 'time' ? t('problem.time') : undefined} id="cal-event-start" label={t('field.start')} required>
            <span className="cal-form-moment">
              <Input onChange={(event) => changeStart({ startDay: event.target.value })} type="date" value={form.startDay} />
              {form.allDay ? null : <Input aria-label={t('field.startTime')} id="cal-event-start-time" onChange={(event) => changeStart({ startTime: event.target.value })}
                step={300} type="time" value={form.startTime} />}
            </span>
          </FormField> : null}
          {fields.end ? <FormField id="cal-event-end" label={t('field.end')} required
            error={!fields.start && state.problem === 'time' ? t('problem.time') : undefined}>
            <span className="cal-form-moment">
              <Input min={form.startDay} onChange={(event) => set({ endDay: event.target.value })} type="date" value={form.endDay} />
              {form.allDay ? null : <Input aria-label={t('field.endTime')} id="cal-event-end-time" onChange={(event) => set({ endTime: event.target.value })}
                step={300} type="time" value={form.endTime} />}
            </span>
          </FormField> : null}
        </div>
        {ofShift ? null : <Checkbox checked={form.allDay} label={t('allDay')} onChange={(allDay) => set({ allDay })} />}
        {fields.from ? (
          <div className="cal-form-pair">
            {fields.start ? <PlaceField id="cal-event-from" label={t('field.from')} location={form.fromLocation} placeId={form.fromPlaceId}
              onChange={({ placeId, location }) => set({ fromPlaceId: placeId, fromLocation: location })}
              places={schedule?.places ?? []} /> : null}
            {fields.end ? <PlaceField id="cal-event-to" label={t('field.to')} location={form.location} onChange={set} placeId={form.placeId}
              places={schedule?.places ?? []} /> : null}
            <FormField id="cal-event-km" label={t('field.distance')}>
              <Input inputMode="decimal" min={0} onChange={(event) => set({ distanceKm: event.target.value })} type="number" value={form.distanceKm} />
            </FormField>
          </div>
        ) : (
          <PlaceField id="cal-event-place" label={t('field.place')} location={form.location} onChange={set} placeId={form.placeId}
            places={schedule?.places ?? []} />
        )}
        {state.canKeepPlace ? (
          <Checkbox checked={state.keepPlace} label={t('place.keep')} onChange={state.setKeepPlace} />
        ) : null}

        {fields.people || (fields.lead && named.length > 0) ? (
          <fieldset className="cal-form-people">
            <legend>{t('field.people')}</legend>
            {fields.crew && (schedule?.crews.length ?? 0) > 0 ? (
              <FormField id="cal-event-crew" label={t('field.crew')}>
                <Select onChange={(event) => state.setCrew(event.target.value)} value={form.crewId}>
                  <option value="">{t('none')}</option>
                  {schedule?.crews.map((crew) => <option key={crew.id} value={crew.id}>{crew.name}</option>)}
                </Select>
              </FormField>
            ) : null}
            {!fields.people || form.everyone || !schedule ? null : (
              <RecipientBar
                agents={[]} label={t('field.who')} placeholder={t('field.addPerson')} token={token}
                onChange={(next) => set({ attendees: next.filter((entry) => entry.kind === 'user').map((entry) => entry.id) })}
                recipients={form.attendees.map((id) => ({ id, kind: 'user' as const }))}
                self={me ? { label: t('you'), userId: me.user.id } : null}
                users={roster.map((person) => ({
                  id: person.userId, displayName: userDisplayLabel(person.displayName),
                }))}
              />
            )}
            {form.kind === 'event' ? <Checkbox checked={form.everyone} label={t('field.everyone')} onChange={(everyone) => set({ everyone })} /> : null}
            <div className="cal-form-pair">
              {fields.lead && named.length > 0 ? (
                <PersonSelect id="cal-event-lead" label={t(fields.lead === 'leads' ? 'field.lead' : 'field.driver')} none={t('none')}
                  onChange={(leadUserId) => set({ leadUserId })} people={named} value={form.leadUserId} words={words} />
              ) : null}
              {fields.headcount ? (
                <>
                  <FormField help={t('field.headcountHelp')} id="cal-event-headcount" label={t('field.headcount')}>
                    <Input inputMode="numeric" min={1} onChange={(event) => set({ headcount: event.target.value })}
                      placeholder={form.attendees.length > 0 ? String(form.attendees.length) : undefined} type="number" value={form.headcount} />
                  </FormField>
                  <FormField id="cal-event-break" label={t('field.break')}>
                    <Input inputMode="numeric" min={0} onChange={(event) => set({ breakMinutes: event.target.value })} step={5} type="number" value={form.breakMinutes} />
                  </FormField>
                </>
              ) : null}
            </div>
            {fields.away ? <Checkbox checked={form.away} label={t('field.away')} onChange={(away) => set({ away })} /> : null}
          </fieldset>
        ) : null}

        {state.checks.length > 0 ? (
          <ul aria-label={t('check.label')} aria-live="polite" className="cal-checks">
            {state.checks.map((check, index) => (
              <li className="cal-check" key={`${check.kind}:${check.userId ?? check.bookableId ?? index}:${check.otherEventId ?? ''}`}>
                <AlertTriangle aria-hidden="true" size={13} strokeWidth={2} />
                <span>{checkSentence(check, {
                  words, people: roster, bookables: schedule?.bookables ?? [],
                  eventOf: (id) => schedule?.calendars.flatMap((calendar) => calendar.events)
                    .find((event) => event.id === id),
                })}</span>
              </li>
            ))}
          </ul>
        ) : null}

        {open.map((extra) => (
          <section aria-label={t(`extra.${extra}`)} className="cal-form-extra" key={extra}>
            {extra === 'notes' || extra === 'bookables' ? null : <h3 className="cal-form-title">{t(`extra.${extra}`)}</h3>}
            {extras[extra]}
          </section>
        ))}
        {open.length < offered.length ? (
          <div aria-label={t('extra.label')} className="cal-form-more" role="group">
            {offered.filter((extra) => !open.includes(extra)).map((extra) => (
              <button className="admin-button admin-button-compact" key={extra} onClick={() => setOpened([...opened, extra])} type="button">
                <Plus aria-hidden="true" size={13} strokeWidth={2} />{t(`extra.${extra}`)}
              </button>
            ))}
          </div>
        ) : null}

        {ofShift || calendars.length < 2 ? null : (
          <FormField help={personal ? t('calendar.mineHelp') : undefined} id="cal-event-calendar" label={t('field.calendar')}>
            <Select onChange={(event) => state.setCalendar(event.target.value)} value={form.calendarId}>
              {calendars.map((calendar) => <option key={calendar.id} value={calendar.id}>{calendar.name}</option>)}
            </Select>
          </FormField>
        )}
        {existing?.seriesId ? (
          <div className="cal-form-scope">
            <p>{t('scope.ask')}</p>
            <TabBar ariaLabel={t('scope.ask')} items={(['one', 'following', 'all'] as const).map((value) => ({ label: t(`scope.${value}`), value }))}
              menuLayer="modal" onChange={state.setScope} role="radiogroup" value={state.scope} />
          </div>
        ) : null}
        {state.problem && state.problem !== 'title' && state.problem !== 'time'
          ? <p className="cal-form-error" role="alert">{t(`problem.${state.problem}`)}</p> : null}
      </form>
    </Dialog>
  )
}
