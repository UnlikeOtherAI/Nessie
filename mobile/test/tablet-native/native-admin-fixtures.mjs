import { createPublishFixtures } from '../../../admin/e2e/navigation/native-publish-fixtures.mjs'
import { createMailboxFixtures } from '../../../admin/e2e/navigation/native-mailbox-fixtures.mjs'
import { createTodoFixtures } from '../../../admin/e2e/navigation/native-todo-fixtures.mjs'
import { createTabletNavigationFixtures } from '../../../admin/e2e/navigation/tablet-sidebar-fixtures.mjs'
import { createPairingFixture } from './computer-pairing.mjs'

// Synthetic Admin data for the installed app. The first export fails and the second
// returns an entitled, complete document home. Nothing reaches a real account.
export function createNativeAdminFixtures() {
  const base = createTabletNavigationFixtures()
  const date = '2026-12-18T14:10:00.000Z'
  const id = n => '526d9dbf-5650-4410-98a9-' + String(n).padStart(12, '0')
  const user = '66666666-6666-4666-8666-666666666666'
  const agent = { id: id(1), name: 'Studio assistant', role: 'Illustration', status: 'idle', visibility: 'team',
    ownerUserId: user, owner: { userId: user, displayName: 'Alex Example', ownerState: 'active' },
    todosEnabled: true, channelIds: [], createdAt: date, updatedAt: date, lastActivityAt: date }
  const page = { id: id(2), spaceId: id(3), title: 'First proof', summary: null, metadata: null,
    kind: 'document', parentPageId: null, position: 0, status: 'draft', labels: [], latestVersion: null,
    publishedVersion: null, publishedVersionId: null, childPageIds: [], revision: 1, organizationId: id(4),
    projectId: id(5), visibility: 'private', sensitivityTier: 'normal', taskId: null, createdBy: user,
    deletedAt: null, createdAt: date, updatedAt: date, sourceRef: 'fixture', visibilityReason: 'private',
    policyChainTrace: [] }
  const body = 'A blue map of Reykjavík.\n'
  const access = { operator: false, protectedReads: 0, redraws: 0, reviewer: false, caseReads: 0,
    conversationReads: 0, refuseCase: true, decisions: [] }
  const review = { id: id(8), teamName: 'Example team', ageBand: null, reason: 'Review example',
    openedAt: date, status: 'open', decision: null, decidedAt: null, withheld: true,
    laterJudgements: 0, decisionNote: null, releasedAt: null, events: [] }
  const report = { id: id(6), title: 'Choose an address', tools: ['mail'], expected: 'An address selector',
    discovered: 'The account picker lists addresses', effort: 'Two steps', agentId: agent.id, userId: null,
    teamId: id(7), organizationId: id(4), voiceSessionId: null, runId: null, createdAt: date,
    embeddingStatus: 'indexed', embeddingModel: null, similarity: null }
  const template = { key: 'desk', origin: 'added', live: 'none', revision: 4,
    livePackage: null, publishedNumber: null, publishedAt: null, hasUnpublishedChanges: true,
    check: null, skills: [], portraits: [], hasBuiltIn: false, updatedAt: date,
    draft: { format: 1, interface: 'work', key: 'desk', lead: 'lead', minimumAge: null,
      offeredTo: 'everyone', placement: 'store', summary: 'Answers questions.',
      agents: [
        { id: 'lead', name: 'Lead', instructions: 'Assign research.', personality: '', role: 'Editor' },
        { id: 'finder', name: 'Finder', instructions: 'Find sources.', personality: '', role: 'Research',
          settings: { todosEnabled: true }, tools: { on: ['read'], off: ['write'] } },
      ], team: [{ from: 'lead', purpose: 'Find answers.', to: 'finder' }] } }
  const templateWrites = []
  const supervision = { member: id(50), thread: id(51), hidden: id(52), message: id(53),
    admin: true, reads: [], fileReads: [] }
  const templateChecks = []
  const changes = []
  let identity
  const stats = { exports: 0, deletes: 0 }
  const refusedBrowserReads = new Set()
  const publishing = createPublishFixtures({ id, date, agent })
  const mail = createMailboxFixtures({ id, date, agent })
  const todos = createTodoFixtures({ agent, id, date, user })
  const path = '/api/v1/agents/' + agent.id
  const pairing = process.env.ADMIN_NATIVE_COMPUTER_PAIRING === '1' ? createPairingFixture(id, user) : null
  const recovery = process.env.ADMIN_NATIVE_COMPUTER_RECOVERY
  const accessOwner = recovery === 'access'
    ? { userId: id(75), name: 'Robin King' } : null
  const computer = pairing || accessOwner || ['1', 'sessions', 'unchecked', 'execution'].includes(recovery)
    ? computerRecovery(id(60), user, agent, accessOwner, recovery) : null
  const schedule = process.env.ADMIN_NATIVE_STATUS_RECOVERY === '1'
    ? scheduleRecovery(id, user, date) : null
  const transport = process.env.ADMIN_NATIVE_TRANSPORT_RECOVERY === '1' ? transportRecovery(id(83)) : null
  const guests = process.env.ADMIN_NATIVE_GUEST_RECOVERY ? guestRecovery(id, process.env.ADMIN_NATIVE_GUEST_RECOVERY) : null
  const accounts = process.env.ADMIN_NATIVE_ACCOUNT_RECOVERY === '1' ? accountRecovery(id, user) : null
  const respond = (route, request) => {
    const { pathname, searchParams } = new URL(request.url())
    const reject = (status, code, message) => route.fulfill({ status, json: { error: { code, message } } })
    const result = (data, meta) => route.fulfill({ json: { data, meta } })
    const transportResponse = transport?.(request, result, reject)
    if (transportResponse) return transportResponse
    const guestResponse = guests?.(request, result, reject, identity?.context.teamId)
    if (guestResponse) return guestResponse
    const accountResponse = accounts?.(request, result, reject, route)
    if (accountResponse) return accountResponse
    const computerResponse = pairing?.(request, result, reject, identity?.context) ?? computer?.(request, result, reject)
    if (computerResponse) return computerResponse
    const scheduleResponse = schedule?.(request, result, reject)
    if (scheduleResponse) return scheduleResponse
    if (publishing.active) {
      const handled = publishing.respond(request, result)
      if (handled) return handled
    }
    if (process.env.ADMIN_NATIVE_BROWSER_RECOVERY === '1' && request.method() === 'GET'
      && ['/api/v1/integrations/kelpie/devices', '/api/v1/integrations/kelpie/jobs'].includes(pathname)) {
      const key = pathname + (searchParams.has('threadId') ? ':conversation' : '')
      if (!refusedBrowserReads.has(key)) {
        refusedBrowserReads.add(key)
        return reject(403, 'FORBIDDEN', 'Browser read refused.')
      }
      return result(pathname.endsWith('/devices')
        ? [{ id: id(81), label: 'Studio Mac', status: 'ready', platform: 'macos' }] : [])
    }
    if (mail.enabled) {
      const handled = mail.respond(request, result)
      if (handled) return handled
    }
    if (todos.active) {
      const handled = todos.respond(request, result)
      if (handled) return handled
    }
    if (pathname === '/api/auth/me') {
      return base.respond({ fulfill(options) {
        const result = options.json ?? JSON.parse(options.body)
        if (access.archive || access.otherTeam) {
          result.data.auth = { ...result.data.auth, providerId: 'unlikeotherai', providerType: 'uoa' }
          result.data.uoaTeams = [{ active: true, label: 'Proof team', teamId: 'uoa-team',
            organizationId: 'uoa-org', avatarTeamId: result.data.context.teamId }]
          if (access.otherTeam) result.data.uoaTeams.push({ active: false, label: 'Other team',
            teamId: 'other-uoa-team', organizationId: 'other-uoa-org' })
        }
        if (access.operator || !supervision.admin) {
          result.data.user.superAdmin = access.operator
          result.data.user.roleIds = [supervision.admin ? 'owner' : 'member']
          result.data.user.safeguardingReviewer = access.reviewer
        }
        identity = result.data
        return route.fulfill({ json: result })
      } }, request)
    }
    if (pathname === '/api/auth/me/preferences' && request.method() === 'PATCH' && identity) {
      const patch = request.postDataJSON()
      changes.push(patch)
      if (changes.length === 1) return reject(400, 'BAD_REQUEST', 'Invalid request.')
      identity.user.preferences = { ...identity.user.preferences, ...patch }
      return result(identity)
    }
    if (pathname === '/api/v1/agents/agent-templates') {
      access.protectedReads++
      return result({ templates: [{ key: 'desk', name: 'Lead', summary: template.draft.summary, placement: 'store',
        interface: 'work', agentCount: 2, origin: 'added', live: 'none',
        hasUnpublishedChanges: true, updatedAt: date }] })
    }
    if (pathname === '/api/v1/agents/agent-templates/desk/check' && request.method() === 'POST') {
      templateChecks.push(request.postDataJSON())
      template.check = { state: 'clean', units: [], subjectKind: 'agent_package', id: id(17),
        subjectId: id(18), completedAt: date, createdAt: date, digest: 'a'.repeat(64),
        model: null, rubricVersion: 1, scannerVersion: 1 }
      return result(template)
    }
    if (pathname === '/api/v1/agents/agent-templates/desk') {
      access.protectedReads++
      if (!access.operator) return reject(403, 'FORBIDDEN', 'Access denied.')
      if (request.method() === 'PUT') {
        templateWrites.push(request.postDataJSON())
        return reject(409, 'AGENT_TEMPLATE_CHANGED', 'Template changed.')
      }
      return result(template)
    }
    const supervisor = '/api/v1/identity/people/' + supervision.member + '/supervision'
    if (pathname.startsWith(supervisor + '/')) {
      const thread = supervision.thread
      const part = pathname.slice(supervisor.length)
      const root = '/conversations/' + thread
      supervision.reads.push(part)
      if (part === '/conversations') return result({ truncated: false, items: [
        { threadId: thread, channelId: id(54), title: 'Proof notes', roomLabel: 'One draft',
          kind: 'agent', agents: [{ id: agent.id, name: agent.name }], readableFrom: date,
          lastMessageAt: date, unchecked: true },
      ] })
      if (part === '/memories') return result({ memoryService: 'unavailable', items: [
        { id: 'memo', text: 'Prefers concise notes.', agent: null, source: 'nessie',
          channelId: id(54), createdAt: date },
      ] })
      if (part === root + '/messages') {
        const row = { role: 'assistant', agentId: agent.id, threadId: thread, createdAt: date, attachmentCount: 1 }
        return result([
          { ...row, id: supervision.message, content: 'An example proof.' },
          { ...row, id: id(55), restricted: true, content: 'RESTRICTED SENTINEL' },
          { ...row, id: id(56), deletedAt: date, content: 'DELETED SENTINEL' },
        ], { hasMore: false, nextCursor: null, prevCursor: null })
      }
      if (part === root + '/messages/' + supervision.message + '/attachments') return result([{
        id: id(57), organizationId: id(4), kind: 'document', filename: 'proof.txt', mime: 'text/plain',
        sizeBytes: '5', createdAt: date, hasThumbnail: false,
      }])
      if (part === root + '/attachments/' + id(57)) {
        supervision.fileReads.push(part)
        return route.fulfill({ status: 200, body: 'Proof', contentType: 'text/plain' })
      }
      return route.fulfill({ status: 404 })
    }
    const reviews = '/api/v1/identity/safeguarding/cases'
    if (pathname === reviews || pathname.startsWith(reviews + '/')) {
      access.caseReads++
      if (!access.reviewer) return reject(403, 'FORBIDDEN', 'Access denied.')
      if (pathname === reviews) return result({ uncheckedRuns: 1,
        items: searchParams.get('status') === review.status ? [review] : [] })
      const item = reviews + '/' + review.id
      if (pathname === item && !access.refuseCase) return result(review)
      if (pathname === item + '/conversation') {
        access.conversationReads++
        return result({ truncated: true, items: [{ id: id(9), speaker: { kind: 'member' },
          createdAt: date, deleted: true, content: 'Example message.' }] })
      }
      if (pathname === item + '/decision' && request.method() === 'POST') {
        const submission = request.postDataJSON()
        access.decisions.push(submission)
        Object.assign(review, { decision: submission.decision, status: 'decided', decisionNote: submission.note,
          decidedAt: date, withheld: submission.conversation === 'keep_withheld' })
        return result(review)
      }
      return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'Not found.' } } })
    }
    const ledger = '/api/v1/billing-platform/ledger/'
    if (pathname.startsWith(ledger)) {
      access.protectedReads++
      if (!access.operator) return reject(403, 'FORBIDDEN', 'Access denied.')
      const key = searchParams.get('groupBy')
      const tokens = { totalTokens: 23, totalInputTokens: 20, totalOutputTokens: 3, totalEstimatedCost: 1,
        totalUnpricedTokens: 0, breakdowns: [{ key, inputTokens: 20, outputTokens: 3, totalTokens: 23,
          estimatedCost: 1, unpricedTokens: 0 }] }
      const fixtures = {
        'tokens/summary': tokens,
        'tokens/monthly-estimate': { daysElapsed: 1, daysInMonth: 31, projectedMonthlyCost: 31 },
        'tokens/by-outcome': { outcomes: [{ outcome: 'completed', runCount: 1, totalTokens: 23, estimatedCost: 1 }] },
        'files/summary': { currentAttachmentCount: 1, currentStoredBytes: 100, uploadBytes: 100, downloadBytes: 0,
          totalTransferEvents: 1, totalTransferBytes: 100, breakdowns: [{ key: 'upload', bytes: 100, events: 1 }] },
        'connectors/summary': { totalCalls: 1, totalCost: 0, breakdowns: [{ key, calls: 1, cost: 0 }] },
      }
      if (Object.hasOwn(fixtures, pathname.slice(ledger.length))) return result(fixtures[pathname.slice(ledger.length)])
    }
    const health = '/api/v1/billing-platform/ops/health'
    const feedback = '/api/v1/billing-platform/ops/tool-feedback'
    const redraw = '/api/v1/agents/super/agent-portraits/redraw'
    if ([health, feedback, feedback + '/' + report.id, redraw].includes(pathname)) {
      access.protectedReads++
      if (!access.operator) return reject(403, 'FORBIDDEN', 'Access denied.')
      if (pathname === feedback) return result({ reports: [report], total: 1, semanticAvailable: true })
      if (pathname === feedback + '/' + report.id) return result(report)
      if (pathname === redraw) {
        if (request.method() === 'POST') access.redraws++
        return result({ agents: 2, listingPortraits: 1, kept: 3 })
      }
      return result({
        worker: { status: 'up', activeRunners: 2, lastHeartbeatAt: date, heartbeatAgeSeconds: 3 },
        queue: { pending: 3, processing: 2, done: 1, dead: 0 }, deadJobs: [], deadLetters: { count: 0, recent: [] },
        rateLimit: { deploymentWide: { available: false, source: 'rate_limit_buckets', buckets: [] },
          thisInstance: { bootedAt: date, checks: 10, limited: 4, storeErrors: 0, limitedByBucket: {} } },
      })
    }
    if (request.method() === 'GET') {
      if (pathname === '/api/v1/executors/dev/features') return result({ otherSessions: false })
      if (pathname === '/api/v1/executors/executor-sessions/catalog') return result({ sections: [] })
      if (pathname === '/api/v1/agents') {
        const tab = searchParams.get('listTab')
        const rows = stats.deletes || (tab && tab !== 'shared') ? [] : [agent]
        return result(rows, { total: rows.length, hasMore: false, nextCursor: null, prevCursor: null })
      }
      if (pathname === path + '/deletion-documents') {
        stats.exports++
        if (stats.exports === 1) return reject(403, 'FORBIDDEN', 'Access denied.')
        return result([{ id: page.spaceId, name: 'Studio', pageCount: 1 }])
      }
      if (pathname === '/api/v1/knowledge/spaces/' + page.spaceId + '/page-summaries') return result([page])
      if (pathname === '/api/v1/knowledge/pages/' + page.id) return result({ ...page, latestVersion: { body } })
    }
    if (pathname === path && request.method() === 'DELETE' && searchParams.get('deleteDocuments') === 'true') {
      stats.deletes++
      return route.fulfill({ status: 204 })
    }
    return base.respond(route, request)
  }
  return {
    get organizationId() { return identity?.context.organizationId },
    get teamId() { return identity?.context.teamId },
    agent, body, page, stats, todos, mail, publishing, access, report, review, changes,
    templateWrites, templateChecks, supervision, respond,
  }
}

