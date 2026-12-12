// Dev for the installed app: the web suite's mock tickets, sessions and machines
// (admin/e2e/dev/work-data.ts), answered over HTTP on the loopback origin the app is
// built for. Writes change this copy, so a pause, a limit and a pin show their result.
import { createTabletNavigationFixtures } from '../../../admin/e2e/navigation/tablet-sidebar-fixtures.mjs'
import { createDevWorkAnswers } from '../../../admin/e2e/dev/work-answers.ts'
import { devMachines } from '../../../admin/e2e/dev/work-data.ts'

const TOKEN = 'Bearer connected-mail-e2e-token'
const ORGANIZATION = '22222222-0000-4000-8000-000000000001'

export function createNativeDevFixture() {
  const base = createTabletNavigationFixtures()
  let machines = structuredClone(devMachines)
  let empty = false
  /** Every write the app or the page made, newest last: method and address only. */
  let writes = []
  const answers = () => createDevWorkAnswers({ empty: () => empty, machines: () => machines.machines, noT3: false })
  let answer = answers()

  const control = (method, action) => {
    if (method === 'POST' && action === 'reset') {
      machines = structuredClone(devMachines)
      empty = false
      writes = []
      answer = answers()
    } else if (method === 'POST' && (action === 'empty' || action === 'filled')) {
      empty = action === 'empty'
    } else if (method !== 'GET') return { status: 400, data: {} }
    return { status: 200, data: { empty, writes, machines: machines.machines.map(machine => ({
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
    const dev = pathname.startsWith('/api/v1/executors/dev/') || /^\/api\/v1\/executors\/[^/]+\/dev-(?:settings|pause)$/.test(pathname)
    const executors = pathname === '/api/v1/executors' || pathname.startsWith('/api/v1/executors/executor-sessions')
      || (pathname.startsWith('/api/v1/executors/') && pathname.endsWith('/monitor'))
    if ((dev || executors) && request.headers().authorization !== TOKEN) {
      return route.fulfill({ status: 401, json: { error: { code: 'UNAUTHORIZED', message: 'Sign in again.' } } })
    }
    if (dev) {
      if (method !== 'GET') writes.push(method + ' ' + pathname)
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
