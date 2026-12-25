import { useTranslation } from 'react-i18next'

import { Icon } from '../../components/primitives/icons'
import { CalendarEntry, type EntryPerson } from './CalendarEntry'
import { clashesOf, entryOpens, type Clash, type DayGroup, type WeekDay, type WeekEntry } from './week'
import { firstName } from './WhoseWeek'

export type AgendaFormats = {
  /** "Thursday 24 December". */
  day: Intl.DateTimeFormat
  /** "Thu 24", for a day with nothing on. */
  short: Intl.DateTimeFormat
  time: Intl.DateTimeFormat
}

type AgendaProps = {
  /** A child's page: the reader is spoken to as a child is. */
  child: boolean
  formats: AgendaFormats
  groups: readonly DayGroup[]
  /** The entry just added, drawn marked. */
  markedKey: string | null
  onAdd: (dayKey: string) => void
  onOpen: (entry: WeekEntry) => void
  people: ReadonlyMap<string, EntryPerson>
  /** The reader, so a clash of theirs says "You". */
  selfId: string | null
  todayKey: string
  tomorrowKey: string
  /** Only this person's clashes, when the page shows one person's week. */
  who: string | null
}

/** The DOM id of a day's section, where the strip and a new entry send the reader. */
export const dayAnchor = (key: string): string => `fcal-day-${key}`

/**
 * The seven days as one list: Today and Tomorrow always with a heading, every
 * later day that has something, and each run of empty later days as one line
 * whose days can be pressed to add to. A clash is said in words above the
 * entries it concerns.
 */
export const Agenda = ({
  child, formats, groups, markedKey, onAdd, onOpen, people, selfId, todayKey, tomorrowKey, who,
}: AgendaProps) => {
  const { t } = useTranslation('family-calendar')

  const clashLine = (clash: Clash): string | null => {
    // A busy block has no title to say: its owner shows the family only that they are busy.
    const said = [clash.first, clash.second].map((entry) => (
      entry.kind === 'event' && entry.title === undefined ? null : entry.title || t('untitled')))
    const [first, second] = said
    if (!first && !second) return null
    const range = { end: formats.time.format(clash.end), start: formats.time.format(clash.start) }
    const you = clash.userId === selfId
    const name = firstName(people.get(clash.userId)?.displayName ?? null)
    if (first && second) {
      if (!you) return t('clashLine', { first, name, second, ...range })
      return child ? t('clashLineYouChild', { first, second, ...range }) : t('clashLineYou', { first, second, ...range })
    }
    const title = first ?? second
    if (!you) return t('clashBusy', { name, title, ...range })
    return child ? t('clashBusyYouChild', { title, ...range }) : t('clashBusyYou', { title, ...range })
  }

  const dayBlock = (day: WeekDay) => {
    const date = formats.day.format(day.date)
    const when = day.key === todayKey ? t('today') : day.key === tomorrowKey ? t('tomorrow') : null
    const lines = clashesOf(day.entries)
      .filter((clash) => !who || clash.userId === who)
      .flatMap((clash) => { const line = clashLine(clash); return line ? [line] : [] })
    return (
      <section aria-label={when ? t('dayHeading', { date, when }) : date} className="fcal-day"
        data-testid="fcal-day" data-today={day.key === todayKey ? '' : undefined}
        data-when={day.key === todayKey ? 'today' : day.key === tomorrowKey ? 'tomorrow' : 'later'}
        id={dayAnchor(day.key)} key={day.key} tabIndex={-1}>
        <header className="fcal-day-head">
          <h2 className="fcal-day-name">
            {when ? <span className="fcal-day-when">{when}</span> : null}
            <span className="fcal-day-date">{date}</span>
          </h2>
          <button aria-label={t('addTo', { day: date })} className="fcal-day-add" data-testid="fcal-day-add"
            onClick={() => onAdd(day.key)} title={t('addTo', { day: date })} type="button">
            <Icon name="plus" size="lg" />
          </button>
        </header>
        {[...new Set(lines)].map((line) => (
          <p className="fcal-clash-line" data-testid="fcal-clash-line" key={line}>
            <Icon name="triangleAlert" />
            <span>{line}</span>
          </p>
        ))}
        {day.entries.length === 0 ? <p className="fcal-day-empty">{t('nothingOn')}</p> : (
          <div className="fcal-day-entries" role="list">
            {day.entries.map((entry) => (
              <CalendarEntry
                entry={entry}
                key={entry.key}
                marked={entry.key === markedKey}
                onOpen={entryOpens(entry) ? () => onOpen(entry) : undefined}
                people={people}
                timeFormat={formats.time}
              />
            ))}
          </div>
        )}
      </section>
    )
  }

  return (
    <div className="fcal-agenda" data-testid="fcal-agenda">
      {groups.map((group) => (group.kind === 'day' ? dayBlock(group.day) : (
        <div className="fcal-quiet" data-testid="fcal-quiet" key={`quiet-${group.days[0]!.key}`}>
          <span className="fcal-quiet-label">{t('quiet.label')}</span>
          <span className="fcal-quiet-days">
            {group.days.map((day) => (
              <button aria-label={t('addTo', { day: formats.day.format(day.date) })} className="fcal-quiet-day"
                data-day={day.key} data-testid="fcal-quiet-day" key={day.key} onClick={() => onAdd(day.key)}
                type="button">
                {formats.short.format(day.date)}
                <Icon name="plus" size="sm" />
              </button>
            ))}
          </span>
        </div>
      )))}
    </div>
  )
}
