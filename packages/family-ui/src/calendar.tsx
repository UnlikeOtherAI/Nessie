import { useMemo, useState, type CSSProperties, type ReactNode } from 'react'

import { hoursShown, placeHours, type FamHourSpan } from './hours'
import { classes, FamLink, FamPeople, flag, type FamPerson, type FamPersonColour } from './parts'

/** An entry as a row: when, a stripe in the person's colour, what, and who. */
export const FamEntry = ({ clash, colour, done, end, label, marked, onOpen, over, people, place, soon, start, title }: {
  /** What it stands against, in words. */
  clash?: string
  colour: FamPersonColour
  done?: boolean
  end?: string
  /** Everything the row says, for a screen reader. */
  label: string
  marked?: boolean
  onOpen?: () => void
  /** It has ended. */
  over?: boolean
  people: readonly FamPerson[]
  place?: string
  /** "in 20 min", on the next one. */
  soon?: string
  start: string
  title: string
}) => {
  const shared = {
    'aria-label': label,
    className: classes(onOpen && 'fam-press', 'fam-entry'),
    'data-done': flag(done),
    'data-marked': flag(marked),
    'data-over': flag(over),
    'data-person-colour': colour,
  }
  const body = (
    <>
      <span aria-hidden="true" className="fam-entry-time">{start}{end ? <small>{end}</small> : null}</span>
      <span aria-hidden="true" className="fam-entry-stripe" />
      <span aria-hidden="true" className="fam-entry-words">
        <span className="fam-entry-title">{title}{soon ? <span className="fam-entry-soon">{soon}</span> : null}</span>
        {place ? <span className="fam-entry-place">{place}</span> : null}
        {clash ? <span className="fam-entry-clash"><FamWarning />{clash}</span> : null}
      </span>
      <FamPeople people={people} />
    </>
  )
  return onOpen ? <button {...shared} onClick={onOpen} type="button">{body}</button> : <div {...shared}>{body}</div>
}

/** The triangle that stands before a clash. */
export const FamWarning = () => (
  <svg aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round"
    strokeWidth="1.7" viewBox="0 0 24 24">
    <path d="M12 4 21 19.5H3zM12 10v4.5M12 17h.01" />
  </svg>
)

export type FamDay = {
  /** Who has something that day. */
  colours: readonly FamPersonColour[]
  date: string
  key: string
  label: string
  name: string
  today: boolean
}

/** Seven days to choose from. */
export const FamDayStrip = ({ chosen, days, label, onChoose }: {
  chosen: string
  days: readonly FamDay[]
  label: string
  onChoose: (key: string) => void
}) => (
  <div aria-label={label} className="fam-days" role="group">
    {days.map((day) => (
      <button aria-current={day.key === chosen ? 'date' : undefined} aria-label={day.label} className="fam-day"
        data-today={flag(day.today)} key={day.key} onClick={() => onChoose(day.key)}
        type="button">
        <span className="fam-day-name">{day.name}</span>
        <span className="fam-day-date">{day.date}</span>
        <span aria-hidden="true" className="fam-day-dots">
          {day.colours.slice(0, 4).map((colour, index) => (
            <span className="fam-day-dot" data-person-colour={colour} key={`${colour}-${index}`} />
          ))}
        </span>
      </button>
    ))}
  </div>
)

export type FamChip = { colour?: FamPersonColour; key: string; label: string; 'data-testid'?: string }

/** One of several, in a row that scrolls sideways: whose week. */
export const FamChoiceChips = ({ chips, chosen, label, onChoose }: {
  chips: readonly FamChip[]
  chosen: string
  label: string
  onChoose: (key: string) => void
}) => (
  <div aria-label={label} className="fam-chips" role="radiogroup">
    {chips.map(({ colour, key, label: words, ...rest }) => (
      <button aria-checked={key === chosen} className="fam-chip" key={key} onClick={() => onChoose(key)} role="radio"
        type="button" {...rest}>
        {colour ? <span aria-hidden="true" className="fam-chip-dot" data-person-colour={colour} /> : null}
        {words}
      </button>
    ))}
  </div>
)

export type FamHourEntry = FamHourSpan & {
  clash?: boolean
  colour: FamPersonColour
  done?: boolean
  /** Everything the block says, for a screen reader. */
  label: string
  marked?: boolean
  onOpen?: () => void
  over?: boolean
  time: string
  title: string
}

export type FamShelfEntry = Omit<FamHourEntry, 'end' | 'start' | 'time'> & { job: boolean; time?: string }

export type FamHoursDay = {
  entries: readonly FamHourEntry[]
  heading: { date: string; name: string }
  key: string
  label: string
  onAdd?: () => void
  /** What lasts the whole day, and what is to be done on it. */
  shelf: readonly FamShelfEntry[]
  today: boolean
}

type BlockProps = {
  children: ReactNode
  entry: FamHourEntry | FamShelfEntry
  job?: boolean
  short?: boolean
  style?: CSSProperties
}

