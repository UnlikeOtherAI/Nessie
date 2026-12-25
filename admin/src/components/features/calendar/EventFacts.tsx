import type { ReactNode } from 'react'
import { openPlaces, type NessieCalendarEvent, type NessieEventDetail } from '@nessie/schemas'
import {
  Briefcase, Building2, Car, CalendarDays, Clock, FolderKanban, History, MapPin, NotebookText, Repeat, SquareCheckBig,
  Truck, Users, type LucideIcon,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { UserAvatar } from '../../shared/UserAvatar'
import {
  calendarBookablePath, calendarCrewPath, calendarEventPath, calendarPath, calendarPlacePath, dayParam,
} from './calendar-address'
import { CustomerLink } from './CustomerField'
import { StandingMark, standingOf } from './PeopleFaces'
import { ticketPath } from './plan-entries'
import type { CalendarWords } from './useCalendarWords'
import './calendar.css'

/** One line of what something is: its name with a picture, and what it says. */
export const Fact = ({ icon: Icon, label, children }: { icon: LucideIcon; label: string; children: ReactNode }) => (
  <div className="cal-fact">
    <dt><Icon aria-hidden="true" size={16} strokeWidth={1.8} />{label}</dt>
    <dd>{children}</dd>
  </div>
)

/** Opens an address in the person's maps: directions start where they are. */
export const MapLink = ({ address }: { address: string }) => {
  const { t } = useTranslation('calendarPlan')
  return (
    <a className="cal-map" href={`https://www.google.com/maps/dir/?${new URLSearchParams({ api: '1', destination: address })}`}
      rel="noreferrer" target="_blank">{t('place.directions')}</a>
  )
}

const PlaceFact = ({ place, words: said }: { place?: NessieCalendarEvent['place'] | undefined; words?: string | undefined }) => {
  if (place) {
    return (
      <>
        <Link to={calendarPlacePath(place.id)}>{place.name}</Link>
        {place.address ? <span className="cal-fact-note">{place.address}</span> : null}
        <MapLink address={place.address || place.name} />
      </>
    )
  }
  if (!said) return null
  // A video call's link is a place too.
  return /^https?:\/\//iu.test(said) ? <a href={said} rel="noreferrer" target="_blank">{said}</a>
    : <><span>{said}</span><MapLink address={said} /></>
}

const JourneyLine = ({ journey, words, detail }: {
  journey: NessieCalendarEvent
  words: CalendarWords
  detail: NessieEventDetail
}) => {
  const { t } = useTranslation('calendarPlan')
  const start = new Date(journey.start)
  const end = new Date(journey.end)
  const from = journey.fromPlace?.name ?? journey.fromLocation
  const to = journey.place?.name ?? journey.location
  const driver = detail.people.find((person) => person.userId === journey.leadUserId)
  return (
    <li>
      <Link to={calendarEventPath(journey.id)}>{t(journey.leg === 'back' ? 'travel.back' : 'travel.there')}, {words.between(start, end)}</Link>
      <span className="cal-fact-note">
        {[from && to ? t('travel.way', { from, to }) : to ?? from, words.duration((end.getTime() - start.getTime()) / 60_000),
          journey.distanceKm === undefined ? undefined : t('travel.km', { km: journey.distanceKm }),
          driver ? t('travel.drives', { name: words.nameOf(driver) }) : undefined].filter(Boolean).join(' · ')}
      </span>
    </li>
  )
}

/**
 * Everything one event says, each part opening the thing it names: the place,
 * the crew, the project, the ticket, the customer, the van, the way there.
 */
export const EventFacts = ({ detail, words }: { detail: NessieEventDetail; words: CalendarWords }) => {
  const { t } = useTranslation('calendarPlan')
  const { token } = useAuthSession()
  const { event, calendar, series, shift } = detail
  const start = new Date(event.start)
  const end = new Date(event.end)
  const person = (userId: string | null | undefined) => detail.people.find((candidate) => candidate.userId === userId)
  const missing = openPlaces(event)
  const place = detail.places.find((candidate) => candidate.id === event.place?.id)
  const lead = event.leadUserId
  const taskTo = event.task ? ticketPath(event.task) : undefined
  const length = (end.getTime() - start.getTime()) / 60_000

  return (
    <dl className="cal-facts">
      <Fact icon={Clock} label={t('field.when')}>
        <Link to={calendarPath({ tab: event.kind === 'shift' || event.kind === 'journey' ? 'shifts' : 'mine', view: 'day', day: dayParam(start) })}>
          {words.when(start, end, event.allDay)}
        </Link>
        {event.allDay ? null : <span className="cal-fact-note">
          {[words.duration(length), event.breakMinutes ? t('break', { time: words.duration(event.breakMinutes) }) : undefined].filter(Boolean).join(' · ')}</span>}
      </Fact>
      {shift ? <Fact icon={Briefcase} label={t('field.shift')}><Link to={calendarEventPath(shift.id)}>{shift.title}</Link></Fact> : null}
      {event.fromPlace || event.fromLocation ? <Fact icon={MapPin} label={t('field.from')}>
        <PlaceFact place={event.fromPlace} words={event.fromLocation} /></Fact> : null}
      {event.place || event.location ? (
        <Fact icon={MapPin} label={t(event.kind === 'journey' ? 'field.to' : 'field.place')}>
          <PlaceFact place={event.place} words={event.location} />
          {place?.notes ? <p className="cal-fact-notes">{place.notes}</p> : null}
        </Fact>
      ) : null}
      {event.everyone || event.attendees.length > 0 || missing > 0 ? (
        <Fact icon={Users} label={t('field.people')}>
          {event.everyone ? <span>{t('everyone')}</span> : (
            <ul className="cal-people">
              {event.attendees.map((userId) => {
                const standing = standingOf(event, userId)
                const answer = event.answers?.find((candidate) => candidate.userId === userId)
                return (
                  <li key={userId}>
                    <span className="cal-face"><UserAvatar displayName={person(userId)?.displayName ?? null} size={24} token={token} userId={userId} />
                      <StandingMark standing={standing} /></span>
                    <span>
                      <Link to={`${calendarPath({ tab: 'team', view: 'week', day: dayParam(start) })}&people=${userId}`}>{words.nameOf(person(userId))}</Link>
                      {lead === userId ? <span className="cal-tag">{t(event.kind === 'journey' ? 'drives' : 'leads')}</span> : null}
                      <span className="cal-fact-note">{[standing ? t(`standing.${standing}`) : event.kind === 'shift' && !event.draft ? t('standing.none') : undefined,
                        answer?.startedAt ? t('standing.from', { time: words.time.format(new Date(answer.startedAt)) }) : undefined,
                        answer?.finishedAt ? t('standing.until', { time: words.time.format(new Date(answer.finishedAt)) }) : undefined,
                        answer?.note].filter(Boolean).join(' · ')}</span>
                    </span>
                  </li>
                )
              })}
            </ul>
          )}
          {missing > 0 ? <span className="cal-fact-open">{t('mark.open', { count: missing })}</span> : null}
        </Fact>
      ) : null}
      {event.crew ? <Fact icon={Users} label={t('field.crew')}><Link to={calendarCrewPath(event.crew.id)}>{event.crew.name}</Link></Fact> : null}
      {event.project ? <Fact icon={FolderKanban} label={t('field.project')}><Link to={`/projects/${event.project.id}`}>{event.project.name}</Link></Fact> : null}
      {event.task ? (
        <Fact icon={SquareCheckBig} label={t('field.ticket')}>
          {taskTo ? <Link to={taskTo}>{event.task.title}</Link> : <span>{event.task.title}</span>}
          {event.task.done ? <span className="cal-tag">{t('ticket.done')}</span> : null}
        </Fact>
      ) : null}
      {event.client ? <Fact icon={Building2} label={t('field.customer')}><CustomerLink reference={event.client} /></Fact> : null}
      {detail.bookables.length > 0 ? (
        <Fact icon={Truck} label={t('field.bookables')}>
          <ul className="cal-fact-list">
            {detail.bookables.map((bookable) => (
              <li key={bookable.id}><Link to={calendarBookablePath(bookable.id)}>{bookable.name}</Link>
                {bookable.detail ? <span className="cal-fact-note">{bookable.detail}</span> : null}</li>
            ))}
          </ul>
        </Fact>
      ) : null}
      {detail.journeys.length > 0 ? (
        <Fact icon={Car} label={t('extra.travel')}>
          <ul className="cal-fact-list">{detail.journeys.map((journey) => <JourneyLine detail={detail} journey={journey} key={journey.id} words={words} />)}</ul>
        </Fact>
      ) : null}
      {event.distanceKm !== undefined ? <Fact icon={Car} label={t('field.distance')}><span>{t('travel.km', { km: event.distanceKm })}</span></Fact> : null}
      {event.notes ? <Fact icon={NotebookText} label={t('field.notes')}><p className="cal-fact-notes">{event.notes}</p></Fact> : null}
      {series ? (
        <Fact icon={Repeat} label={t('repeat.label')}>
          <span>{t('repeat.position', { position: series.position, count: series.count, day: words.day.format(new Date(series.lastStart)) })}</span>
          <span className="cal-fact-links">
            {series.previousId ? <Link to={calendarEventPath(series.previousId)}>{t('repeat.previous')}</Link> : null}
            {series.nextId ? <Link to={calendarEventPath(series.nextId)}>{t('repeat.next')}</Link> : null}
          </span>
        </Fact>
      ) : null}
      <Fact icon={CalendarDays} label={t('field.calendar')}>
        <span>{calendar.readable ? words.calendarName(calendar) : t('calendar.notYours')}</span>
      </Fact>
      <Fact icon={History} label={t('history.label')}>
        <span className="cal-fact-note">{t('history.created', { name: words.nameOf(person(detail.createdByUserId)), when: words.stamp.format(new Date(detail.createdAt)) })}</span>
        {detail.updatedByUserId ? <span className="cal-fact-note">
          {t('history.changed', { name: words.nameOf(person(detail.updatedByUserId)), when: words.stamp.format(new Date(detail.updatedAt)) })}</span> : null}
        {detail.publishedAt && event.kind !== 'block' ? <span className="cal-fact-note">{t('history.published', { when: words.stamp.format(new Date(detail.publishedAt)) })}</span> : null}
      </Fact>
    </dl>
  )
}

