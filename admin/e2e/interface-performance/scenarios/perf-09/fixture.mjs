import { ids, channels, uid, installBaselineFixture } from '../perf-00/baseline-fixture.mjs'
import { createCommsFixtures } from '../../../comms/fixtures.mjs'
import { installIdleActivitySocket } from '../perf-00/baseline-fixture.mjs'

export { ids, channels, uid }
const at = '2026-10-16T09:00:00.000Z'
export const cursorOf = row => `${at}|${row.id}`

/** Controlled keyset responses prove the real facade, not SQL or authentication. */
export const pageRows = (rows, query) => {
  const limit = Number(query.get('limit') ?? 25)
  const cursor = query.get('cursor')
  const boundary = cursor ? rows.findIndex(row => cursorOf(row) === cursor) : -1
  const start = query.get('direction') === 'backward' ? Math.max(0, boundary - limit) : boundary + 1
  const data = rows.slice(start, start + limit)
  const more = start + data.length < rows.length
  return { data, meta: { total: rows.length, hasMore: more,
    nextCursor: more && data.length ? cursorOf(data.at(-1)) : null,
    prevCursor: start && data.length ? cursorOf(data[0]) : null } }
}

const space = (index, teamId, organizationId) => ({
  id: uid(90_000 + index), name: `Reply space ${String(index + 1).padStart(3, '0')}`, description: null,
  metadata: null, writeRestricted: false, memberUserIds: [], memberAgentIds: [], ownerAgentId: null,
  canRead: true, canWrite: true, canManageAccess: true, organizationId, projectId: ids.project, teamId,
  channelId: null, threadId: null, userId: null, visibility: 'team', sensitivityTier: 'normal',
  privateToAgentId: null, createdBy: ids.user, deletedAt: null, sourceRef: `knowledge:space:${index}`,
  visibilityReason: 'team', policyChainTrace: [], createdAt: at, updatedAt: at,
})

export const installSpaces = async (context, { composer = false, writableLast = false, emptyFirst = false } = {}) => {
  let shell
  if (composer) {
    shell = createCommsFixtures()
    await context.addInitScript(() => localStorage.setItem('nessie.admin.token', 'connected-mail-e2e-token'))
    await installIdleActivitySocket(context)
    await context.route('**/api/**', (route, request) => shell.respond(route, request))
  } else shell = await installBaselineFixture(context, { uoa: true })
  const teamId = composer ? shell.ids.team : ids.team
  const organizationId = composer ? shell.shell.ids.organization : ids.org
  const spaces = Array.from({ length: 237 }, (_, index) => space(index, teamId, organizationId))
  if (writableLast) spaces.forEach((row, index) => { row.canWrite = index === spaces.length - 1 })
  const extra = { ...space(400, null, organizationId), name: 'Other owning scope' }
  const foreign = { ...space(401, uid(2), organizationId), name: 'Foreign team space' }
  const unreadable = { ...space(402, teamId, organizationId), name: 'Unreadable space' }
  const candidates = [...spaces, extra, foreign, unreadable]
  const reads = []
  const reply = current => ({ id: uid(100_000 + spaces.indexOf(current)), spaceId: current.id, kind: 'document',
    title: `Published answer ${current.name.slice(-3)}`, summary: 'Fictional reviewed answer.', status: 'published',
    labels: ['comms-saved-reply'], publishedVersion: { body: `Reviewed answer from ${current.name}.` } })
  await context.route('**/api/knowledge-base/**', (route, request) => {
    const url = new URL(request.url())
    if (url.pathname === '/api/knowledge-base/spaces') {
      reads.push({ limit: Number(url.searchParams.get('limit')), teamOwnedOnly: url.searchParams.get('teamOwnedOnly') })
      const selected = candidates.filter(row => row.id !== unreadable.id && row.teamId !== foreign.teamId
        && (url.searchParams.get('teamOwnedOnly') !== 'true' || row.teamId === teamId))
      const result = pageRows(selected, url.searchParams)
      if (emptyFirst && !url.searchParams.has('cursor')) result.data = []
      return route.fulfill({ json: result })
    }
    if (url.pathname === '/api/knowledge-base/search') {
      const input = request.postDataJSON()
      const current = spaces.find(row => row.id === input.spaceId)
      return route.fulfill({ json: { data: current ? [{ page: reply(current), snippet: 'Fictional answer.' }] : [],
        meta: { hasMore: false, nextCursor: null, prevCursor: null } } })
    }
    const current = spaces.find(row => `/api/knowledge-base/pages/${reply(row).id}` === url.pathname)
    if (current) return route.fulfill({ json: { data: reply(current) } })
    return route.fallback()
  })
  return { shell, spaces, reads, teamId, forbiddenNames: [extra.name, foreign.name, unreadable.name],
    conversationId: composer ? shell.ids.conversation : undefined,
    evidence: { rowCounts: { authorizedSpaces: 237, otherOwningScope: 1, foreignTeam: 1, unreadable: 1 },
      selectedTeamId: teamId, emptyContinuingFirstPage: emptyFirst,
      fixtureMode: 'mock-http', identityPath: composer ? 'local-shaped' : 'uoa-shaped' } }
}

