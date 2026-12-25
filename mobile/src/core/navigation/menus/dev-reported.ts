import { menuFold, menuRow, type MenuEntry, type MenuInput } from '../menu-model'
import { fieldsOf, rowsOf, textOf } from '../read'

const SOURCES = ['codex', 'claude', 'terminal'] as const
type Source = typeof SOURCES[number]

export type ReportedSession = {
  source: Source; computerId: string; id: string; title: string; computer: string
  status: string; updatedAt: string; waiting: 'approval' | 'input' | null; asks: number
}

/** What Codex, Claude and terminals reported, as the catalog lists it. */
export const reportedIn = (value: unknown): ReportedSession[] =>
  rowsOf(fieldsOf(value).sections).flatMap(section => {
    const source = SOURCES.find(name => name === textOf(section.source))
    if (!source || textOf(section.availability) !== 'reported') return []
    return rowsOf(section.rows).flatMap(row => {
      const [computerId, id] = [textOf(row.executorId), textOf(row.sessionId)]
      if (!computerId || !id) return []
      const pending = row.pending ? fieldsOf(row.pending) : null
      const answerable = pending?.answerable === true && row.shared !== true
      return [{
        source, computerId, id, title: textOf(row.title), computer: textOf(row.executorLabel),
        status: textOf(row.status), updatedAt: textOf(row.updatedAt),
        waiting: pending ? textOf(pending.kind) === 'approval' ? 'approval' as const : 'input' as const : null,
        asks: answerable && typeof pending?.count === 'number' ? pending.count : 0,
      }]
    })
  })

const row = (session: ReportedSession, input: MenuInput): MenuEntry => {
  const words = input.copy.dev.t3.status
  const state = session.waiting ? words[session.waiting]
    : session.status === 'working' || session.status === 'starting' ? words.working
      : session.status === 'failed' ? words.failed : ''
  const warning = Boolean(session.waiting) || session.status === 'failed'
  return menuRow(`dev-session-${session.source}-${session.computerId}-${session.id}`,
    session.title || input.copy.dev.untitled,
    `/dev/${encodeURIComponent(session.computerId)}/${encodeURIComponent(session.id)}?source=${session.source}`, {
      icon: 'code', depth: 1, hint: session.computer,
      badge: { value: session.asks, label: state },
      accessories: state ? [{ label: state, text: state, ...(warning ? { icon: 'circleAlert', warning } : {}) }] : [],
    })
}

const newestFirst = (left: ReportedSession, right: ReportedSession): number =>
  right.updatedAt.localeCompare(left.updatedAt)

const live = ({ waiting, status }: ReportedSession): boolean =>
  Boolean(waiting) || status === 'working' || status === 'starting'

/**
 * Beside T3 or each other, a section per program, newest first; a single
 * program alone keeps Working and Settled.
 */
export const reportedSections = (
  sessions: readonly ReportedSession[], besideT3: boolean, input: MenuInput,
): MenuEntry[] => {
  const present = SOURCES.filter(source => sessions.some(session => session.source === source))
  const fold = (id: string, title: string, rows: ReportedSession[], startsOpen: boolean): MenuEntry[] =>
    rows.length ? menuFold({ id, title, startsOpen, rows: rows.map(session => row(session, input)) }, input) : []
  if ((besideT3 ? 1 : 0) + present.length > 1) {
    return present.flatMap(source => {
      const rows = sessions.filter(session => session.source === source).sort(newestFirst)
      return fold(`dev-source-${source}`, `${input.copy.dev.sources[source]} · ${rows.length}`, rows, !besideT3)
    })
  }
  const words = input.copy.dev.t3
  return [
    ...fold('dev-working', words.working, sessions.filter(live)
      .sort((left, right) => Number(Boolean(right.waiting)) - Number(Boolean(left.waiting))
        || newestFirst(left, right)), true),
    ...fold('dev-settled', words.settled, sessions.filter(session => !live(session)).sort(newestFirst), false),
  ]
}