// Start on Members, then Invite people → Guest, or open Guests directly.
function guestRecovery(id, mode) {
  const proof = { id: id(84), name: 'First proof' }
  const launch = { id: id(85), name: 'Launch' }
  const guest = { uoaSub: 'subject-robin', userId: id(86), displayName: 'Robin King',
    email: 'robin@example.test', projects: [launch] }
  let reads = 0
  return (request, result, reject, team) => {
    const { pathname, searchParams } = new URL(request.url())
    const method = request.method()
    if (method === 'GET' && pathname === '/api/v1/identity/organizations/current') {
      return result({ name: 'Studio', nameManagedExternally: true, administration: { status: 'allowed' } })
    }
    if (method === 'GET' && pathname === '/api/v1/identity/people') {
      return result({ items: [], source: 'provider', permissions: { addMember: true } }, { hasMore: false, total: 0 })
    }
    if (!pathname.startsWith('/api/v1/identity/team/guest')) return
    if (!team || searchParams.get('team') !== team) return reject(400, 'BAD_REQUEST', 'Unexpected team.')
    if (method === 'GET' && pathname.endsWith('/guests')) {
      reads += 1
      if (reads === (mode === 'first' ? 1 : 2)) return reject(403, 'FORBIDDEN', 'Guest list unavailable.')
      return result({ items: [guest], shareableProjects: mode === 'empty' ? [] : reads > 1 ? [launch] : [proof, launch] })
    }
    const submission = method === 'POST' && pathname.endsWith('/guest-invitations')
    const update = method === 'PUT' && pathname.endsWith('/guests/' + guest.userId + '/projects')
    const ids = request.postDataJSON()?.projectIds
    if ((!submission && !update) || mode === 'empty' || ids?.length !== 1 || ids[0] !== launch.id) {
      return reject(400, 'BAD_REQUEST', 'Expected only Launch.')
    }
    return result({ ok: true })
  }
}

