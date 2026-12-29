import { ExecutorAccessViewResponseSchema, ExecutorStandingPolicyListResponseSchema } from '@nessie/schemas'

const executorId = '33333333-3333-4333-8333-333333333333'
const scoutId = '55555555-5555-4555-8555-555555555555'
const userId = '11111111-1111-4111-8111-111111111111'
const changeId = '44444444-4444-4444-8444-444444444444'
const teamId = '77777777-7777-4777-8777-777777777777'
const invitedId = '88888888-8888-4888-8888-888888888888'
const projectId = '99999999-9999-4999-8999-999999999999'
const timestamp = '2026-09-21T00:00:00.000Z'
const sessionId = 'abababab-abab-4bab-8bab-abababababab'
const executor = { id: executorId, label: 'Studio Mac', profiles: ['workspace_sandbox'], status: 'offline',
  scope: { kind: 'private', organizationId: '22222222-2222-4222-8222-222222222222' },
  authorizationRevision: 1, createdAt: timestamp, updatedAt: timestamp, lastSeenAt: timestamp }
const revision = { revision: 12, profiles: ['workspace_sandbox'], operationKeys: ['file.read', 'command.run'],
  commandAllowlist: ['git', 'node'], workspaceFolders: ['projects'], reviewStatus: 'active', localPolicyDigest: `sha256:${'a'.repeat(64)}` }
const access = { executorId, canManage: true, effectiveAccess: { privateAssignment: 'admin', projectRole: null, organizationRole: 'owner' },
  privateAssignments: [{ principalKind: 'user', userId, role: 'admin' }], operationGrants: [],
  descriptorRevisions: [revision, { ...revision, revision: 11, reviewStatus: 'disabled', workspaceFolders: ['old-folder'] }],
  localMcp: [{ server: 'kelpie', available: false, reason: 'not_installed', observedAt: timestamp }],
  sessions: [{ id: changeId, createdAt: timestamp, updatedAt: timestamp, profile: 'coding_session', status: 'stopped', originChannelId: userId }] }

// The Standing access panel: one trigger live with a ticket working here, one
// suspended by a trigger edit, and one its author never confirmed.
const policyId = (n) => `55555555-5555-4555-8555-55555555555${n}`
const triggerId = (n) => `66666666-6666-4666-8666-66666666666${n}`
const standingRow = (n, fields) => ({
  id: policyId(n), suspendedReason: null, trigger: null, agentName: null, authorName: 'Alex',
  confirmedAt: timestamp, createdAt: timestamp, activeTickets: 0, viewerCanEnd: true, ...fields,
})
// T5: the ticket holding the machine under the live policy, named for a reader who can open it.
const holdingTicket = {
  projectId: '77777777-7777-4777-8777-777777777771', status: 'active',
  taskId: '77777777-7777-4777-8777-777777777772', title: 'NES-140 Fix login redirect',
}
const standing = ExecutorStandingPolicyListResponseSchema.parse({ policies: [
  standingRow(1, { status: 'live', trigger: { id: triggerId(1), name: 'Pick up tickets' }, agentName: 'CTO',
    authorName: 'Ondrej', activeTickets: 1, holdingTicket }),
  standingRow(2, { status: 'suspended', suspendedReason: 'trigger_changed',
    trigger: { id: triggerId(2), name: 'Fix reported bugs' }, agentName: 'Bug fixer' }),
  standingRow(3, { status: 'preparing', trigger: { id: triggerId(3), name: 'Write release notes' },
    agentName: 'Writer', confirmedAt: null }),
] }).policies
ExecutorAccessViewResponseSchema.parse(access)

export { executorId, holdingTicket, invitedId, policyId, projectId, sessionId, standing, triggerId }

