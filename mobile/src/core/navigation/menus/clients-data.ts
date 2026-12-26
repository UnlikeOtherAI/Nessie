import type { MenuInput, MenuRead } from '../menu-model'
import { countOf, fieldsOf, rowsOf, textOf, type Fields } from '../read'

export type Account = {
  id: string; label: string; provider: string; mailbox: string; personal: boolean
}
export type Mailbox = {
  id: string; source: string; label: string; address: string; shared: boolean
  problem: 'reconnect' | 'off' | 'no-access' | null
}
export type Named = { id: string; name: string }
/** A lifecycle stage of the Clients menu. `mark` is a shipped sales stage's face and `icon` a team's own mark. */
export type Stage = { key: string; label: string; count: number; mark?: string; icon?: string; color?: string }
export type InboxCounts = { all: number; mine: number; unassigned: number }

export type ClientsData = {
  accounts: Account[]
  teams: Named[]
  hasCrm: boolean
  counts: InboxCounts
  /** Open conversations of each team, only while there is more than one to tell apart. */
  teamCounts: Readonly<Record<string, number>>
  attention: Readonly<Record<string, number>>
  contacts: { unlinked: number; suggestions: number }
  lists: (Named & { count: number })[]
  mailboxes: Mailbox[]
  calendars: { accounts: Named[]; kept: Named[] }
  numbers: { endpointId: string; address: string }[]
  outbox: { counts: Readonly<Record<string, number>>; stages: Stage[]; inboxStages: Stage[] }
  /** The people of each lifecycle stage; read while the row is open. */
  people: { teamId: string; stages: Stage[] } | null
}

export const PEOPLE_FOLD = 'records'

export const NO_CLIENTS_DATA: ClientsData = {
  accounts: [], teams: [], hasCrm: false, counts: { all: 0, mine: 0, unassigned: 0 }, teamCounts: {}, attention: {},
  contacts: { unlinked: 0, suggestions: 0 }, lists: [], mailboxes: [], calendars: { accounts: [], kept: [] },
  numbers: [], outbox: { counts: {}, stages: [], inboxStages: [] }, people: null,
}

const tallies = (value: unknown): Record<string, number> =>
  Object.fromEntries(Object.entries(fieldsOf(value)).map(([key, count]) => [key, countOf(count)]))

const stagesIn = (value: unknown): Stage[] => rowsOf(value).flatMap(stage => textOf(stage.key)
  ? [{ key: textOf(stage.key), label: textOf(stage.label), count: countOf(stage.count),
    ...(textOf(stage.mark) ? { mark: textOf(stage.mark) } : {}),
    ...(textOf(stage.icon) ? { icon: textOf(stage.icon) } : {}),
    ...(textOf(stage.color) ? { color: textOf(stage.color) } : {}) }] : [])

/** A website chat nobody has put on a page yet is set-up work, listed in Admin and not in the Inbox. */
const waitsForItsWebsite = (endpoint: Fields): boolean =>
  endpoint.provider === 'web' && endpoint.activatedAt === null && endpoint.status !== 'disconnected'

const mailboxIn = (row: Fields): Mailbox => ({
  id: textOf(row.id), source: textOf(row.source), label: textOf(row.label) || textOf(row.address),
  address: textOf(row.address), shared: row.scope === 'shared',
  problem: row.canRead === true ? null : row.status === 'needs_reauthorization' ? 'reconnect'
    : row.status === 'disabled' ? 'off' : 'no-access',
})

type Step = (data: ClientsData) => ClientsData