// /admin/apps/studio-test?tab=manage. Delay HTTP, then refuse the first return to SSE.
function transportRecovery(id) {
  const path = '/api/v1/integrations/mcp/catalog/' + id
  let reads = 0
  let writes = 0
  let transport = 'sse'
  const entry = () => ({
    protocol: transport, defaultTransportConfig: { transport, url: 'https://studio.example.test/mcp' },
  })
  return (request, result, reject) => {
    const { pathname } = new URL(request.url())
    if (request.method() === 'GET' && pathname === '/api/v1/integrations/apps/studio-test') {
      return result({
        id, slug: 'studio-test', name: 'studio-test', displayName: 'Studio test', appSource: 'custom',
        canEditTransport: true, availableForNewConnections: false, connections: [], agentsWithAccess: [],
        locks: [], lockScopes: [], state: 'available', capabilities: { tools: [] },
      })
    }
    if (request.method() === 'GET' && pathname === path) {
      return ++reads === 1 ? reject(403, 'FORBIDDEN', 'Connection unavailable.') : result(entry())
    }
    if (request.method() !== 'PATCH' || pathname !== path + '/transport') return
    const body = request.postDataJSON()
    const expected = ['http', 'sse', 'sse'][writes]
    if (!expected || body.transport !== expected || Object.keys(body).length !== 1) {
      return reject(400, 'BAD_REQUEST', 'Unexpected connection change.')
    }
    writes += 1
    if (writes === 1) return new Promise(resolve => setTimeout(resolve, 3500)).then(() => {
      transport = 'http'
      return result(entry())
    })
    if (writes === 2) return reject(400, 'BAD_REQUEST', 'Retry the last choice.')
    transport = 'sse'
    return result(entry())
  }
}