const Block = ({ children, entry, job, short, style }: BlockProps) => {
  const shared = {
    'aria-label': entry.label,
    className: 'fam-block',
    'data-clash': flag(entry.clash),
    'data-done': flag(entry.done),
    'data-job': flag(job),
    'data-marked': flag(entry.marked),
    'data-over': flag(entry.over),
    'data-person-colour': entry.colour,
    'data-short': flag(short),
    style,
  }
  return entry.onOpen
    ? <button {...shared} onClick={entry.onOpen} type="button">{children}</button>
    : <div {...shared} role="group">{children}</div>
}

/** Under this many minutes a block has room for one line. */
const ONE_LINE_MINUTES = 45

/**
 * A day, or seven beside each other, against the clock. Above the hours stands
 * what has none: whole days and jobs. Overlapping entries stand side by side.
 * In a week the day in hand is drawn wider than the others. Today by itself opens
 * at the present hour, with what is over behind a press.
 */
export const FamHours = ({ days, earlierLabel, hourLabel, label, nowMinutes, shelfLabel, wide }: {
  days: readonly FamHoursDay[]
  /** "Earlier (2)", for what ended before the hours shown. */
  earlierLabel: (count: number) => string
  /** "17:00" for 17, in the reader's language. */
  hourLabel: (hour: number) => string
  label: string
  /** Minutes since midnight, for the line on today; absent where there is no today. */
  nowMinutes?: number
  shelfLabel: string
  /** The key of the day drawn wider. */
  wide?: string
}) => {
  /** The day whose earlier hours somebody asked for. */
  const [whole, setWhole] = useState<string | null>(null)
  const only = days.length === 1 ? days[0] : undefined
  const shown = useMemo(() => {
    const spans = days.flatMap((day) => [...day.entries])
    const hours = hoursShown(spans, only?.today ? nowMinutes : undefined, only?.key === whole)
    return { ...hours, count: hours.to - hours.from }
  }, [days, nowMinutes, only, whole])
  const top = (minutes: number): string => `${((minutes / 60 - shown.from) / shown.count) * 100}%`
  const tracks = `calc(var(--fam-size-gutter) * var(--fam-scale)) ${days
    .map((day) => (day.key === wide ? 'minmax(0, 1.8fr)' : 'minmax(0, 1fr)')).join(' ')}`
  const style = { '--fam-hours-shown': shown.count, '--fam-tracks': tracks } as CSSProperties
  const week = days.length > 1
  return (
    <div aria-label={label} className="fam-hours" data-days={days.length} role="group" style={style}>
      {week ? <span aria-hidden="true" /> : null}
      {week ? days.map((day) => (
        <div className="fam-hours-head" data-today={flag(day.today)} key={day.key}>
          {day.heading.name}<b>{day.heading.date}</b>
        </div>
      )) : null}
      {days.some((day) => day.shelf.length > 0) ? (
        <>
          <span className="fam-hours-label">{shelfLabel}</span>
          {days.map((day) => (
            <div className="fam-shelf" key={day.key}>
              {day.shelf.map((entry) => (
                <Block entry={entry} job={entry.job} key={entry.key}>
                  <span className="fam-block-words">
                    <b>{entry.title}</b>{entry.time ? <small>{entry.time}</small> : null}
                  </span>
                </Block>
              ))}
            </div>
          ))}
        </>
      ) : null}
      {only && shown.earlier > 0 ? (
        <>
          <span aria-hidden="true" />
          <div className="fam-hours-earlier">
            <FamLink onClick={() => setWhole(only.key)}>{earlierLabel(shown.earlier)}</FamLink>
          </div>
        </>
      ) : null}
      <div aria-hidden="true" className="fam-hours-axis">
        {Array.from({ length: shown.count }, (_, index) => shown.from + index).map((hour) => (
          <time key={hour} style={{ top: top(hour * 60) }}>{hourLabel(hour)}</time>
        ))}
      </div>
      {days.map((day) => (
        <div className="fam-hours-day" data-day={day.key} data-today={flag(day.today)} key={day.key} tabIndex={-1}>
          {day.onAdd ? (
            <button aria-label={day.label} className="fam-hours-add" onClick={day.onAdd}
              title={day.label} type="button" />
          ) : null}
          {placeHours(day.entries).filter((place) => place.end > shown.from * 60).map((
            { end, lane, lanes, span, start },
          ) => (
            <Block entry={span} key={span.key} short={end - start < ONE_LINE_MINUTES} style={{
              height: `calc(${((end - start) / 60 / shown.count) * 100}% - 1px)`,
              left: `${(lane / lanes) * 100}%`,
              top: top(start),
              width: `${100 / lanes}%`,
            }}>
              <b>{span.title}</b><small>{span.time}</small>
            </Block>
          ))}
          {day.today && nowMinutes !== undefined && nowMinutes >= shown.from * 60 && nowMinutes <= shown.to * 60
            ? <span aria-hidden="true" className="fam-now" style={{ top: top(nowMinutes) }} /> : null}
        </div>
      ))}
    </div>
  )
}
