import { useId } from 'react'
import {
  PERSON_COLOURS, type CalendarBookable, type CalendarBookablePatch, type CalendarCrew,
  type CalendarCrewPatch, type CalendarPlace,
  type CalendarPlacePatch, type CalendarSchedule, type PersonColour,
} from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { userDisplayLabel } from '../../../lib/user-display-label'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { Input, Select, Textarea } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'
import { PersonColourSwatches } from '../../shared/PersonColourSwatches'
import { RecipientBar } from '../../shared/RecipientBar'
import { MapLink } from './EventFacts'
import { BookableField, PersonSelect } from './EventExtras'
import type { CalendarWords } from './useCalendarWords'

type Fields<Row, Patch> = {
  value: Row
  set: (patch: Patch, typed?: boolean) => void
  /** What was typed is saved when its field is left. */
  flush: () => void
  setup: CalendarSchedule
  words: CalendarWords
}

const NotesField = ({ value, help, onChange, onBlur }: {
  value: string; help: string; onChange: (notes: string) => void; onBlur: () => void
}) => {
  const { t } = useTranslation('calendarPlan')
  const id = useId()
  return (
    <FormField help={help} id={id} label={t('field.notes')}>
      <Textarea maxLength={5000} onBlur={onBlur} onChange={(event) => onChange(event.target.value)} rows={4}
        value={value} />
    </FormField>
  )
}

/**
 * A crew: who is in it and leads it, where it sets out from and what it
 * takes. A shift given to it starts with all of that.
 */
export const CrewFields = ({ value, set, flush, setup, words }: Fields<CalendarCrew, CalendarCrewPatch>) => {
  const { t } = useTranslation('calendarPlan')
  const { t: colours } = useTranslation('settings')
  const { me, token } = useAuthSession()
  const id = useId()
  const names = Object.fromEntries(PERSON_COLOURS.map((colour) => [colour, colours(`personSettings.colours.${colour}`)])) as Record<PersonColour, string>
  const members = setup.people.filter((person) => value.members.includes(person.userId))
  return (
    <>
      <FormField help={t('crew.membersHelp')} id={`${id}-members`} label={t('crew.members')}>
        <RecipientBar agents={[]} label={t('field.who')} placeholder={t('field.addPerson')} token={token}
          onChange={(next) => {
            const ids = next.filter((entry) => entry.kind === 'user').map((entry) => entry.id)
            // Somebody who leaves the crew no longer leads it.
            set({ members: ids, ...(value.leadUserId && !ids.includes(value.leadUserId) ? { leadUserId: null } : {}) })
          }}
          recipients={value.members.map((member) => ({ id: member, kind: 'user' as const }))}
          self={me ? { label: t('you'), userId: me.user.id } : null}
          users={setup.people.map((person) => ({
            id: person.userId, displayName: userDisplayLabel(person.displayName),
          }))} />
      </FormField>
      <div className="cal-form-pair">
        <PersonSelect id={`${id}-lead`} label={t('field.lead')} none={t('none')} onChange={(leadUserId) => set({ leadUserId: leadUserId || null })}
          people={members} value={value.leadUserId ?? ''} words={words} />
        <FormField id={`${id}-place`} label={t('crew.place')}>
          <Select onChange={(event) => set({ placeId: event.target.value || null })} value={value.placeId ?? ''}>
            <option value="">{t('none')}</option>
            {setup.places.map((place) => <option key={place.id} value={place.id}>{place.name}</option>)}
          </Select>
        </FormField>
      </div>
      {setup.bookables.length > 0 ? (
        <BookableField bookables={setup.bookables} chosen={value.bookableIds} id={`${id}-bookables`} label={t('crew.bookables')}
          onChange={(bookableIds) => set({ bookableIds })} />
      ) : null}
      <FormField help={t('crew.colourHelp')} id={`${id}-colour`} label={t('crew.colour')}>
        <PersonColourSwatches ariaLabel={t('crew.colour')} names={names} onChange={(colour) => set({ colour })} size={24} value={value.colour} />
      </FormField>
      <NotesField help={t('crew.notesHelp')} onBlur={flush} onChange={(notes) => set({ notes }, true)} value={value.notes} />
    </>
  )
}

/** A place: where it is, and what somebody needs to know to get in. */
export const PlaceFields = ({ value, set, flush }: Fields<CalendarPlace, CalendarPlacePatch>) => {
  const { t } = useTranslation('calendarPlan')
  const id = useId()
  return (
    <>
      <FormField id={`${id}-address`} label={t('place.address')}>
        <Input autoComplete="off" maxLength={500} onBlur={flush} onChange={(event) => set({ address: event.target.value }, true)} value={value.address} />
      </FormField>
      {value.address ? <p><MapLink address={value.address} /></p> : null}
      <NotesField help={t('place.notesHelp')} onBlur={flush} onChange={(notes) => set({ notes }, true)} value={value.notes} />
    </>
  )
}

/** A vehicle, a room or a piece of equipment: what tells it apart, and how many people it takes. */
export const BookableFields = ({ value, set, flush }: Fields<CalendarBookable, CalendarBookablePatch>) => {
  const { t } = useTranslation('calendarPlan')
  const id = useId()
  return (
    <>
      <div className="cal-form-pair">
        <FormField id={`${id}-kind`} label={t('bookable.what')}>
          <Select onChange={(event) => set({ kind: event.target.value as CalendarBookable['kind'] })} value={value.kind}>
            {(['vehicle', 'equipment', 'room'] as const).map((kind) => <option key={kind} value={kind}>{t(`bookable.one.${kind}`)}</option>)}
          </Select>
        </FormField>
        <FormField id={`${id}-detail`} label={t(`bookable.detail.${value.kind}`)}>
          <Input autoComplete="off" maxLength={200} onBlur={flush} onChange={(event) => set({ detail: event.target.value }, true)} value={value.detail} />
        </FormField>
        {value.kind === 'equipment' ? null : (
          <FormField id={`${id}-seats`} label={t(`bookable.seats.${value.kind}`)}>
            <Input inputMode="numeric" max={500} min={1} onBlur={flush} onChange={(event) => {
              const seats = Math.round(Number(event.target.value))
              set({ seats: event.target.value && seats >= 1 && seats <= 500 ? seats : null }, true)
            }} type="number" value={value.seats ?? ''} />
          </FormField>
        )}
      </div>
      <NotesField help={t('bookable.notesHelp')} onBlur={flush} onChange={(notes) => set({ notes }, true)} value={value.notes} />
    </>
  )
}