// /admin/apps/studio-accounts?tab=accounts. Only these synthetic rows can be removed.
function accountRecovery(id, user) {
  const root = '/api/v1/integrations/'
  const connections = ['Design', 'Studio'].map((displayName, index) => ({
    id: id(86 + index), displayName, status: 'connected', scopeType: 'user', scopeId: user,
    canDisconnect: true, canReconnect: false, canRefreshCapabilities: false,
  }))
  let refused = false
  return (request, result, reject, route) => {
    const path = new URL(request.url()).pathname
    if (request.method() === 'GET' && path === root + 'apps/studio-accounts') {
      return result({
        id: id(85), slug: 'studio-accounts', name: 'studio-accounts', displayName: 'Studio accounts',
        availableForNewConnections: false, appSource: 'custom', connections, agentsWithAccess: [],
        connectionCount: connections.length, state: connections.length ? 'connected' : 'available',
        locks: [], lockScopes: [], capabilities: { tools: [] },
      })
    }
    if (request.method() !== 'DELETE' || !path.startsWith(root + 'app-connections/')) return
    const index = connections.findIndex(row => path === root + 'app-connections/' + row.id)
    if (index < 0) return reject(404, 'NOT_FOUND', 'Account missing.')
    if (!refused && connections.length === 1) {
      refused = true
      return reject(409, 'CONFLICT', 'Account removal refused.')
    }
    connections.splice(index, 1)
    return route.fulfill({ status: 204 })
  }
}

