import { T3ThreadOrganizeSchema, type T3SessionList, type T3ThreadOrganizeResult } from '@nessie/schemas'

const cornflower = { id: 'checkout', name: 'Checkout rewrite', color: 'blue' as const }
const title = (id: string, name: string) => {
  const at = new Date().toISOString()
  return { id, title: name, running: false, updatedAt: at, activityAt: at, status: 'ready' as const,
    canOrganize: true, supportsGroups: true, supportsArchive: true, ticketHold: null }
}
export function createOrganizeAnswers(scenario: string) {
  const at = new Date().toISOString()
  const seed: T3SessionList[] = [{
    executorId: '20000000-0000-4000-8000-000000000001', label: 'Studio Mac', available: true,
    enabled: true, serviceOnly: false, snapshot: { observedAt: at, supportsGroups: true, supportsArchive: true,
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
  if (scenario === 'no-groups') for (const list of seed) for (const row of list.snapshot!.rows) delete row.group
  if (scenario === 'unsupported') seed[0]!.snapshot!.rows[1]!.supportsGroups = false
  return (pathname: string, searchParams: URLSearchParams, init?: RequestInit): unknown => {
    if (pathname === '/api/v1/executors/dev/machines/t3-sessions') {
      const id = searchParams.get('executorId')
      return { data: id ? seed.filter(list => list.executorId === id) : seed }
    }
    const match = /^\/api\/v1\/executors\/([^/]+)\/t3-sessions\/([^/]+)\/organize$/.exec(pathname)
    if (!match) return undefined
    return new Promise(resolve => setTimeout(() => {
      const snapshot = seed.find(item => item.executorId === match[1])?.snapshot
      const row = snapshot?.rows.find(item => item.id === match[2])
      const parsed = T3ThreadOrganizeSchema.safeParse(JSON.parse(String(init?.body ?? '{}')))
      const failed = (code: 'gone' | 'unknown' | 'offline') =>
        resolve({ data: { ok: false, code } satisfies T3ThreadOrganizeResult })
      if (!row || !snapshot || !parsed.success) return failed('gone')
      if (scenario === 'unknown' || scenario === 'offline') return failed(scenario)
      const input = parsed.data
      const observedAt = new Date().toISOString()
      if (input.action === 'archive' || input.action === 'unarchive') {
        row.archived = input.action === 'archive'
        row.archivedAt = row.archived ? observedAt : null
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
      snapshot.observedAt = observedAt
      resolve({ data: { ok: true, observedAt, row } satisfies T3ThreadOrganizeResult })
    }, 350))
  }
}
