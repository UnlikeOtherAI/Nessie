import { useState, type FormEvent } from 'react'
import type { CalendarBookable, CalendarCrew, CalendarPlace, CalendarSchedule } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useCalendarResource, type CalendarResourceKind } from '../../../facades/team-calendar/schedule'
import { claimError } from '../../../lib/claimed-errors'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { DataTable } from '../../shared/DataTable'
import { EmptyState } from '../../shared/EmptyState'
import { Input, Select } from '../../shared/FormControls'
import { FormDialog } from '../../shared/FormDialog'
import { FormField } from '../../shared/FormField'
import { calendarBookablePath, calendarCrewPath, calendarPlacePath } from './calendar-address'
import { PeopleFaces } from './PeopleFaces'
import type { CalendarWords } from './useCalendarWords'
import './calendar.css'

type ListProps = { setup: CalendarSchedule; words: CalendarWords; onNew: () => void }

const Nothing = ({ kind, setup, onNew }: Pick<ListProps, 'setup' | 'onNew'> & { kind: CalendarResourceKind }) => {
  const { t } = useTranslation('calendarPlan')
  return (
    <EmptyState title={t(`resource.none.${kind}`)} action={setup.canPlan
      ? <button className="admin-button admin-button-primary" onClick={onNew} type="button">{t(`resource.new.${kind}`)}</button> : undefined}>
      {t(`resource.noneHelp.${kind}`)}
    </EmptyState>
  )
}

const CrewList = ({ setup, words, onNew }: ListProps) => {
  const { t } = useTranslation('calendarPlan')
  const openRoute = useOpenRoute()
  const placeOf = (crew: CalendarCrew) => setup.places.find((place) => place.id === crew.placeId)?.name
  return (
    <DataTable<CalendarCrew>
      columns={[
        { key: 'name', header: t('resource.name'), render: (crew) => (
          <span className="cal-crew-name"><span aria-hidden="true" className="cal-crew-dot" data-person-colour={crew.colour ?? undefined} />
            <span>{crew.name}<span className="cal-row-note @3xl:hidden">{placeOf(crew)}</span></span></span>
        ) },
        { key: 'members', header: t('crew.members'), render: (crew) => (crew.members.length === 0 ? t('none')
          : <PeopleFaces event={{ attendees: crew.members, everyone: false }} limit={6} nameOf={words.nameOf}
            people={setup.people} />) },
        { key: 'place', header: t('crew.place'), hideWhenNarrow: true, render: (crew) => placeOf(crew) ?? '' },
      ]}
      empty={<Nothing kind="crews" onNew={onNew} setup={setup} />} expandable={false} label={t('setup.crews')}
      onRowClick={(crew) => { void openRoute(calendarCrewPath(crew.id)) }} rowActionLabel={(crew) => t('resource.open', { name: crew.name })}
      rowKey={(crew) => crew.id} rows={setup.crews}
    />
  )
}

const PlaceList = ({ setup, onNew }: ListProps) => {
  const { t } = useTranslation('calendarPlan')
  const openRoute = useOpenRoute()
  return (
    <DataTable<CalendarPlace>
      columns={[
        { key: 'name', header: t('resource.name'), render: (place) => (
          <span>{place.name}<span className="cal-row-note @3xl:hidden">{place.address}</span></span>) },
        { key: 'address', header: t('place.address'), hideWhenNarrow: true, render: (place) => place.address },
      ]}
      empty={<Nothing kind="places" onNew={onNew} setup={setup} />} expandable={false} label={t('setup.places')}
      onRowClick={(place) => { void openRoute(calendarPlacePath(place.id)) }} rowActionLabel={(place) => t('resource.open', { name: place.name })}
      rowKey={(place) => place.id} rows={setup.places}
    />
  )
}