// A partly removed weekly schedule, followed by one failed refresh.
function scheduleRecovery(id, userId, date) {
  const root = '/api/v1/identity/statuses'
  const status = { id: id(70), userId, label: 'Focused', emoji: '🌿', activeNow: false, isActive: false,
    clearAfterMinutes: null, rules: [], schedules: [1, 2, 3].map(dayOfWeek => ({
      id: id(70 + dayOfWeek), dayOfWeek, statusId: id(70), kind: 'weekly', enabled: true,
      label: 'Studio mornings', startTime: '09:00', endTime: '10:00', timezone: 'UTC',
      createdAt: date, updatedAt: date,
    })) }
  let refused = false
  let failRead = false
  return (request, result, reject) => {
    const path = new URL(request.url()).pathname
    if (request.method() === 'GET' && path === root) {
      if (!failRead) return result([status])
      failRead = false
      return reject(503, 'UNAVAILABLE', 'Read unavailable')
    }
    if (request.method() !== 'DELETE' || !path.startsWith(root + '/' + status.id + '/schedules/')) return
    const index = status.schedules.findIndex(day => path === root + '/' + status.id + '/schedules/' + day.id)
    if (index < 0) return reject(404, 'SCHEDULE_NOT_FOUND', 'Schedule not found')
    if (!refused && status.schedules.length === 2) {
      refused = true
      failRead = true
      return reject(409, 'CONFLICT', 'Day refused')
    }
    status.schedules.splice(index, 1)
    return result(status)
  }
}

