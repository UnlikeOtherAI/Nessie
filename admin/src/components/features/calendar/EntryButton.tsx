import { useDraggable } from '@dnd-kit/core'

import { EntryLine, entryLook, Marks } from './EntryChip'
import type { PlanEntry } from './plan-entries'
import { dayKey } from '../team-calendar/days'
import type { CalendarWords } from './useCalendarWords'
import type { PlanDragged } from './usePlanDrag'

/** What an entry is, for somebody who cannot see where it is drawn. */
export const entryLabel = (entry: PlanEntry, words: CalendarWords): string =>
  [entry.title, words.when(entry.start, entry.end, entry.allDay), entry.where].filter(Boolean).join(', ')

/** One entry on one line: in a month's day and along the top of a week. Dragged to another day where it may be. */
export const EntryButton = ({ entry, day, words, warning, onOpen }: {
  entry: PlanEntry
  /** The day this drawing of it is on: an entry over several days is drawn on each. */
  day: Date
  words: CalendarWords
  warning?: string | undefined
  onOpen: (entry: PlanEntry, anchor: HTMLElement) => void
}) => {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `line:${dayKey(day)}:${entry.id}`, data: { type: 'entry', entry } satisfies PlanDragged, disabled: !entry.canChange,
  })
  const starts = dayKey(entry.start) === dayKey(day)
  return (
    <button
      {...(entry.canChange ? listeners : {})}
      aria-label={entryLabel(entry, words)}
      className="cal-line" data-dragging={isDragging ? '' : undefined} data-movable={entry.canChange ? '' : undefined}
      onClick={(event) => { event.stopPropagation(); onOpen(entry, event.currentTarget) }}
      ref={setNodeRef} tabIndex={attributes.tabIndex} type="button" {...entryLook(entry)}
    >
      <EntryLine
        entry={entry}
        marks={<Marks declined={entry.declined ? words.t('standing.declined') : undefined} 
          unanswered={entry.unanswered ? words.t('mark.unanswered') : undefined} warning={warning} />}
        time={entry.allDay || !starts ? undefined : words.time.format(entry.start)}
      />
    </button>
  )
}
