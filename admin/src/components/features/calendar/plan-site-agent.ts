import type { SiteAgentCapabilityDefinition } from '@nessie/site-agent-browser'
import type { NessieEventKind } from '@nessie/schemas'

import { dayOfKey } from '../team-calendar/days'
import { PLAN_VIEWS, SHIFT_ROWS, type PlanView, type ShiftRowsBy } from './calendar-address'
import type { EventStart } from './event-form'
import type { PlanEntry } from './plan-entries'
import type { CalendarWords } from './useCalendarWords'

/**
 * The page tools (WebMCP) of the Calendar's Mine and Shifts: what is drawn,
 * read as values, and what their controls do that a generic click cannot name
 * (docs/standards/nessie-calendars.md → "Tools for programs"). They hold
 * nothing the page does not already show the reader. They save nothing: a new
 * event opens in the dialog, filled in, and its own button adds it.
 *
 * References are leases minted by an inspection, and end when the page shows
 * something else.
 */

/** One line of what is drawn, with the words the page says about it. */
export type PlanItem = {
  entry: PlanEntry
  people?: readonly string[]
  /** What the plan warns about, as it says it. */
  warning?: string | undefined
  /** How many people it still needs. */
  open?: number | undefined
}
export type PlanSnapshot = {
  part: 'mine' | 'shifts'
  view: PlanView
  from: string
  to: string
  items: readonly PlanItem[]
  /** Shifts only: one row for each of these. */
  by?: ShiftRowsBy
  /** Shifts only: the reader may plan them. */
  canPlan?: boolean
  /** Mine only: tickets due soon that have no time set aside yet. */
  toPlan?: readonly { id: string; title: string; projectId: string | null; due: string | null }[]
}
export type PlanPageTools = {
  /** What the page shows now; null while it shows nothing a tool may read. */
  snapshot: () => PlanSnapshot | null
  show: (change: { view?: PlanView; day?: Date; by?: ShiftRowsBy }) => void
  open: (entry: PlanEntry) => void
  /** Open the dialog that adds, filled in as far as it is known. */
  begin: (start: { kind: NessieEventKind; start: Date; end: Date } & Partial<EventStart>) => void
}

const MAX_ITEMS = 200
/** The kinds a person starts from each part. A journey to a shift is made by the shift itself. */
const NEW_KINDS = { mine: ['event', 'block', 'journey'], shifts: ['shift', 'event', 'journey'] } as const
const reference = { type: 'string', minLength: 1, maxLength: 80 }
const schema = (properties: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  type: 'object', properties, additionalProperties: false, ...extra,
})
const annotations = (readOnlyHint: boolean) => ({ readOnlyHint, consequentialHint: false, untrustedContentHint: true })
const failed = (error: string) => ({ status: 'failed', error })
const instantOf = (value: unknown): Date | null => {
  const date = typeof value === 'string' ? new Date(value) : null
  return date && Number.isFinite(date.getTime()) ? date : null
}

type Lease = { kind: 'entry'; entry: PlanEntry } | { kind: 'ticket'; ticket: NonNullable<PlanSnapshot['toPlan']>[number] }

/** The people an entry names, for the page's own words; none for one that is everybody's or nobody's. */
export const namesOn = (
  entry: PlanEntry, people: readonly { userId: string; displayName: string | null; self?: boolean }[],
  words: Pick<CalendarWords, 'nameOf'>,
): string[] => (entry.event?.attendees ?? []).map((id) => words.nameOf(people.find((person) => person.userId === id)))

const itemOf = ({ entry, people, warning, open }: PlanItem) => ({
  title: entry.title, kind: entry.kind,
  start: entry.start.toISOString(), end: entry.end.toISOString(), allDay: entry.allDay,
  ...(entry.where ? { where: entry.where } : {}),
  ...(entry.event?.project ? { project: entry.event.project.name } : {}),
  ...(entry.event?.crew ? { crew: entry.event.crew.name } : {}),
  ...(people && people.length > 0 ? { people } : {}),
  ...(open ? { stillNeeds: open } : {}),
  ...(entry.draft ? { draft: true } : {}), ...(entry.done ? { done: true } : {}), ...(entry.away ? { away: true } : {}),
  ...(entry.free ? { free: true } : {}), ...(entry.unanswered ? { waitsForYourAnswer: true } : {}),
  ...(entry.declined ? { youSaidNo: true } : {}),
  ...(warning ? { warning } : {}),
})