// One accepted switch change followed by one failed refresh, independent on each tab.
function computerRecovery(id, ownerUserId, agent, accessOwner, recovery) {
  const root = '/api/v1/executors'
  const machine = root + '/' + id
  const grants = '/api/v1/identity/accounts/computer:' + id + '/agents'
  const record = { id, label: 'Studio Mac', pairedByViewer: true, viewerAccess: { kind: 'owner' },
    status: 'online', scope: { kind: 'private' }, platformFacts: { platform: { os: 'macos' } } }
  const execution = recovery === 'execution'
  if (execution) {
    record.label = 'Studio PC'
    record.platformFacts.platform.os = 'windows'
  }
  // Only a deadline, no proof or writable enrollment. The pending row has already timed out.
  const issued = Date.now() - 3_600_000
  const permissions = execution ? ['active', 'expired', 'revoked', 'pending-human'].map((status, index) => ({
    status, enrollmentId: String(index + 1).repeat(64),
    expiresAt: new Date(status === 'expired' ? issued : issued + 86_400_000).toISOString(),
    ...(status === 'expired' ? {} : { challenge: { expiresAtMs: issued + 300_000 } }),
    descriptor: { executorId: id, keyId: 'a'.repeat(64), pairedOrigin: 'https://fixture.example',
      custody: { releaseDigest: 'b'.repeat(64), serviceImageDigest: 'c'.repeat(64) } },
  })) : []
  const scout = { agentId: agent.id, name: agent.name, allowed: false, role: agent.role }
  const sharing = { executorId: id, ownerUserId, everyone: false, projects: [], availableProjects: [],
    availablePeople: [], people: [{ userId: ownerUserId, role: 'admin', name: 'Alex Example' }] }
  let reads = 0
  if (accessOwner) {
    record.pairedByViewer = false
    record.viewerAccess = { kind: 'person', owner: accessOwner }
    sharing.ownerUserId = accessOwner.userId
    sharing.people.push({ ...accessOwner, role: 'admin' })
  }
  const refuse = new Set()
  return (request, result, reject) => {
    const { pathname, searchParams } = new URL(request.url())
    const path = decodeURIComponent(pathname)
    if (execution && path.startsWith(root + '/')) {
      if (request.method() !== 'GET') return reject(403, 'FORBIDDEN', 'Read-only fixture.')
      if (path.startsWith(root + '/t3/execution/')) {
        if (searchParams.get('executorId') !== id) return reject(404, 'NOT_FOUND', 'Unknown fixture computer.')
        if (path === root + '/t3/execution/issuer-offers') return result([])
        if (path === root + '/t3/execution/issuer-enrollments') return result(permissions)
        return reject(404, 'NOT_FOUND', 'No such fixture review.')
      }
    }
    if ((recovery === 'sessions' || recovery === 'unchecked') && path.startsWith(root + '/')) {
      if (request.method() !== 'GET') return reject(403, 'FORBIDDEN', 'Read-only fixture.')
      const sessions = ['Review the login form', 'Existing editor session'].map((title, index) => ({
        sessionId: '526d9dbf-5650-4410-98a9-00000000008' + index, title, agent: 'codex', root: 'website',
        status: 'working', closing: false, updatedAt: '2026-12-18T14:10:00.000Z',
        ownerKey: 'sha256:' + (index ? 'b' : 'a').repeat(64), ...(index ? { origin: 'external' } : {}),
      }))
      if (path === machine + '/access') return result({ executorId: id, canManage: true, privateAssignments: [],
        localMcp: [{ server: 'coding-sessions', available: true,
          ...(recovery === 'sessions' ? { codingSessions: sessions } : {}) }] })
      if (path === machine + '/coding-sessions') return recovery === 'unchecked'
        ? reject(403, 'FORBIDDEN', 'The bridge has not reported.') : result({ canClose: true, sessions })
      if (path === machine + '/leases' || path === root + '/dev/machines/t3-sessions') return result([])
      if (path === root + '/executor-sessions/catalog') return result({ sections: [] })
      if (path === root + '/dev/features') return result({ otherSessions: true })
    }
    if (accessOwner && path === machine + '/sharing') {
      if (request.method() !== 'GET') return reject(403, 'FORBIDDEN', 'Read-only fixture.')
      reads++
      if (reads === 2) return reject(403, 'FORBIDDEN', 'Management removed.')
      if (reads === 3) return reject(503, 'UNAVAILABLE', 'Try again.')
      if (reads >= 4) sharing.everyone = true
    }
    if (request.method() === 'PUT' && path === grants + '/' + agent.id) {
      scout.allowed = request.postDataJSON().allowed
      refuse.add(grants)
      return result({ agent: scout, subjectId: 'computer:' + id })
    }
    if (request.method() === 'PUT' && path === machine + '/sharing') {
      const { change } = request.postDataJSON()
      if (change.kind !== 'team') return reject(400, 'BAD_REQUEST', 'Expected a team change.')
      sharing.everyone = change.enabled
      refuse.add(path)
      return result({ updated: true })
    }
    if (request.method() !== 'GET') return
    if (refuse.delete(path)) return reject(403, 'FORBIDDEN', 'Read refused.')
    if (path === root) return result([record], { total: 1, hasMore: false, nextCursor: null, prevCursor: null })
    if (path === machine) return result(record)
    if (path === machine + '/access') return result({ executorId: id, canManage: true, privateAssignments: [] })
    if (path === machine + '/sharing') return result({ ...sharing, teamId: searchParams.get('teamId') })
    if (path === grants) return result({ agents: [scout], canManage: true, rule: 'listed', subjectId: 'computer:' + id })
    if (path === machine + '/folder-sync') return result({ executorId: id, status: 'not_requested' })
    if (path === root + '/executor-sessions' || path === root + '/executor-workspace-reviews/mine') return result([])
    if (path === root + '/folder-sync') return result({ computers: [] })
    if (path === '/api/v1/inference/local/hosts') return result({ hosts: [] })
  }
}
