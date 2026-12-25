import type { ReactNode } from 'react'
import {
  AlertTriangle, Briefcase, Car, CalendarClock, CircleHelp, Flag, Palmtree, SquareCheckBig, UserPlus, X,
} from 'lucide-react'

import type { PersonColour } from '../team-calendar/days'
import type { PlanEntry } from './plan-entries'

/** One picture for each kind of thing on a calendar, the same on every view of it. */
export const KIND_ICON = {
  event: CalendarClock, shift: Briefcase, journey: Car, block: SquareCheckBig,
  busy: CalendarClock, due: Flag, off: Palmtree,
} as const satisfies Record<PlanEntry['kind'], unknown>

export const KindIcon = ({ kind, size = 12 }: { kind: PlanEntry['kind']; size?: number }) => {
  const Icon = KIND_ICON[kind]
  return <Icon aria-hidden="true" className="cal-kind" size={size} strokeWidth={2} />
}

export type ChipMarks = {
  /** Something about the plan to look at. */
  warning?: string | undefined
  /** The reader is asked whether they can. */
  unanswered?: string | undefined
  /** The reader said they cannot. */
  declined?: string | undefined
  /** People it still needs. */
  open?: string | undefined
}
export const Marks = ({ warning, unanswered, declined, open }: ChipMarks) => (
  <>
    {open ? <span className="cal-mark" data-mark="open" title={open}>
      <UserPlus aria-hidden="true" size={12} strokeWidth={2.2} /><span className="cal-sr">{open}</span></span> : null}
    {unanswered ? <span className="cal-mark" data-mark="ask" title={unanswered}>
      <CircleHelp aria-hidden="true" size={12} strokeWidth={2.2} /><span className="cal-sr">{unanswered}</span></span> : null}
    {declined ? <span className="cal-mark" title={declined}>
      <X aria-hidden="true" size={12} strokeWidth={2.4} /><span className="cal-sr">{declined}</span></span> : null}
    {warning ? <span className="cal-mark" data-mark="warning" title={warning}>
      <AlertTriangle aria-hidden="true" size={12} strokeWidth={2.2} /><span className="cal-sr">{warning}</span></span> : null}
  </>
)

/** The attributes every drawing of an entry carries, so one set of rules in calendar.css colours them all. */
export const entryLook = (entry: Pick<PlanEntry, 'kind' | 'draft' | 'free' | 'done' | 'away'>, colour?: PersonColour | null) => ({
  'data-kind': entry.away && entry.kind !== 'off' ? 'off' : entry.kind,
  'data-draft': entry.draft ? '' : undefined,
  'data-free': entry.free ? '' : undefined,
  'data-done': entry.done ? '' : undefined,
  'data-person-colour': colour ?? undefined,
})

/** What an entry says in one line: its picture, its time when it has one, and what it is. */
export const EntryLine = ({ entry, time, marks }: {
  entry: PlanEntry
  time?: string | undefined
  marks?: ReactNode
}) => (
  <>
    <KindIcon kind={entry.kind} />
    {time ? <span className="cal-time">{time}</span> : null}
    <span className="cal-title">{entry.title}</span>
    {marks}
  </>
)
