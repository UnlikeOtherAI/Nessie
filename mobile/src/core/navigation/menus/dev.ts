import type { T3SessionList } from '@nessie/schemas/dev-machines'
import {
  defineMenu, markCurrent, menuFold, menuRow, type MenuEntry, type MenuInput, type MenuRead,
} from '../menu-model'
import { fieldsOf, ReadRefusedError, rowsOf, textOf } from '../read'
import { reportedIn, reportedSections, type ReportedSession } from './dev-reported'
import { t3ListsIn, t3Section, t3Write } from './dev-t3'

const DEV_ROOT = '/dev'

type Ticket = { id: string; key: string; title: string; stage: string; reason: string }

const ticketsIn = (value: unknown): Ticket[] => rowsOf(fieldsOf(value).items).flatMap(item => {
  const [id, title] = [textOf(item.taskId), textOf(item.title)]
  return id && title
    ? [{ id, title, key: textOf(item.key), stage: textOf(item.stage), reason: textOf(item.stageReason) }] : []
})

/** A code this build has no words for is left out: the ticket's own page explains it. */
const worded = (words: Readonly<Record<string, string>>, code: string): string | undefined =>
  Object.hasOwn(words, code) ? words[code] : undefined

const ticketRow = (ticket: Ticket, { copy }: MenuInput): MenuEntry => menuRow(
  `dev-ticket-${ticket.id}`, ticket.title, `/dev/work/${ticket.id}`, {
    icon: 'code',
    hint: [ticket.key, worded(copy.dev.reasons, ticket.reason) ?? worded(copy.dev.stages, ticket.stage)]
      .filter(Boolean).join(' · '),
  })

type DevData = { tickets: Ticket[]; t3: T3SessionList[]; reported: ReportedSession[] }

/** What Codex and Claude reported is listed only where the team has those sessions on. */
const readReported = async (get: MenuRead): Promise<ReportedSession[]> =>
  fieldsOf(await get('/api/v1/executors/dev/features')).otherSessions === true
    ? reportedIn(await get('/api/v1/executors/executor-sessions/catalog?source=all&limit=100'))
    : []

/** Dev's pages, then the tickets being developed and the coding sessions, the ones waiting for the person first. */
export const devMenu = defineMenu<DevData>({
  id: 'dev',
  root: DEV_ROOT,
  read: async (get, _input, previous) => {
    const cached = <T>(rows: T[] | undefined) => (error: unknown) =>
      error instanceof ReadRefusedError && [401, 403, 404, 410].includes(error.status) ? [] : rows ?? []
    const [tickets, t3, reported] = await Promise.all([
      get('/api/v1/executors/dev/work?view=open').then(ticketsIn, cached(previous?.tickets)),
      get('/api/v1/executors/dev/machines/t3-sessions').then(t3ListsIn, cached(previous?.t3)),
      readReported(get).catch(cached(previous?.reported)),
    ])
    return { tickets, t3, reported }
  },
  act: (command, data, input) => t3Write(command, data?.t3 ?? [], input),
  draw: (data, input) => {
    const tickets = data?.tickets ?? []
    const { dev } = input.copy
    const waiting = tickets.filter(ticket => ticket.stage === 'needs_you')
    const rest = tickets.filter(ticket => ticket.stage !== 'needs_you')
    const group = (id: string, title: string, items: MenuEntry[]) =>
      items.length ? menuFold({ id, title, rows: items }, input) : []
    const tools = [
      menuRow('dev-work', dev.work, input.besideList ? DEV_ROOT : '/dev/work', { icon: 'code' }),
      menuRow('dev-machines', dev.machines, '/dev/machines', { icon: 'computer' }),
      menuRow('dev-builderella', dev.builderella, '/dev/builderella', { icon: 'code' }),
      menuRow('dev-failing-ci', dev.ci, '/dev/failing-ci', { icon: 'list' }),
      menuRow('dev-deeptest', dev.deepTest, '/dev/deeptest', { icon: 'shieldAlert' }),
      menuRow('dev-model-preferences', dev.modelPreferences, '/dev/model-preferences', { icon: 'listOrdered' }),
    ]
    const hasThreads = data?.t3.some(list => list.enabled && !list.serviceOnly && list.snapshot?.rows.length)
    const sessions = t3Section(data?.t3 ?? [], input)
    return { id: 'dev', label: dev.title, entries: markCurrent([
      ...(hasThreads ? sessions : []),
      ...(hasThreads ? menuFold({ id: 'dev-tools', title: dev.t3.tools, rows: tools,
        startsOpen: Boolean(input.current && !input.current.startsWith('/dev/t3/')) }, input) : tools),
      ...group('dev-needs-you', dev.needsYou, waiting.map(ticket => ticketRow(ticket, input))),
      ...(rest.length ? menuFold({ id: 'dev-tickets', title: dev.tickets, startsOpen: !hasThreads,
        count: { value: rest.length, label: String(rest.length) }, rows: rest.map(ticket => ticketRow(ticket, input)),
      }, input) : []),
      ...(!hasThreads ? sessions : []),
      ...reportedSections(data?.reported ?? [], (data?.t3 ?? []).some(list => list.snapshot?.rows.length), input),
    ], input.current) }
  },
})
