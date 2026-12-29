import {
  ExecutorAccessViewResponseSchema,
  ExecutorCodingSessionCloseBodySchema,
  ExecutorCodingSessionListResponseSchema,
  ExecutorHostSessionListSchema,
  ExecutorSessionCatalogQuerySchema,
  ExecutorSessionCatalogSchema,
} from '@nessie/schemas'

// The viewer's catalog has neither the owner key nor the agent/ticket attribution
// of the separately authorised machine report.
const hostRows = (sessions, executor, shared) => sessions.map(entry => {
  const session = { ...entry }
  delete session.ownerKey
  return ExecutorHostSessionListSchema.element.parse({
    ...session, executorId: executor.id, executorLabel: executor.label, shared,
  })
})

/** Each source has its own cursor. Load more keeps the previous pages on screen. */
const catalogPage = (searchParams, rows) => {
  const { source, limit, pageSource, cursor } = ExecutorSessionCatalogQuerySchema.parse(Object.fromEntries(searchParams))
  const offset = Number(cursor ?? 0)
  const sections = []
  for (const program of ['claude', 'codex']) {
    if (pageSource ? pageSource !== program : source !== 'all' && source !== program) continue
    const matches = rows.filter(row => row.agent === program)
    if (!matches.length) continue
    sections.push({
      source: program, availability: 'reported',
      rows: matches.slice(offset, offset + limit).map(row => ({ ...row, source: program })),
      nextCursor: offset + limit < matches.length ? String(offset + limit) : null,
    })
  }
  return ExecutorSessionCatalogSchema.parse({ sections })
}

export const executorId = '33333333-3333-4333-8333-333333333333'
const organizationId = '22222222-2222-4222-8222-222222222222'
const ownerId = '11111111-1111-4111-8111-111111111111'
const now = Date.now()
const iso = (offsetMs) => new Date(now + offsetMs).toISOString()
const ownerKey = (letter) => `sha256:${letter.repeat(64)}`

const executor = {
  id: executorId, label: 'Workstation', profiles: ['workspace_sandbox'], status: 'online',
  scope: { kind: 'private', organizationId }, authorizationRevision: 1,
  createdAt: iso(-30 * 24 * 60 * 60_000), updatedAt: iso(-60_000), lastSeenAt: iso(-20_000),
}

export const reported = [
  {
    sessionId: '99999999-9999-4999-8999-999999999991', ownerKey: ownerKey('a'), title: 'Fix the pricing page',
    status: 'working', agent: 'claude', root: 'nessie', updatedAt: iso(-60_000),
  },
  {
    sessionId: '99999999-9999-4999-8999-999999999992', ownerKey: ownerKey('b'),
    title: 'Summarise the benchmark results for the weekly report', status: 'waiting_for_input', agent: 'claude',
    root: 'nessie', updatedAt: iso(-7 * 60_000),
  },
  {
    sessionId: '99999999-9999-4999-8999-999999999993', ownerKey: ownerKey('c'), title: 'Migrate the billing tables',
    status: 'interrupted', reason: 'host_lost', agent: 'codex', root: 'billing', updatedAt: iso(-3 * 60 * 60_000),
  },
]
const [pricing] = reported

const access = ExecutorAccessViewResponseSchema.parse({
  executorId, canManage: true,
  effectiveAccess: { privateAssignment: 'admin', projectRole: null, organizationRole: 'member' },
  privateAssignments: [{ principalKind: 'user', userId: ownerId, role: 'admin' }], operationGrants: [], sessions: [],
  descriptorRevisions: [{
    codingSessions: {
      agents: ['claude', 'codex'], allowedToolCount: 3, configDigest: `sha256:1a2b3c4d5e6f${'0'.repeat(52)}`,
      environmentNames: [], permissionMode: { claude: 'acceptEdits', codex: 'fullAuto' },
      rootNames: ['billing', 'nessie'], serverName: 'coding-sessions',
    },
    localPolicyDigest: `sha256:${'e'.repeat(64)}`,
    mcpServers: ['coding-sessions'],
    operationKeys: ['mcp.tools', 'mcp.call'],
    profiles: ['workspace_sandbox'],
    reviewStatus: 'active',
    revision: 4,
    workspaceFolders: ['projects'],
  }],
  localMcp: [{
    available: true, codingSessions: reported, observedAt: iso(-2 * 60_000), server: 'coding-sessions', toolCount: 8,
  }],
  localMcpObservedAt: iso(-2 * 60_000),
})

