import { FamEntry } from '@nessie/family-ui'

import { entryColour, entryDiscs, useEntryWords } from './useEntryWords'
import type { FamilyPerson, WeekEntry } from './week'

/**
 * One entry as a row of a day's list: when, a stripe in the person's colour,
 * what and where, and the people it is for. `clash` says what it stands
 * against and `soon` how long until it starts. With `onOpen` it is a button.
 */
export const CalendarEntry = ({ clash, entry, now, onOpen, people, soon, timeFormat }: {
  clash?: string
  entry: WeekEntry
  now: Date
  onOpen?: () => void
  people: ReadonlyMap<string, FamilyPerson>
  soon?: string
  timeFormat: Intl.DateTimeFormat
}) => {
  const words = useEntryWords(people, timeFormat)(entry)
  return (
    <li data-testid="fcal-entry">
      <FamEntry
        clash={clash}
        colour={entryColour(words.faces)}
        done={entry.done}
        end={words.end}
        label={words.label}
        onOpen={onOpen}
        over={!entry.allDay && entry.kind !== 'item' && entry.end <= now}
        people={entryDiscs(words.faces)}
        place={entry.location}
        soon={soon}
        start={words.start}
        title={words.title}
      />
    </li>
  )
}
