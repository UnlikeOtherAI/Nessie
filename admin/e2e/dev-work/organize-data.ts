import { T3ThreadOrganizeSchema, type T3SessionList, type T3ThreadOrganize,
  type T3ThreadOrganizeState, type T3ThreadOrganizeResult } from '@nessie/schemas'
import { devWorkDetails } from '../dev/work-data'

const cornflower = { id: 'checkout', name: 'Checkout rewrite', color: 'blue' as const }
const ticketId = '10000000-0000-4000-8000-000000000002'
const title = (id: string, name: string) => {
  const at = new Date().toISOString()
  return { id, title: name, running: false, updatedAt: at, activityAt: at, status: 'ready' as const,
    canOrganize: true, supportsGroups: true, supportsArchive: true, ticketHold: null }
}
export function createOrganizeAnswers(scenario: string) {
  const at = new Date().toISOString()
  const seed: T3SessionList[] = [{
    executorId: '20000000-0000-4000-8000-000000000001', label: 'Studio Mac', available: true,
    enabled: true, serviceOnly: false, snapshotSequence: '1', snapshot: { observedAt: at, supportsGroups: true, supportsArchive: true,
      environmentId: '21000000-0000-4000-8000-000000000001', more: false, rows: [
        { ...title('review-checkout', 'Review checkout'), status: 'approval', group: cornflower, pinned: true, pinnedAt: at },
        title('check-logs', 'Check webhook logs'),
        { ...title('retry-webhook', 'Retry webhook'), snoozedUntil: new Date(Date.now() + 3600_000).toISOString() },
        { ...title('review-audit', 'Review audit'), settled: true, settledAt: at },
        { ...title('old-build', 'Old build'), archived: true, archivedAt: at },
      ] },
  }, {
    executorId: '20000000-0000-4000-8000-000000000002', label: 'Maxis', available: true,
    enabled: true, serviceOnly: false, snapshot: { observedAt: at, supportsGroups: true, supportsArchive: true,
      environmentId: '21000000-0000-4000-8000-000000000002', more: false, rows: [
        { ...title('update-cart', 'Update cart'), group: cornflower },
      ] },
  }]
  if (scenario === 'queue') seed[0]!.snapshot!.rows = Array.from({ length: 5 }, (_, index) =>
    title('queue-' + index, 'Queued session ' + (index + 1)))
  let stale: typeof seed | undefined
  let delivery = Promise.resolve<unknown>(undefined)
  if (scenario === 'no-groups') for (const list of seed) for (const row of list.snapshot!.rows) delete row.group
  if (scenario === 'unsupported' || scenario === 'groups-disabled') {
    const snapshot = seed[0]!.snapshot!
    snapshot.supportsArchive = scenario === 'groups-disabled'
    snapshot.groupsAvailability = scenario === 'groups-disabled' ? 'disabled' : 'unsupported'
    snapshot.supportsGroups = false
    snapshot.rows = snapshot.rows.filter(row => !row.archived).map(row => ({
      ...row, supportsArchive: snapshot.supportsArchive, supportsGroups: false,
      groupsAvailability: snapshot.groupsAvailability,
    }))
  }
  const ticket = structuredClone(devWorkDetails[ticketId]!)
  const currentWriter = ticket.sessions.find(session => session.role === 'implementer')
  for (const session of ticket.sessions) {
    const main = session === currentWriter
    session.state = main ? 'working' : 'paused'
    if (!main) {
      session.role = 'implementer'
      session.title = 'Superseded column menu session'
      if (currentWriter?.lineage) session.lineage = { ...currentWriter.lineage, active: false, generation: 1 }
    }
    session.organize = { canOrganize: true, supportsArchive: true, supportsGroups: true,
      ticketHold: main ? { taskId: ticketId, key: ticket.key } : null }
  }
  return (pathname: string, searchParams: URLSearchParams, init?: RequestInit): unknown => {
    if (pathname === '/api/v1/executors/dev/machines/t3-sessions') {
      const id = searchParams.get('executorId')
      const lists = stale ?? seed
      stale = undefined
      // The computers stopped answering: `restore.mjs` checks that the last list stays.
      if (sessionStorage.getItem('sleep-dev')) {
        return { data: lists.map(list => ({ ...list, available: false, snapshot: null })) }
      }
      return { data: id ? lists.filter(list => list.executorId === id) : lists }
    }
    if (pathname === `/api/v1/executors/dev/work/${ticketId}`) return { data: ticket }
    const ticketAction = /^\/api\/v1\/executors\/dev\/sessions\/([^/]+)\/organize$/.exec(pathname)
    if (ticketAction) {
      const session = ticket.sessions.find(candidate => candidate.id === ticketAction[1])
      if (!session?.organize) return { data: { ok: false, code: 'gone' } satisfies T3ThreadOrganizeResult }
      const parsed = T3ThreadOrganizeSchema.safeParse(JSON.parse(String(init?.body ?? '{}')))
      if (!parsed.success) return { data: { ok: false, code: 'refused' } satisfies T3ThreadOrganizeResult }
      if (session.organize.ticketHold && ['settle', 'archive'].includes(parsed.data.action)) {
        const data: T3ThreadOrganizeResult = {
          ok: false, code: 'ticket_hold', ticketHold: session.organize.ticketHold,
        }
        return { data }
      }
      const observedAt = new Date().toISOString()
      const fields = applyOrganize(parsed.data, observedAt)
      session.organize = { ...session.organize, ...fields }
      return { data: { ok: true, observedAt,
        row: { ...title(session.id, session.title), ...session.organize },
      } satisfies T3ThreadOrganizeResult }
    }
    const match = /^\/api\/v1\/executors\/([^/]+)\/t3-sessions\/([^/]+)\/organize$/.exec(pathname)
    if (!match) return undefined
    if (scenario === 'lost') return Promise.reject(new TypeError('The connection closed.'))
    const respond = () => new Promise(resolve => setTimeout(() => {
      const list = seed.find(item => item.executorId === match[1])
      const snapshot = list?.snapshot
      const row = snapshot?.rows.find(item => item.id === match[2])
      const parsed = T3ThreadOrganizeSchema.safeParse(JSON.parse(String(init?.body ?? '{}')))
      const failed = (code: 'gone' | 'unknown' | 'offline') =>
        resolve({ data: { ok: false, code } satisfies T3ThreadOrganizeResult })
      if (!row || !snapshot || !list || !parsed.success) return failed('gone')
      if (scenario === 'unknown' || scenario === 'offline') return failed(scenario)
      const input = parsed.data
      const observedAt = new Date().toISOString()
      if (input.action === 'unpin') stale = structuredClone(seed)
      Object.assign(row, applyOrganize(input, observedAt))
      snapshot.observedAt = observedAt
      list.snapshotSequence = (BigInt(list.snapshotSequence ?? '0') + 1n).toString()
      const data: T3ThreadOrganizeResult = { ok: true, observedAt, row, snapshotSequence: list.snapshotSequence }
      resolve({ data })
    }, scenario === 'queue' ? 1_400 : 150))
    if (scenario === 'queue') return delivery = delivery.then(respond)
    return respond()
  }
}

function applyOrganize(input: T3ThreadOrganize, observedAt: string): T3ThreadOrganizeState {
  const row: T3ThreadOrganizeState = {}
  if (input.action === 'archive' || input.action === 'unarchive') {
    row.archived = input.action === 'archive'
    if (row.archived) row.archivedAt = observedAt
    else row.archivedAt = null
  } else if (input.action === 'settle' || input.action === 'unsettle') {
    row.settled = input.action === 'settle'
    row.settledAt = row.settled ? observedAt : null
  } else if (input.action === 'pin' || input.action === 'unpin') {
    row.pinned = input.action === 'pin'
    row.pinnedAt = row.pinned ? observedAt : null
  } else if (input.action === 'snooze') row.snoozedUntil = input.snoozedUntil
  else if (input.action === 'unsnooze') row.snoozedUntil = null
  else if (input.action === 'group') row.group = input.group
  else if (input.action === 'ungroup') row.group = null
  else if (input.action === 'create_group') row.group = { id: 'new-group', name: input.name }
  return row
}
