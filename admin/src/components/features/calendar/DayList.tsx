import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { dayKey } from '../team-calendar/days'
import { KindIcon, entryLook, Marks } from './EntryChip'
import { PeopleFaces, type Teammate } from './PeopleFaces'
import { entriesOn, spansDay, type PlanEntry } from './plan-entries'
import type { CalendarWords } from './useCalendarWords'

/**
 * One entry as a row to read: when, what, where, what it is for and who with.
 * A row says everything the other views leave to a press, so the list is the
 * view that hides nothing.
 */
export const EntryRow = ({ entry, day, people, words, warning, open, known, onOpen, action }: {
  entry: PlanEntry
  /** The day it is listed under; absent in a list with no days. */
  day?: Date | undefined
  people: readonly Teammate[]
  words: CalendarWords
  warning?: string | undefined
  /** People it still needs, as a sentence. */
  open?: string | undefined
  /** What the page it is listed on is about, by id: a row does not say that again. */
  known?: ReadonlySet<string> | undefined
  onOpen: (entry: PlanEntry, anchor: HTMLElement) => void
  action?: ReactNode
}) => {
  const { t } = words
  const { event } = entry
  const whole = spansDay(entry)
  const nameOf = (thing: { id: string; name: string } | undefined) =>
    (thing && !known?.has(thing.id) ? thing.name : undefined)
  const ticket = event?.task && { id: event.task.id, name: event.task.title }
  const about = [event?.leg ? t(`travel.${event.leg}`) : undefined,
    event?.place ? nameOf(event.place) : entry.where, nameOf(event?.project),
    ticket?.name !== entry.title ? nameOf(ticket) : undefined,
    nameOf(event?.crew), ...event?.bookables?.map(nameOf) ?? []].filter(Boolean)
  return (
    <li className="cal-row" {...entryLook(entry, event?.crew?.colour)}>
      <button className="cal-row-press" onClick={(press) => onOpen(entry, press.currentTarget)} type="button">
        <span className="cal-row-when" data-dated={day ? undefined : ''}>
          {!day ? (
            <>
              <span>{words.day.format(entry.start)}</span>
              <span className="cal-row-until">{whole ? t('allDay') : words.between(entry.start, entry.end)}</span>
            </>
          ) : whole ? <span>{entry.kind === 'due' ? t('kind.due') : t('allDay')}</span> : (
            <>
              <span>{words.time.format(entry.start)}</span>
              <span className="cal-row-until">{words.time.format(entry.end)}</span>
            </>
          )}
        </span>
        <span className="cal-row-what">
          <span className="cal-row-title">
            <KindIcon kind={entry.kind} size={14} /><span className="cal-title">{entry.title}</span>
            {entry.draft ? <span className="cal-tag">{t('draft')}</span> : null}
            <Marks declined={entry.declined ? t('standing.declined') : undefined} open={open}
              unanswered={entry.unanswered ? t('mark.unanswered') : undefined} warning={warning} />
          </span>
          {about.length > 0 ? <span className="cal-row-note">{about.join(' · ')}</span> : null}
          {warning ? <span className="cal-row-note" data-tone="warning">{warning}</span> : null}
        </span>
        {event ? <PeopleFaces event={event} nameOf={words.nameOf} people={people} /> : null}
      </button>
      {action}
    </li>
  )
}

/** Days one under another, each with everything on it. A day with nothing on it is left out, except today. */
export const DayList = ({ days, entries, todayKey, people, words, warnings, open, onOpen, onDay, empty }: {
  days: readonly Date[]
  entries: readonly PlanEntry[]
  todayKey: string
  people: readonly Teammate[]
  words: CalendarWords
  warnings: ReadonlyMap<string, string>
  open?: ReadonlyMap<string, string>
  onOpen: (entry: PlanEntry, anchor: HTMLElement) => void
  onDay?: ((day: Date) => void) | undefined
  /** What a day with nothing on it says. */
  empty: string
}) => {
  const { t } = useTranslation('calendarPlan')
  const shown = days.map((day) => ({ day, ...entriesOn(entries, day) }))
    .filter(({ day, whole, timed }) => whole.length + timed.length > 0 || dayKey(day) === todayKey || days.length === 1)
  if (shown.length === 0) return <p className="cal-empty">{t('list.empty')}</p>
  return (
    <div className="cal-list">
      {shown.map(({ day, whole, timed }) => (
        <section aria-label={words.long.format(day)} className="cal-list-day" key={dayKey(day)}>
          {days.length === 1 ? null : (
            <h2 className="cal-list-head" data-today={dayKey(day) === todayKey ? '' : undefined}>
              {onDay ? <button className="cal-list-open" onClick={() => onDay(day)} type="button">{words.long.format(day)}</button>
                : words.long.format(day)}
              {dayKey(day) === todayKey ? <span className="cal-tag">{t('today')}</span> : null}
            </h2>
          )}
          {whole.length + timed.length === 0 ? <p className="cal-empty">{empty}</p> : (
            <ul className="cal-rows">
              {[...whole, ...timed].map((entry) => (
                <EntryRow day={day} entry={entry} key={entry.id} onOpen={onOpen} open={open?.get(entry.id)}
                  people={people} warning={warnings.get(entry.id)} words={words} />
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  )
}
