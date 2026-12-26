import type { CalendarBookable, CalendarCrew, CalendarPlace, CalendarSchedule } from '@nessie/schemas'
import { MapPin, NotebookText, Truck, UserRound, Users } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { calendarBookablePath, calendarPath, calendarPlacePath } from './calendar-address'
import { Fact, MapLink } from './EventFacts'
import type { CalendarWords } from './useCalendarWords'

type Facts<Row> = { row: Row; setup: CalendarSchedule; words: CalendarWords }

const Notes = ({ notes }: { notes: string }) => {
  const { t } = useTranslation('calendarPlan')
  return notes ? <Fact icon={NotebookText} label={t('field.notes')}><p className="cal-fact-notes">{notes}</p></Fact> : null
}

/** The same three things for somebody who does not plan: everything they say, nothing to press but where each leads. */
export const CrewFacts = ({ row, setup, words }: Facts<CalendarCrew>) => {
  const { t } = useTranslation('calendarPlan')
  const place = setup.places.find((candidate) => candidate.id === row.placeId)
  const person = (userId: string) => setup.people.find((candidate) => candidate.userId === userId)
  const taken = setup.bookables.filter((bookable) => row.bookableIds.includes(bookable.id))
  return (
    <dl className="cal-facts">
      <Fact icon={Users} label={t('crew.members')}>
        {row.members.length === 0 ? <span>{t('none')}</span> : (
          <ul className="cal-fact-list">
            {row.members.map((userId) => (
              <li key={userId}><Link to={`${calendarPath({ tab: 'team', view: 'week' })}&people=${userId}`}>{words.nameOf(person(userId))}</Link>
                {row.leadUserId === userId ? <span className="cal-tag">{t('leads')}</span> : null}</li>
            ))}
          </ul>
        )}
      </Fact>
      {place ? <Fact icon={MapPin} label={t('crew.place')}><Link to={calendarPlacePath(place.id)}>{place.name}</Link></Fact> : null}
      {taken.length > 0 ? (
        <Fact icon={Truck} label={t('crew.bookables')}>
          <ul className="cal-fact-list">{taken.map((bookable) => (
            <li key={bookable.id}><Link to={calendarBookablePath(bookable.id)}>{bookable.name}</Link></li>))}</ul>
        </Fact>
      ) : null}
      <Notes notes={row.notes} />
    </dl>
  )
}

export const PlaceFacts = ({ row }: Facts<CalendarPlace>) => {
  const { t } = useTranslation('calendarPlan')
  return (
    <dl className="cal-facts">
      {row.address ? <Fact icon={MapPin} label={t('place.address')}><span>{row.address}</span><MapLink address={row.address} /></Fact> : null}
      <Notes notes={row.notes} />
    </dl>
  )
}

export const BookableFacts = ({ row }: Facts<CalendarBookable>) => {
  const { t } = useTranslation('calendarPlan')
  return (
    <dl className="cal-facts">
      <Fact icon={Truck} label={t('bookable.what')}><span>{t(`bookable.one.${row.kind}`)}</span></Fact>
      {row.detail ? <Fact icon={Truck} label={t(`bookable.detail.${row.kind}`)}><span>{row.detail}</span></Fact> : null}
      {row.seats && row.kind !== 'equipment'
        ? <Fact icon={UserRound} label={t(`bookable.seats.${row.kind}`)}><span>{row.seats}</span></Fact> : null}
      <Notes notes={row.notes} />
    </dl>
  )
}