/** The standalone example and Playwright's routed reads use the same machine and per-visit writes. */
export const createComputerAnswers = ({ policies = standing, readFailure = '' } = {}) => {
  const permissions = { executorId, teamId, ownerUserId: userId, everyone: false,
    people: [{ userId, name: 'Alex', role: 'admin' }], projects: [],
    availablePeople: [{ userId: invitedId, name: 'Sam' }],
    availableProjects: [{ projectId, name: 'Website' }] }
  const state = {
    sharing: [], ended: [], grants: [], scoutAllowed: false, policies: [...policies], prepared: null, unexpected: [],
    label: executor.label, renamed: [], closed: [], reads: { access: 0, agents: 0, sharing: 0, t3: 0 },
  }
  const refused = { status: 403, json: { error: { code: 'FORBIDDEN', message: 'Unavailable' } } }
  const readOnly = () => readFailure === 'access' && state.sharing.length > 0
  const codingSession = { sessionId, ownerKey: `sha256:${'c'.repeat(64)}`, title: 'Fix the login redirect',
    status: 'working', agent: 'claude', root: 'projects', updatedAt: timestamp, closing: false, ownerAgentName: 'Scout' }
  const reported = () => ({
    executorId, executorLabel: state.label, sessionId, title: codingSession.title, status: codingSession.status,
    agent: codingSession.agent, root: codingSession.root, updatedAt: codingSession.updatedAt, shared: false,
  })
  const answer = (url, method, body) => {
    const { pathname: path, searchParams } = new URL(url)
    const respond = (data) => ({ json: { data } })
    const computer = {
      ...executor, label: state.label, pairedByViewer: !readOnly(),
      sharedWithTeam: permissions.everyone || permissions.projects.length > 0,
    }
    if (path === '/api/v1/executors') return respond([{ ...computer, viewerAccess: { kind: readOnly() ? 'team' : 'owner' } }])
    if (path === `/api/v1/executors/${executorId}` && method === 'GET') return respond(computer)
    if (path === `/api/v1/executors/${executorId}` && method === 'PATCH') {
      state.label = body.label
      state.renamed.push(state.label)
      return respond({ label: state.label })
    }
    if (path === `/api/v1/executors/${executorId}/folder-sync`) return respond({
      executorId, status: 'not_requested', rootLabel: null, includeSensitive: null, confirmedAt: null,
      lastReportAt: null, report: null, health: null, canManage: true, canDisable: false,
      conflicts: { items: [], nextCursor: null }, heldDeletes: null,
    })
    if (path === '/api/v1/executors/dev/features') return respond({ otherSessions: true })
    if (path === '/api/v1/executors/dev/machines/t3-sessions' && method === 'GET') {
      if (searchParams.get('executorId') === executorId) {
        state.reads.t3++
        if (readFailure === 't3' && state.reads.t3 === 1) return refused
        if (readFailure === 't3-refresh' && state.reads.t3 === 2) {
          return { status: 503, json: { error: { code: 'UNAVAILABLE', message: 'Try again' } } }
        }
      }
      return respond([])
    }
    if (path === '/api/v1/executors/executor-sessions/catalog' && searchParams.get('executorId') === executorId) {
      const source = searchParams.get('source')
      return respond({ sections: source === 't3' ? [] : [{
        source: source === 'codex' ? 'codex' : 'claude', availability: 'reported', nextCursor: null,
        rows: source === 'codex' ? [] : [{ ...reported(), source: 'claude' }],
      }] })
    }
    if (path === '/api/v1/executors/executor-sessions') return { json: { data: [reported()],
      meta: { total: 1, hasMore: false, prevCursor: null, nextCursor: null } } }
    if (path === `/api/v1/executors/${executorId}/coding-sessions`) {
      return respond({ canClose: true, sessions: [{ ...codingSession, closing: state.closed.length > 0 }] })
    }
    if (path === `/api/v1/executors/${executorId}/coding-sessions/close` && method === 'POST') {
      state.closed.push(body)
      return respond({ closing: true, sessionId })
    }
    if (path.endsWith('/sharing')) {
      if (method === 'PUT') {
        const { change } = body
        state.sharing.push(change)
        if (change.kind === 'team') permissions.everyone = change.enabled
        if (change.kind === 'person') {
          permissions.people = permissions.people.filter((entry) => entry.userId !== change.userId)
          if (change.role) permissions.people.push({ userId: change.userId, name: 'Sam', role: change.role })
        }
        if (change.kind === 'project') permissions.projects = change.enabled ? [{ projectId, name: 'Website' }] : []
        return respond({ updated: true })
      }
      state.reads.sharing++
      if (readFailure === 'sharing' && state.reads.sharing === 1) return refused
      if (readFailure === 'sharing-refresh' && state.sharing.length && state.reads.sharing === 2) return refused
      return respond(permissions)
    }
    if (path.endsWith('/access')) {
      state.reads.access++
      if (!readOnly()) return respond(access)
      if (state.reads.access === 2) return refused
      return respond({ canManage: false, executorId,
        effectiveAccess: { organizationRole: 'member', privateAssignment: 'use', projectRole: null } })
    }
    if (path === `/api/v1/executors/${executorId}/agents`) return { json: { data: [],
      meta: { total: 0, hasMore: false, prevCursor: null, nextCursor: null } } }
    // The Agents tab is the one grant (AllowAgents over `computer:<id>`).
    const grantPath = decodeURIComponent(path)
    const scout = () => ({ agentId: scoutId, allowed: state.scoutAllowed, name: 'Scout', role: null, tools: null, visibility: 'team' })
    if (grantPath === `/api/v1/identity/accounts/computer:${executorId}/agents` && method === 'GET') {
      state.reads.agents++
      if (readFailure === 'agents' && state.reads.agents === 1) return refused
      if (readFailure === 'agents-refresh' && state.grants.length && state.reads.agents === 2) return refused
      return respond({ agents: [scout()], canManage: true, manageReason: null, rule: 'listed',
        subjectId: `computer:${executorId}`, toolsLabel: null })
    }
    if (grantPath === `/api/v1/identity/accounts/computer:${executorId}/agents/${scoutId}` && method === 'PUT') {
      const { allowed } = body
      state.grants.push(allowed)
      state.scoutAllowed = allowed
      return respond({ agent: scout(), subjectId: `computer:${executorId}` })
    }
    if (path === `/api/v1/executors/${executorId}/leases`) return respond([])
    if (path === `/api/v1/workflows/executors/${executorId}/standing-policies` && method === 'GET') {
      return respond({ policies: state.policies })
    }
    const ending = path.match(/^\/api\/v1\/workflows\/standing-policies\/([^/]+)\/end$/)
    if (ending && method === 'POST') {
      state.ended.push(ending[1])
      state.policies = state.policies.filter((policy) => policy.id !== ending[1])
      return respond({ ended: true })
    }
    // Activity lists this person's own changes to review from the machine; none here.
    if (path === '/api/v1/executors/executor-workspace-reviews/mine') return respond([])
    if (path === '/api/v1/identity/users') return respond([{ id: userId, displayName: 'Alex' }, { id: invitedId, displayName: 'Sam',
      email: 'sam@example.com', channelIds: [], role: 'member', createdAt: timestamp, updatedAt: timestamp }])
    if (path === '/api/v1/agents') return respond([])
    if (path === '/api/v1/inference/local/hosts') return respond({ chatgptAvailable: false, hosts: [{
      id: userId, executorId, availability: 'offline', status: 'active', paused: false,
      role: 'local_weights', displayLabel: state.label, personalProfileId: null, personalTeamId: null,
      transport: 'executor', models: [{ manifestDigest: `sha256:${'d'.repeat(64)}`, name: 'llama3.2' }],
      lastSeenAt: timestamp,
    }], meta: { total: 1 } })
    if (path === '/api/v1/executors/executor-access-changes') {
      state.prepared = body.change
      return respond({ accessChangeId: changeId, executorId, confirmationToken: 'a'.repeat(43), expiresAt: new Date(Date.now() + 600000).toISOString(), requiresFreshVerification: true })
    }
    if (path === `/api/v1/executors/executor-access-changes/${changeId}`) return respond({
      accessChangeId: changeId, executorId, change: state.prepared, status: 'pending',
      expiresAt: new Date(Date.now() + 600000).toISOString(), requiresFreshVerification: true, verificationMethod: 'unavailable',
    })
    state.unexpected.push(`${method} ${path}`)
    return { status: 500, json: { error: { code: 'UNEXPECTED', message: path } } }
  }
  return { answer, state }
}