/** Each read changes its own part, so a failed one leaves the rest of the list as it was. */
const reads = (get: MenuRead, input: MenuInput): Promise<Step>[] => {
  const directory = async (): Promise<Step> => {
    const [endpoints, authorities] = await Promise.all([
      get('/api/v1/comms/endpoints'), get('/api/v1/comms/crm-authorities'),
    ])
    const rows = rowsOf(fieldsOf(endpoints).endpoints)
    const owning = new Set(rows.map(row => textOf(row.teamId)))
    const teams = rowsOf(fieldsOf(authorities).teams).filter(team => owning.has(textOf(team.id)))
      .map(team => ({ id: textOf(team.id), name: textOf(team.name) }))
    const countOfTeam = async ({ id }: Named): Promise<[string, number]> => {
      const answer = await get(`/api/v1/comms/conversations/counts?teamId=${encodeURIComponent(id)}`)
      return [id, tallies(answer).all ?? 0]
    }
    const counted = teams.length < 2 ? [] : await Promise.allSettled(teams.map(countOfTeam))
    const accounts = rows.filter(row => row.canRead === true && !waitsForItsWebsite(row)).map(row => ({
      id: textOf(row.id), label: textOf(row.label), provider: textOf(row.provider),
      mailbox: textOf(row.mailboxConnectionId), personal: row.audience === 'personal',
    }))
    return data => ({
      ...data, accounts, teams, hasCrm: rowsOf(fieldsOf(authorities).authorities).length > 0,
      teamCounts: { ...data.teamCounts, ...Object.fromEntries(counted.flatMap(read =>
        read.status === 'fulfilled' ? [read.value] : [])) },
    })
  }
  const part = async (path: string, change: (answer: unknown, data: ClientsData) => ClientsData): Promise<Step> => {
    const answer = await get(path)
    return data => change(answer, data)
  }
  const people = async (): Promise<Step> => {
    const [stages, lifecycle] = await Promise.all([
      get('/api/v1/comms/overview/stages'), get('/api/v1/comms/overview/lifecycle'),
    ])
    const counts = new Map(stagesIn(fieldsOf(lifecycle).stages).map(stage => [stage.key, stage.count]))
    const { state, teamId } = fieldsOf(stages)
    return data => ({ ...data, people: state !== 'ready' ? null : {
      teamId: textOf(teamId),
      stages: stagesIn(fieldsOf(stages).stages).map(stage => ({ ...stage, count: counts.get(stage.key) ?? 0 })),
    } })
  }
  return [
    directory(),
    part('/api/v1/comms/conversations/counts', (answer, data) => {
      const { all = 0, mine = 0, unassigned = 0 } = tallies(answer)
      return { ...data, counts: { all, mine, unassigned } }
    }),
    part('/api/v1/comms/conversations/account-attention', (answer, data) => ({
      ...data, attention: Object.fromEntries(rowsOf(answer).map(row => [textOf(row.endpointId), countOf(row.count)])),
    })),
    part('/api/v1/comms/contacts/counts', (answer, data) => {
      const { unlinked = 0, suggestions = 0 } = tallies(answer)
      return { ...data, contacts: { unlinked, suggestions } }
    }),
    part('/api/v1/comms/contact-lists', (answer, data) => ({
      ...data, lists: rowsOf(fieldsOf(answer).lists)
        .map(list => ({ id: textOf(list.id), name: textOf(list.name), count: countOf(list.count) })),
    })),
    part('/api/v1/comms/mail/accounts', (answer, data) => ({ ...data, mailboxes: rowsOf(answer).map(mailboxIn) })),
    part('/api/v1/comms/calendars', (answer, data) => ({ ...data, calendars: {
      accounts: rowsOf(fieldsOf(answer).accounts).map(row => ({ id: textOf(row.id), name: textOf(row.account) })),
      // The calendar the shifts are on is the Shifts row already.
      kept: rowsOf(fieldsOf(answer).calendars).filter(row => row.schedule !== true)
        .map(row => ({ id: textOf(row.id), name: textOf(row.name) })),
    } })),
    part('/api/v1/comms/sms/numbers?audience=personal', (answer, data) => ({
      ...data, numbers: rowsOf(answer).map(row =>
        ({ endpointId: textOf(row.endpointId), address: textOf(row.address) })).filter(row => row.endpointId),
    })),
    part('/api/v1/comms/outbox/summary', (answer, data) => {
      const summary = fieldsOf(answer)
      return { ...data, outbox: { counts: tallies(summary.counts),
        stages: stagesIn(summary.lifecycle), inboxStages: stagesIn(summary.inboxLifecycle) } }
    }),
    ...(input.expanded(PEOPLE_FOLD, false) ? [people()] : []),
  ]
}

export const readClients = async (
  get: MenuRead, input: MenuInput, previous: ClientsData = NO_CLIENTS_DATA,
): Promise<ClientsData> => {
  const settled = await Promise.allSettled(reads(get, input))
  const failed = settled.find((read): read is PromiseRejectedResult => read.status === 'rejected')
  if (failed && settled.every(read => read.status === 'rejected')) throw failed.reason
  return settled.reduce((data, read) => read.status === 'fulfilled' ? read.value(data) : data, previous)
}
