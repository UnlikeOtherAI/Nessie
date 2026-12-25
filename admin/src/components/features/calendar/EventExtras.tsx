import { WORKING_DAYS, type CalendarBookable, type CalendarPlace, type CalendarSchedule } from '@nessie/schemas'
import { X } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { useProjects } from '../../../facades/projects/hooks'
import { Checkbox } from '../../primitives/Checkbox'
import { Input, Select } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'
import { TicketSearchPicker } from '../projects/kanban/TicketSearchPicker'
import { addDays, localDate } from '../team-calendar/days'
import { CustomerField } from './CustomerField'
import type { EventForm, RepeatForm, TravelForm } from './event-form'
import type { Teammate } from './PeopleFaces'
import type { CalendarWords } from './useCalendarWords'

export type FormPart = { form: EventForm; set: (change: Partial<EventForm>) => void; words: CalendarWords }

/** A place the team keeps, or words for anywhere else. */
export const PlaceField = ({ id, label, places, placeId, location, onChange }: {
  id: string; label: string; places: readonly CalendarPlace[]; placeId: string; location: string
  onChange: (change: { placeId: string; location: string }) => void
}) => {
  const { t } = useTranslation('calendarPlan')
  const known = places.find((place) => place.id === placeId)
  return (
    <FormField help={known?.address || undefined} id={id} label={label}>
      {places.length > 0 ? (
        <Select onChange={(event) => onChange({ placeId: event.target.value, location: event.target.value ? '' : location })} value={placeId}>
          <option value="">{t('place.elsewhere')}</option>
          {places.map((place) => <option key={place.id} value={place.id}>{place.name}</option>)}
        </Select>
      ) : null}
      {placeId ? null : (
        <Input aria-label={label} autoComplete="off" id={places.length > 0 ? `${id}-written` : id}
          onChange={(event) => onChange({ placeId: '', location: event.target.value })}
          placeholder={t('place.write')} value={location} />
      )}
    </FormField>
  )
}