// Two sessions a ticket's work started under its trigger's standing access:
// one whose ticket this reader can open, and one whose project they cannot read.
export const projectId = '77777777-7777-4777-8777-777777777777'
export const taskId = '88888888-8888-4888-8888-888888888888'
export const ticketSessions = [
  {
    sessionId: '99999999-9999-4999-8999-999999999994', ownerKey: ownerKey('d'), title: 'Fix the invoice rounding',
    status: 'working', agent: 'claude', root: 'billing', updatedAt: iso(-2 * 60_000),
  },
  {
    sessionId: '99999999-9999-4999-8999-999999999995', ownerKey: ownerKey('f'), title: 'Update the release checklist',
    status: 'waiting_for_input', agent: 'claude', root: 'nessie', updatedAt: iso(-12 * 60_000),
  },
]
const [invoice, checklist] = ticketSessions
export const ticketTitle = 'NES-42 Fix the invoice rounding'
export const ticketWork = {
  [invoice.sessionId]: { authorName: 'Ondrej', ticket: { taskId, projectId, title: ticketTitle } },
  [checklist.sessionId]: { authorName: 'Ondrej', ticket: null },
}
export const ticketAccess = ExecutorAccessViewResponseSchema.parse({
  ...access, localMcp: [{ ...access.localMcp[0], codingSessions: ticketSessions }],
})

export const uncheckedAccess = ExecutorAccessViewResponseSchema.parse({
  ...access,
  localMcp: [{ available: true, observedAt: iso(-60_000), server: 'coding-sessions', toolCount: 8 }],
})

/**
 * One browser context whose API is this closure. `canClose` and the names are
 * the only things the pairing owner's answer and another administrator's
 * differ in; a Close marks its row closing, and `dropClosing()` is the
 * machine's next report arriving without it.
 */