export const installAutomations = async (context, { role = 'admin', sharedTemplate = false } = {}) => {
  const shell = await installBaselineFixture(context, { uoa: true, role })
  const reads = []
  const rows = Array.from({ length: 137 }, (_, index) => ({
    id: sharedTemplate ? `${String(110_000 + index).padStart(8, '0')}-0000-4000-8000-000000000001` : uid(110_000 + index),
    workflowTemplateId: uid(sharedTemplate ? 120_000 : 120_000 + index),
    workflowTemplateName: sharedTemplate ? 'Shared workflow' : `Automation ${String(index + 1).padStart(3, '0')}`,
    workflowTemplateVersion: 1, organizationId: ids.org, projectId: ids.project, teamId: ids.team,
    channelId: channels[0].id, status: 'active', active: true, resolvedBindings: {}, config: {}, concurrency: {},
    ...(index === 2 ? {} : { latestRun: index === 1 ? null : { status: 'completed', createdAt: at } }),
    createdByActorType: 'user', createdByActorId: ids.user, createdAt: at, updatedAt: at }))
  const runRecord = (row, index = 0) => ({ id: uid(160_000 + rows.indexOf(row) * 100 + index),
    installationId: row.id, organizationId: ids.org, status: row.latestRun?.status ?? 'completed',
    createdAt: row.latestRun?.createdAt ?? at, updatedAt: row.latestRun?.createdAt ?? at,
    input: {}, output: {}, startedByActorType: 'user', startedByActorId: ids.user })
  const templateRecord = row => ({ id: row.workflowTemplateId, organizationId: ids.org, name: row.workflowTemplateName,
    graph: { steps: [] }, version: 1, bindingSchema: {}, variableSchema: {}, triggers: [],
    requiredEnvironmentTemplateIds: [], createdAt: at, updatedAt: at, createdByActorType: 'user', createdByActorId: ids.user })
  await context.route(/\/api\/workflow[^?]*(?:\?.*)?$/, (route, request) => {
    const url = new URL(request.url())
    reads.push({ path: url.pathname, limit: Number(url.searchParams.get('limit')),
      installationId: url.searchParams.get('installationId'), workflowTemplateId: url.searchParams.get('workflowTemplateId') })
    if (url.pathname === '/api/workflow-installations') {
      const selected = rows.filter(row => (!url.searchParams.has('workflowTemplateId')
        || row.workflowTemplateId === url.searchParams.get('workflowTemplateId'))
        && (!url.searchParams.has('installationId') || row.id === url.searchParams.get('installationId')))
      return route.fulfill({ json: pageRows(selected, url.searchParams) })
    }
    if (url.pathname === '/api/workflows') return route.fulfill({ json:
      pageRows((sharedTemplate ? rows.slice(0, 1) : rows).map(templateRecord), url.searchParams) })
    const templateOwner = rows.find(row => url.pathname === `/api/workflows/${row.workflowTemplateId}`)
    if (templateOwner) return route.fulfill({ json: { data: templateRecord(templateOwner) } })
    const row = rows.find(entry => url.pathname.startsWith(`/api/workflow-installations/${entry.id}`))
    if (row && url.pathname.endsWith('/run')) {
      row.latestRun = { status: 'pending', createdAt: '2026-10-16T09:00:01.000Z' }
      return route.fulfill({ status: 202, json: { data: runRecord(row) } })
    }
    if (row && request.method() === 'PATCH') {
      row.status = request.postDataJSON().status
      row.active = row.status === 'active'
      return route.fulfill({ json: { data: row } })
    }
    if (row && url.pathname.endsWith('/runs')) return route.fulfill({ json:
      pageRows(row.latestRun === null ? [] : Array.from({ length: 25 }, (_, index) => runRecord(row, index)),
        url.searchParams) })
    if (url.pathname.endsWith('/triggers') || url.pathname === '/api/workflow-runs') return route.fulfill({ json: {
      data: [], meta: { hasMore: false, nextCursor: null, prevCursor: null, total: 0 },
    } })
    return route.fallback()
  })
  return { shell, rows, reads, role, sharedTemplate,
    evidence: { rowCounts: { automations: 137 }, selectedTeamId: ids.team,
    fixtureMode: 'mock-http', identityPath: 'uoa-shaped' } }
}