/** What the time is for: a project, a ticket and a customer, each opening its own page from the event. */
export const LinkFields = ({ form, set }: FormPart) => {
  const { t } = useTranslation('calendarPlan')
  const projects = useProjects()
  const open = (projects.data ?? []).filter((project) => !project.archivedAt || project.id === form.projectId)
  return (
    <div className="cal-form-pair">
      <FormField id="cal-event-project" label={t('field.project')}>
        <Select onChange={(event) => set({ projectId: event.target.value })} value={form.projectId}>
          <option value="">{t('none')}</option>
          {open.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
        </Select>
      </FormField>
      <FormField id="cal-event-ticket" label={t('field.ticket')}>
        <TicketSearchPicker emptyLabel={t('ticket.none')} id="cal-event-ticket" label={t('field.ticket')} noneLabel={t('none')}
          onPick={(ticket) => set({
            task: ticket ? { id: ticket.id, title: ticket.title ?? t('untitled') } : null,
            ...(ticket?.projectId ? { projectId: ticket.projectId } : {}),
            ...(ticket?.title && !form.title.trim() ? { title: ticket.title } : {}),
          })}
          search={{}}>
          {form.task?.title ?? t('ticket.find')}
        </TicketSearchPicker>
      </FormField>
      <FormField id="cal-event-customer" label={t('field.customer')}>
        <CustomerField id="cal-event-customer" onChange={(client) => set({ client })} value={form.client} />
      </FormField>
    </div>
  )
}

/**
 * Vehicles, rooms and equipment to take: one of each at a time is all there
 * is, so a taken one says so when it is chosen.
 */
export const BookableField = ({ id, label, chosen, onChange, bookables }: {
  id: string
  label: string
  chosen: readonly string[]
  onChange: (ids: string[]) => void
  bookables: readonly CalendarBookable[]
}) => {
  const { t } = useTranslation('calendarPlan')
  const taken = chosen.flatMap((key) => bookables.filter((bookable) => bookable.id === key))
  const left = bookables.filter((bookable) => !chosen.includes(bookable.id))
  const kinds = (['vehicle', 'equipment', 'room'] as const).filter((kind) => left.some((bookable) => bookable.kind === kind))
  return (
    <FormField id={id} label={label}>
      {taken.length > 0 ? (
        <span className="cal-chips">
          {taken.map((bookable) => (
            <span className="cal-chip" key={bookable.id}>{bookable.name}
              <button aria-label={t('removeOne', { name: bookable.name })} className="cal-chip-remove" type="button"
                onClick={() => onChange(chosen.filter((key) => key !== bookable.id))}>
                <X aria-hidden="true" size={12} strokeWidth={2.4} />
              </button>
            </span>
          ))}
        </span>
      ) : null}
      {left.length > 0 ? (
        <Select onChange={(event) => { if (event.target.value) onChange([...chosen, event.target.value]) }} value="">
          <option value="">{t('bookable.add')}</option>
          {kinds.map((kind) => (
            <optgroup key={kind} label={t(`bookable.kind.${kind}`)}>
              {left.filter((bookable) => bookable.kind === kind).map((bookable) => (
                <option key={bookable.id} value={bookable.id}>{[bookable.name, bookable.detail].filter(Boolean).join(', ')}</option>
              ))}
            </optgroup>
          ))}
        </Select>
      ) : null}
    </FormField>
  )
}

export const PersonSelect = ({ id, label, people, value, none, words, onChange }: {
  id: string; label: string; people: readonly Teammate[]; value: string; none: string; words: CalendarWords
  onChange: (userId: string) => void
}) => (
  <FormField id={id} label={label}>
    <Select onChange={(event) => onChange(event.target.value)} value={people.some((person) => person.userId === value) ? value : ''}>
      <option value="">{none}</option>
      {people.map((person) => <option key={person.userId} value={person.userId}>{words.nameOf(person)}</option>)}
    </Select>
  </FormField>
)

const Way = ({ leg, form, set, words, schedule, people }: FormPart & {
  leg: 'there' | 'back'; schedule: CalendarSchedule | undefined; people: readonly Teammate[]
}) => {
  const { t } = useTranslation('calendarPlan')
  const way = form[leg]
  const change = (next: Partial<TravelForm>) => {
    const merged = { ...way, ...next }
    // The way between two places takes what it last took, until somebody says otherwise.
    const known = next.fromPlaceId && form.placeId ? schedule?.travel.find((entry) =>
      [entry.fromPlaceId, entry.toPlaceId].includes(next.fromPlaceId!)
        && [entry.fromPlaceId, entry.toPlaceId].includes(form.placeId)) : undefined
    set({ [leg]: known
      ? {
        ...merged, minutes: String(known.minutes),
        distanceKm: known.distanceKm === null ? merged.distanceKm : String(known.distanceKm),
      } : merged })
  }
  const base = schedule?.crews.find((crew) => crew.id === form.crewId)?.placeId ?? ''
  /** The way back is the way there, turned round, and a crew sets out from its own place. */
  const start = (on: boolean) => {
    const other = form[leg === 'there' ? 'back' : 'there']
    change(on && !way.fromPlaceId && !way.fromLocation
      ? { ...(other.on ? other : base ? { fromPlaceId: base } : {}), on: true } : { on })
  }
  return (
    <div className="cal-way">
      <Checkbox checked={way.on} label={t(`travel.${leg}`)} onChange={start} />
      {way.on ? (
        <div className="cal-form-pair">
          <FormField id={`cal-way-${leg}-minutes`} label={t('travel.minutes')}>
            <Input inputMode="numeric" min={1} onChange={(event) => change({ minutes: event.target.value })} type="number" value={way.minutes} />
          </FormField>
          <PlaceField id={`cal-way-${leg}-from`} label={t(leg === 'there' ? 'travel.from' : 'travel.to')} location={way.fromLocation}
            onChange={({ placeId, location }) => change({ fromPlaceId: placeId, fromLocation: location })}
            placeId={way.fromPlaceId}
            places={schedule?.places ?? []} />
          <PersonSelect id={`cal-way-${leg}-driver`} label={t('field.driver')} none={t('travel.nobody')} onChange={(driverUserId) => change({ driverUserId })}
            people={people} value={way.driverUserId} words={words} />
          <FormField id={`cal-way-${leg}-km`} label={t('field.distance')}>
            <Input inputMode="decimal" min={0} onChange={(event) => change({ distanceKm: event.target.value })} type="number" value={way.distanceKm} />
          </FormField>
        </div>
      ) : null}
    </div>
  )
}
/** The ways to a shift and back. Each is a journey of its own beside the shift, and moves with it. */
export const TravelFields = (props: Omit<Parameters<typeof Way>[0], 'leg'>) => (
  <><Way {...props} leg="there" /><Way {...props} leg="back" /></>
)

const EVERY = ['never', 'day', 'week', 'month', 'rota'] as const
export const RepeatFields = ({ form, set, words }: FormPart) => {
  const { t } = useTranslation('calendarPlan')
  const { repeat } = form
  const change = (next: Partial<RepeatForm>) => set({ repeat: { ...repeat, ...next } })
  // Any Monday will do: only the weekday's name is drawn.
  const monday = localDate('2024-01-01')
  return (
    <div className="cal-repeat">
      <div className="cal-form-pair">
        <FormField id="cal-repeat-every" label={t('repeat.label')}>
          <Select onChange={(event) => change({ every: event.target.value as RepeatForm['every'] })} value={repeat.every}>
            {EVERY.map((every) => <option key={every} value={every}>{t(`repeat.every.${every}`)}</option>)}
          </Select>
        </FormField>
        {repeat.every === 'never' ? null : repeat.every === 'rota' ? (
          <>
            <FormField id="cal-repeat-on" label={t('repeat.on')}>
              <Input max={31} min={1} onChange={(event) => change({ on: event.target.value })} type="number" value={repeat.on} />
            </FormField>
            <FormField id="cal-repeat-off" label={t('repeat.off')}>
              <Input max={31} min={1} onChange={(event) => change({ off: event.target.value })} type="number" value={repeat.off} />
            </FormField>
          </>
        ) : (
          <FormField id="cal-repeat-interval" label={t(`repeat.interval.${repeat.every}`)}>
            <Input max={30} min={1} onChange={(event) => change({ interval: event.target.value })} type="number" value={repeat.interval} />
          </FormField>
        )}
        {repeat.every === 'never' ? null : (
          <FormField id="cal-repeat-until" label={t('repeat.until')}>
            <Input min={form.startDay} onChange={(event) => change({ until: event.target.value })} type="date" value={repeat.until} />
          </FormField>
        )}
      </div>
      {repeat.every === 'week' ? (
        <fieldset className="cal-weekdays">
          <legend className="cal-sr">{t('repeat.days')}</legend>
          {WORKING_DAYS.map((day, index) => {
            const on = repeat.days.includes(day)
            return (
              <button aria-label={words.weekdayLong.format(addDays(monday, index))} aria-pressed={on} className="cal-weekday" key={day}
                onClick={() => change({ days: on ? repeat.days.filter((entry) => entry !== day) : [...repeat.days, day] })} type="button">
                {words.weekday.format(addDays(monday, index))}
              </button>
            )
          })}
        </fieldset>
      ) : null}
    </div>
  )
}