export const openContext = async (browser, {
  accessView = access, canClose, names, refuse = [], sessions = reported, ticketWork: ticketOf = {},
  width, viewSession = pricing, overview = false,
}) => {
  const state = {
    closing: new Set(), dropped: new Set(), posted: [], reads: 0, viewers: [],
    screen: 'Claude is working', revoked: false, accessDenied: false, cursors: [],
  }
  const unexpected = []
  const context = await browser.newContext({ hasTouch: width < 768, viewport: { width, height: 900 } })
  await context.route('**/api/**', async (route) => {
    const url = new URL(route.request().url())
    const path = url.pathname
    const method = route.request().method()
    const respond = (data, status = 200) => route.fulfill({ status, json: { data } })
    const sessionBase = `/api/v1/executors/${executorId}/coding-sessions/${viewSession.sessionId}`
    if (method === 'GET' && path === sessionBase + '/detail'
      && url.searchParams.get('sourceHint') === viewSession.agent) {
      return respond({ state: 'native', identity: { executorId, sessionId: viewSession.sessionId, source: viewSession.agent } })
    }
    if (method === 'GET' && path === sessionBase + '/view' && url.searchParams.get('conversation') === '1') {
      if (state.revoked) return route.fulfill({ status: 404, json: { error: {
        code: 'EXECUTOR_CODING_SESSION_NOT_FOUND', message: 'Session unavailable',
      } } })
      const session = { ...viewSession }
      delete session.ownerKey
      return respond({
        canShare: canClose && viewSession.origin !== 'external', canInteract: false,
        executorLabel: executor.label, online: true, session,
        screen: { ansi: viewSession.origin === 'external' ? state.screen : '\u001b[32m' + state.screen + '\u001b[0m\r\n> ',
          cols: 120, rows: 36,
          capturedAt: iso(0), kind: viewSession.origin === 'external' ? 'activity' : 'terminal' },
      })
    }
    if (path === sessionBase + '/shares' && (method === 'GET' || method === 'POST')) {
      if (method === 'POST') state.viewers.push({
        userId: ownerId, email: route.request().postDataJSON().email, displayName: 'A colleague',
      })
      return respond(method === 'GET' ? state.viewers : { success: true })
    }
    if (path === sessionBase + '/shares/' + ownerId && method === 'DELETE') {
      state.viewers = []
      return respond({ success: true })
    }
    if (method === 'GET' && path === '/api/v1/executors/dev/features') return respond({ otherSessions: true })
    // Back after a reload can return to the overview rather than to the previous computer.
    const onOverview = overview || new URL(route.request().frame().url()).hash.split('?')[0] === '#/admin/computers/sessions'
    const scoped = url.searchParams.get('executorId') === (onOverview ? null : executorId)
    const available = () => hostRows(sessions.filter(session => !state.dropped.has(session.sessionId)), executor, !canClose)
    if (method === 'GET' && scoped && path === '/api/v1/executors/dev/machines/t3-sessions') return respond([])
    if (method === 'GET' && scoped && path === '/api/v1/executors/executor-sessions/catalog') {
      if (url.searchParams.has('cursor')) state.cursors.push([url.searchParams.get('pageSource'), url.searchParams.get('cursor')])
      return respond(catalogPage(url.searchParams, available()))
    }
    if (method === 'GET' && !overview && scoped && path === '/api/v1/executors/executor-sessions') {
      const rows = available()
      const limit = Number(url.searchParams.get('limit') ?? 25)
      const cursor = Number(url.searchParams.get('cursor') ?? 0)
      const offset = url.searchParams.get('direction') === 'backward' ? Math.max(0, cursor - limit) : cursor
      return route.fulfill({ json: { data: rows.slice(offset, offset + limit), meta: { total: rows.length,
        hasMore: offset + limit < rows.length,
        nextCursor: offset + limit < rows.length ? String(offset + limit) : null,
        prevCursor: offset > 0 ? String(offset) : null,
      } } })
    }
    if (method === 'GET' && path === `/api/v1/executors/${executorId}`) return respond(executor)
    if (method === 'GET' && path === `/api/v1/executors/${executorId}/folder-sync`) return respond({
      executorId, status: 'not_requested', rootLabel: null, includeSensitive: null, confirmedAt: null,
      lastReportAt: null, report: null, health: null, canManage: true, canDisable: false,
      conflicts: { items: [], nextCursor: null }, heldDeletes: null,
    })
    if (method === 'GET' && path === '/api/v1/executors') return respond([{ ...executor, viewerAccess: { kind: 'owner' } }])
    if (method === 'GET' && path === `/api/v1/executors/${executorId}/access`) {
      if (state.accessDenied) return route.fulfill({ status: 403, json: { error: {
        code: 'FORBIDDEN', message: 'Management unavailable',
      } } })
      return respond(overview ? { ...accessView, canManage: false, privateAssignments: [], localMcp: [] } : accessView)
    }
    if (path === `/api/v1/executors/${executorId}/coding-sessions` && method === 'GET') {
      state.reads += 1
      return respond(ExecutorCodingSessionListResponseSchema.parse({
        canClose,
        sessions: sessions.filter((session) => !state.dropped.has(session.sessionId)).map((session) => ({
          ...session, closing: state.closing.has(session.sessionId), ownerAgentName: names[session.sessionId] ?? null,
          ...(ticketOf[session.sessionId] ? { ticketWork: ticketOf[session.sessionId] } : {}),
        })),
      }))
    }
    if (path === `/api/v1/executors/${executorId}/coding-sessions/close` && method === 'POST') {
      const body = ExecutorCodingSessionCloseBodySchema.parse(route.request().postDataJSON())
      state.posted.push(body)
      if (refuse.includes(body.sessionId)) {
        state.dropped.add(body.sessionId)
        return route.fulfill({ status: 404, json: { error: {
          code: 'EXECUTOR_CODING_SESSION_NOT_FOUND', message: 'That coding session is no longer open on this machine.',
        } } })
      }
      state.closing.add(body.sessionId)
      return respond({ closing: true, sessionId: body.sessionId }, 202)
    }
    if (method === 'GET' && path === '/api/v1/inference/local/hosts') return respond({ hosts: [] })
    // The rest of the computer's page, read beside its sessions: nothing of note here.
    if (method === 'GET' && decodeURIComponent(path) === `/api/v1/identity/accounts/computer:${executorId}/agents`) {
      return respond({ agents: [], canManage: true, manageReason: null, rule: 'listed',
        subjectId: `computer:${executorId}`, toolsLabel: null })
    }
    if (method === 'GET' && path === `/api/v1/executors/${executorId}/leases`) return respond([])
    if (method === 'GET' && path === '/api/v1/executors/executor-workspace-reviews/mine') return respond([])
    if (method === 'GET' && (path === '/api/v1/identity/users' || path === '/api/v1/agents')) return respond([])
    unexpected.push(`${method} ${path}`)
    return route.fulfill({ status: 500, json: { error: { code: 'UNEXPECTED', message: path } } })
  })
  const page = await context.newPage()
  await page.clock.setFixedTime(new Date(now))
  const errors = []
  page.on('pageerror', (error) => { errors.push(error.message); console.error(error.message) })
  const dropClosing = () => { for (const id of state.closing) state.dropped.add(id) }
  return { context, dropClosing, errors, page, state, unexpected }
}