const BookableList = ({ setup, onNew }: ListProps) => {
  const { t } = useTranslation('calendarPlan')
  const openRoute = useOpenRoute()
  const kindOf = (bookable: CalendarBookable) => t(`bookable.one.${bookable.kind}`)
  return (
    <DataTable<CalendarBookable>
      columns={[
        { key: 'name', header: t('resource.name'), render: (bookable) => (
          <span>{bookable.name}<span className="cal-row-note @3xl:hidden">{[kindOf(bookable), bookable.detail].filter(Boolean).join(', ')}</span></span>) },
        { key: 'kind', header: t('bookable.what'), hideWhenNarrow: true, render: kindOf },
        { key: 'detail', header: t('bookable.details'), hideWhenNarrow: true, render: (bookable) => bookable.detail },
      ]}
      empty={<Nothing kind="bookables" onNew={onNew} setup={setup} />} expandable={false} label={t('setup.bookables')}
      onRowClick={(bookable) => { void openRoute(calendarBookablePath(bookable.id)) }}
      rowActionLabel={(bookable) => t('resource.open', { name: bookable.name })} rowKey={(bookable) => bookable.id} rows={setup.bookables}
    />
  )
}

export const ResourceList = ({ kind, ...props }: ListProps & { kind: CalendarResourceKind }) =>
  (kind === 'crews' ? <CrewList {...props} /> : kind === 'places' ? <PlaceList {...props} /> : <BookableList {...props} />)

/** Name a new crew, place or van; the rest of it is filled in on its own page, which opens next. */
export const NewResourceDialog = ({ kind, onClose }: { kind: CalendarResourceKind; onClose: () => void }) => {
  const { t } = useTranslation('calendarPlan')
  const openRoute = useOpenRoute()
  const crews = useCalendarResource('crews').create
  const places = useCalendarResource('places').create
  const bookables = useCalendarResource('bookables').create
  const [name, setName] = useState('')
  const [address, setAddress] = useState('')
  const [what, setWhat] = useState<CalendarBookable['kind']>('vehicle')
  const { error, isPending } = { crews, places, bookables }[kind]
  /** Made: on to its own page. Refused: the dialog says so and keeps what was typed. */
  const outcome = (path: (id: string) => string) => ({
    onError: claimError,
    onSuccess: (row: { id: string }) => {
      onClose()
      void openRoute(path(row.id))
    },
  })
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!name.trim()) return
    if (kind === 'crews') crews.mutate({ name }, outcome(calendarCrewPath))
    else if (kind === 'places') places.mutate({ name, address }, outcome(calendarPlacePath))
    else bookables.mutate({ name, kind: what }, outcome(calendarBookablePath))
  }
  return (
    <FormDialog cancelLabel={t('cancel')} error={error ? formErrorMessage(error, t('problem.failed')) : null} onClose={onClose}
      onSubmit={submit} open pending={isPending} submitDisabled={!name.trim()}
      submitLabel={t(`resource.add.${kind}`)} title={t(`resource.new.${kind}`)}>
      {kind === 'bookables' ? (
        <FormField id="cal-resource-kind" label={t('bookable.what')}>
          <Select onChange={(event) => setWhat(event.target.value as CalendarBookable['kind'])} value={what}>
            {(['vehicle', 'equipment', 'room'] as const).map((value) => <option key={value} value={value}>{t(`bookable.one.${value}`)}</option>)}
          </Select>
        </FormField>
      ) : null}
      <FormField id="cal-resource-name" label={t('resource.name')} required>
        <Input autoComplete="off" autoFocus maxLength={120} onChange={(event) => setName(event.target.value)}
          placeholder={t(`resource.example.${kind}`)} value={name} />
      </FormField>
      {kind === 'places' ? (
        <FormField id="cal-resource-address" label={t('place.address')}>
          <Input autoComplete="off" maxLength={500} onChange={(event) => setAddress(event.target.value)} value={address} />
        </FormField>
      ) : null}
    </FormDialog>
  )
}
