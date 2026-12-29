// Dev for the installed app: the web suite's mock tickets, sessions and machines
// (admin/e2e/dev/work-data.ts), answered over HTTP on the loopback origin the app is
// built for. Writes change this copy, so a pause, a limit and a pin show their result.
import { createTabletNavigationFixtures } from '../../../admin/e2e/navigation/tablet-sidebar-fixtures.mjs'
import { createDevWorkAnswers } from '../../../admin/e2e/dev/work-answers.ts'
import { devMachines } from '../../../admin/e2e/dev/work-data.ts'
import { createExampleSession } from './session.mjs'

const TOKEN = 'Bearer connected-mail-e2e-token'
const ORGANIZATION = '22222222-0000-4000-8000-000000000001'

export function createNativeDevFixture() {
  const base = createTabletNavigationFixtures()
  let machines = structuredClone(devMachines)
  let empty = false
  let t3 = createSteeringSession(machines.machines)
  /** Every write the app or the page made, newest last: method and address only. */
  let writes = []
  const answers = () => createDevWorkAnswers({ empty: () => empty, machines: () => machines.machines, noT3: false })
  let answer = answers()

  const control = (method, action) => {
    if (method === 'POST' && action === 'reset') {
      machines = structuredClone(devMachines)
      empty = false
      t3 = createSteeringSession(machines.machines)
      writes = []
      answer = answers()
    } else if (method === 'POST' && (action === 'empty' || action === 'filled')) {
      empty = action === 'empty'
    } else if (method !== 'GET') return { status: 400, data: {} }
    return { status: 200, data: { empty, writes, steering: t3.counts(), machines: machines.machines.map(machine => ({
      id: machine.id, label: machine.label, pause: machine.pause, settings: machine.settings,
    })) } }
  }

  // The page's own Dev menu and monitor read these beside the ticket-first reads.
  const computers = () => empty ? [] : machines.machines.map(machine => ({
    id: machine.id, label: machine.label, status: machine.status,
    scope: { kind: machine.settings.kind === 'team' ? 'organization' : 'private', organizationId: ORGANIZATION },
    profiles: ['coding_session'], authorizationRevision: 1,
    viewerAccess: { kind: machine.viewer.owns ? 'owner' : 'team' },
    ...(machine.settings.kind === 'team' ? { sharedWithTeam: true } : {}),
    createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-01T00:00:00.000Z',
  }))

  const respond = async (route, request) => {
    const { pathname, search } = new URL(request.url())
    const method = request.method()
    const dev = t3.owns(pathname) || pathname.startsWith('/api/v1/executors/dev/') || /^\/api\/v1\/executors\/[^/]+\/dev-(?:settings|pause)$/.test(pathname)
    const executors = pathname === '/api/v1/executors' || pathname.startsWith('/api/v1/executors/executor-sessions')
      || (pathname.startsWith('/api/v1/executors/') && pathname.endsWith('/monitor'))
    if ((dev || executors) && request.headers().authorization !== TOKEN) {
      return route.fulfill({ status: 401, json: { error: { code: 'UNAUTHORIZED', message: 'Sign in again.' } } })
    }
    if (dev) {
      if (method !== 'GET') writes.push(method + ' ' + pathname)
      if (t3.owns(pathname)) return route.fulfill(t3.respond(pathname, request, empty))
      const result = answer(pathname + search, { method, body: request.postData() || undefined })
      if (result instanceof Response) {
        return route.fulfill({ status: result.status, body: await result.text(), contentType: 'application/json' })
      }
      if (result !== undefined) return route.fulfill({ json: result })
      return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'Not found.' } } })
    }
    if (pathname.startsWith('/api/v1/executors/executor-sessions/catalog')) return route.fulfill({ json: { data: { sections: [] } } })
    if (pathname.startsWith('/api/v1/executors/executor-sessions')) return route.fulfill({ json: { data: [] } })
    if (pathname.endsWith('/monitor')) {
      return route.fulfill({ json: { data: { online: false, stale: false, subscriptionsVisible: false, snapshot: null } } })
    }
    if (pathname === '/api/v1/executors') return route.fulfill({ json: { data: computers() } })
    return base.respond(route, request)
  }
  return { control, respond }
}