export const createPlanCapabilities = (page: PlanPageTools): SiteAgentCapabilityDefinition[] => {
  const leases = new Map<string, Lease>()
  let leasedFrom: PlanSnapshot | null = null
  const lease = (target: Lease): string => {
    const ref = crypto.randomUUID()
    leases.set(ref, target)
    return ref
  }
  /** A reference holds only while the page still shows what was inspected. */
  const resolve = (ref: unknown): Lease | null =>
    (typeof ref === 'string' && page.snapshot() === leasedFrom ? leases.get(ref) ?? null : null)
  const release = () => { leases.clear(); leasedFrom = null }

  return [{
    name: 'calendar_inspect',
    description: 'Read the Calendar as it is on screen. On Mine: everything on the reader’s own days, from every '
      + 'source, and the tickets still waiting for time (`toPlan`). On Shifts: every shift, journey and event of the '
      + 'days shown, who is on each, how many people it still needs and what the plan warns about; a `draft` is told '
      + 'to nobody yet. References are temporary; inspect again after any change.',
    inputSchema: schema({}), annotations: annotations(true),
    execute: () => {
      const shown = page.snapshot()
      if (!shown) return failed('current_calendar_required')
      release()
      leasedFrom = shown
      return {
        status: 'observed', part: shown.part, view: shown.view, from: shown.from, to: shown.to,
        ...(shown.by ? { rows: shown.by } : {}), ...(shown.canPlan === undefined ? {} : { canPlan: shown.canPlan }),
        items: shown.items.slice(0, MAX_ITEMS).map((item) => ({ ref: lease({ kind: 'entry', entry: item.entry }), ...itemOf(item) })),
        ...(shown.items.length > MAX_ITEMS ? { moreItems: shown.items.length - MAX_ITEMS } : {}),
        ...(shown.toPlan ? {
          toPlan: shown.toPlan.map((ticket) => ({
            ref: lease({ kind: 'ticket', ticket }), title: ticket.title, ...(ticket.due ? { due: ticket.due } : {}),
          })),
        } : {}),
      }
    },
  }, {
    name: 'calendar_show',
    description: 'Choose what the Calendar shows, as its own controls do: a day, a week, a month or a list, the day '
      + 'it starts from and, on Shifts, what there is one row for. Nothing is saved or sent. Inspect again afterwards.',
    inputSchema: schema({
      view: { type: 'string', enum: [...PLAN_VIEWS] },
      day: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'A local date, YYYY-MM-DD.' },
      rows: { type: 'string', enum: [...SHIFT_ROWS] },
    }, { minProperties: 1 }),
    annotations: annotations(false),
    execute: (args) => {
      const shown = page.snapshot()
      if (!shown) return failed('current_calendar_required')
      const change: Parameters<PlanPageTools['show']>[0] = {}
      if (args.view !== undefined) {
        const view = PLAN_VIEWS.find((candidate) => candidate === args.view)
        if (!view) return failed('calendar_view_unknown')
        change.view = view
      }
      if (args.day !== undefined) {
        const day = typeof args.day === 'string' ? dayOfKey(args.day) : null
        if (!day) return failed('calendar_day_invalid')
        change.day = day
      }
      if (args.rows !== undefined) {
        const by = SHIFT_ROWS.find((candidate) => candidate === args.rows)
        if (!by || shown.part !== 'shifts') return failed('calendar_rows_unknown')
        change.by = by
      }
      if (Object.keys(change).length === 0) return failed('calendar_change_required')
      release()
      page.show(change)
      return { status: 'dispatched' }
    },
  }, {
    name: 'calendar_open',
    description: 'Open one thing from calendar_inspect, as pressing it does: a shift, journey or event opens its own '
      + 'page, with who is on it, where, for which project, ticket and customer, and its answers.',
    inputSchema: schema({ ref: reference }, { required: ['ref'] }), annotations: annotations(false),
    execute: (args) => {
      const target = resolve(args.ref)
      if (target?.kind !== 'entry') return failed('current_calendar_reference_required')
      if (!target.entry.to) return failed('calendar_item_has_no_page')
      release()
      page.open(target.entry)
      return { status: 'dispatched' }
    },
  }, {
    name: 'calendar_new',
    description: 'Open the dialog that adds to the calendar, with the kind and the time filled in: on Mine an event, '
      + 'time set aside (`block`) or a journey; on Shifts a shift too, for a person who may plan them. `ticket` (a '
      + 'reference from `toPlan`) sets time aside for that ticket. Nothing is added until the dialog’s own button is pressed.',
    inputSchema: schema({
      kind: { type: 'string', enum: ['shift', 'event', 'block', 'journey'] },
      start: { type: 'string', maxLength: 40, description: 'An ISO 8601 time with its offset.' },
      end: { type: 'string', maxLength: 40, description: 'An ISO 8601 time with its offset.' },
      title: { type: 'string', maxLength: 200 },
      ticket: reference,
    }, { required: ['kind', 'start', 'end'] }),
    annotations: annotations(false),
    execute: (args) => {
      const shown = page.snapshot()
      if (!shown) return failed('current_calendar_required')
      const kinds: readonly NessieEventKind[] = NEW_KINDS[shown.part]
      const kind = kinds.find((candidate) => candidate === args.kind)
      if (!kind || (shown.part === 'shifts' && !shown.canPlan)) return failed('calendar_kind_not_allowed')
      const [start, end] = [instantOf(args.start), instantOf(args.end)]
      if (!start || !end || end <= start) return failed('calendar_time_invalid')
      const about = args.ticket === undefined ? null : resolve(args.ticket)
      if (args.ticket !== undefined && about?.kind !== 'ticket') return failed('current_calendar_reference_required')
      const ticket = about?.kind === 'ticket' ? about.ticket : null
      const title = typeof args.title === 'string' && args.title.trim() ? args.title.trim() : ticket?.title
      release()
      page.begin({
        kind, start, end, ...(title ? { title } : {}),
        ...(ticket ? { task: { id: ticket.id, title: ticket.title }, projectId: ticket.projectId ?? '' } : {}),
      })
      return { status: 'dispatched' }
    },
  }]
}