// "Launch" spans both computers and says which one each session runs on. "Store" shares everything but its pull requests.
function groupSessions(launch, updatedAt) {
  for (const session of launch) session.group = { id: 'nessie-launch', name: 'Launch' }
  const store = { id: 'nessie-store', name: 'Store', icon: { kind: 'monogram', text: 'ST', color: 'violet' } }
  return [
    { id: 'delivery', title: 'Show the delivery date before payment', status: 'working', pullRequestCount: 1 },
    { id: 'returns', title: 'Let customers print a return label', status: 'done', pullRequestCount: 2 },
    { id: 'sizes', title: 'Sort the size chart', status: 'failed' },
  ].map(session => ({
    ...session, group: store, projectTitle: 'Store', projectMonogram: 'ST', updatedAt, provider: 'claude',
    canOrganize: true, supportsGroups: true, running: session.status === 'working',
  }))
}

// The first send commits but the app loses the receipt. Reopening and retrying must
// use the same request ID and content. A second ID would deliver a second message.
function createSteeringSession([machine, other]) {
  const list = '/api/v1/executors/dev/machines/t3-sessions'
  const environmentId = '30000000-0000-4000-8000-000000000001'
  const row = {
    id: 'proof-review', title: 'Review the print proof', projectTitle: 'Launch', branch: 'review-proof',
    updatedAt: '2026-12-18T09:30:00.000Z', running: false, section: 'active', status: 'input',
    provider: 'codex', model: 'gpt-6.2-sol', pullRequestCount: 1, projectMonogram: 'LA', canOrganize: true,
  }
  const archive = Array.from({ length: 17 }, (_, index) => ({
    id: 'previous-' + index, title: 'Previous edition ' + (index + 1), projectTitle: 'Store', projectMonogram: 'ST',
    updatedAt: row.updatedAt, archived: true, status: 'ready', provider: 'claude',
  }))
  const example = createExampleSession(other)
  const otherRows = [example.row, {
    id: 'basket', title: 'Check the cart total', projectTitle: 'Store', branch: 'fix/cart', pinned: true,
    projectMonogram: 'ST', updatedAt: row.updatedAt, status: 'ready', provider: 'claude',
  }, ...archive]
  // `DEV_NATIVE_GROUPS=1` puts sessions of both computers in T3 groups, as agents that run tickets do.
  if (process.env.DEV_NATIVE_GROUPS === '1') otherRows.splice(1, 0, ...groupSessions([row, example.row], row.updatedAt))
  const otherEnvironment = '30000000-0000-4000-8000-000000000002'
  const otherPath = '/api/v1/executors/' + other.id + '/t3-sessions/'
  const detail = `/api/v1/executors/${machine.id}/t3-sessions/${row.id}`
  const messages = [{ id: '1', kind: 'assistant', text: 'Which paper should I use?', at: row.updatedAt }]
  let running = true
  const attempts = new Map()
  let submitted = 0
  return {
    owns: path => path === list || path.startsWith(otherPath) || path === detail ||
      ['/send', '/history', '/interrupt', '/inspect', '/organize'].some(suffix => path === detail + suffix),
    counts: () => ({ submitted, delivered: attempts.size }),
    respond(path, request, empty) {
      const method = request.method()
      if (path === list && method === 'GET') return { json: { data: empty ? [] : [{
        executorId: machine.id, label: machine.label, enabled: true, available: true, serviceOnly: false,
        snapshot: { environmentId, rows: [row], more: false },
      }, {
        executorId: other.id, label: other.label, enabled: true, available: true, serviceOnly: false,
        snapshot: { environmentId: otherEnvironment, rows: otherRows, more: false },
      }] } }
      if (!empty && example.owns(path)) return example.respond(path, request)
      if (!empty && path.startsWith(otherPath) && method === 'GET') {
        const item = otherRows.find(entry => otherPath + entry.id === path)
        if (!item) return { status: 404, json: {} }
        return { json: { data: {
          executorId: other.id, machineLabel: other.label, environmentId: otherEnvironment, threadId: item.id,
          session: item, canSend: false, bridgeReady: false, runs: [], providers: [],
          messages: Array.from({ length: 40 }, (_, index) => ({
            id: 'review-' + index, at: item.updatedAt, kind: index % 2 ? 'assistant' : 'user',
            text: index % 2 ? 'The **order total** includes the discount.' : 'Check order ' + (1 + index / 2) + '.',
          })),
        } } }
      }
      if (!empty && path === detail && method === 'GET') return { json: { data: {
        executorId: machine.id, machineLabel: machine.label, environmentId, threadId: row.id,
        session: row, messages, launchingAgent: null, canSend: true, bridgeReady: true,
        historyCursor: 'before+1=/2', hasMoreHistory: true, thread: { worktreePath: '/studio/proof' },
        runs: running ? [{ id: 'proof-run', status: 'running', ordinal: 1 }] : [],
        providers: [{ provider: row.provider, models: [row.model] }],
      } } }
      if (!empty && path === detail + '/organize' && method === 'POST') {
        const { action, snoozedUntil } = JSON.parse(request.postData() || '{}')
        if (action === 'pin' || action === 'unpin') row.pinned = action === 'pin'
        else if (action === 'settle' || action === 'unsettle') row.settled = action === 'settle'
        else if (action === 'snooze' || action === 'unsnooze') row.snoozedUntil = snoozedUntil ?? null
        else return { status: 400, json: {} }
        return { json: { data: { ok: true } } }
      }
      if (!empty && path === detail + '/inspect' && method === 'POST') {
        const { kind } = JSON.parse(request.postData() || '{}')
        const result = kind === 'diff' ? { diff: '-margin: 4mm;\n+margin: 6mm;' }
          : { entries: [{ path: 'cover.css' }, { path: 'proof.pdf' }] }
        return { json: { data: { result } } }
      }
      if (!empty && path === detail + '/history' && method === 'GET'
        && new URL(request.url()).searchParams.get('cursor') === 'before+1=/2') {
        return { json: { data: { messages: [{ id: '0', kind: 'user', text: 'Prepare the proof.' }],
          nextCursor: null, hasMoreHistory: false } } }
      }
      if (!empty && path === detail + '/interrupt' && method === 'POST'
        && JSON.parse(request.postData() || '{}').runId === 'proof-run') {
        running = false
        return { json: { data: { interrupted: true } } }
      }
      if (empty || path !== detail + '/send' || method !== 'POST') return { status: 404, json: {} }
      const { message, provider, model, mode, steer, targetRunId, clientActionId } = JSON.parse(request.postData() || '{}')
      const dispatch = mode ?? (steer ? 'steer' : 'start')
      const valid = dispatch === 'steer' ? running && targetRunId === 'proof-run'
        : !targetRunId && dispatch === (running ? 'queue' : 'start')
      if (!clientActionId || !message || !valid
        || (provider && provider !== row.provider) || (model && model !== row.model)) {
        return { status: 400, json: {} }
      }
      submitted++
      const prior = attempts.get(clientActionId)
      if (prior && prior.text !== message) return { status: 409, json: {} }
      if (!prior) {
        const sent = { id: 'nessie-' + clientActionId, kind: 'user', text: message, at: new Date().toISOString() }
        attempts.set(clientActionId, sent)
        messages.push(sent)
        return { status: 503, json: { error: { code: 'UNAVAILABLE' } } }
      }
      return { json: { data: { delivered: true, steeredAt: prior.at, notifiedAgents: 1 } } }
    },
  }
}
