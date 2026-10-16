import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import pg from 'pg'
import { Prisma, PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, WorkflowInstallationRecordSchema } from '@nessie/schemas'
import { canActorReadWorkflowInstallation } from '@nessie/team-admin'
import { registerWorkflowInstallationRoutes } from '../src/routes/workflows/installations.js'
import { registerWorkflowRunRoutes } from '../src/routes/workflows/runs.js'
import { listWorkflowInstallations } from '../src/services/workflow-templates.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

// Real resource route + PostgreSQL; actor admission is supplied, not signed/UOA.
dbTest('25 displayed installations project bounded newest run summaries with canonical history entitlement', async t => {
  const prisma = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] })
  const planner = new pg.Client({ connectionString: process.env.DATABASE_URL })
  const app = Fastify()
  const organizationId = randomUUID(), projectId = randomUUID(), userId = randomUUID(), templateId = randomUUID()
  const foreignProjectId = randomUUID()
  const teamId = randomUUID(), foreignTeamId = randomUUID(), channelId = randomUUID(), foreignChannelId = randomUUID()
  const hiddenChannelId = randomUUID(), hiddenId = randomUUID(), foreignId = randomUUID(), noChannelId = randomUUID()
  const installations = Array.from({ length: 26 }, () => randomUUID()).sort().reverse()
  const at = new Date('2026-10-16T09:00:00.000Z')
  const payload = 'PRIVATE_WORKFLOW_PAYLOAD_'.repeat(100)
  const latest = new Map<string, { id: string; status: 'completed' | 'failed' }>()
  let actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: userId, roles: ['member'] },
    tenant: { organizationId, teamId }, actionContext: { requestId: randomUUID() } })
  const statements: Array<{ query: string; params: string }> = []
  let finishMarker: (() => void) | undefined
  prisma.$on('query', event => {
    if (event.query.includes('AS workflow_summary_log_marker')) finishMarker?.()
    else statements.push({ query: event.query, params: event.params })
  })
  const drain = async () => {
    let timer: NodeJS.Timeout | undefined
    const logged = new Promise<void>((resolve, reject) => {
      finishMarker = resolve
      timer = setTimeout(() => reject(new Error('Query log did not drain')), 10_000)
    })
    try { await prisma.$queryRaw(Prisma.sql`SELECT 1 AS workflow_summary_log_marker`); await logged }
    finally { clearTimeout(timer); finishMarker = undefined }
  }
  registerWorkflowInstallationRoutes(app, { prisma, requireActorContext: () => actor,
    isWorkflowInstallationAccessibleToActor: (context, id) => canActorReadWorkflowInstallation(prisma, context, id) })
  registerWorkflowRunRoutes(app, { prisma, requireActorContext: () => actor })
  t.after(async () => {
    await app.close()
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: userId } })
    await Promise.allSettled([prisma.$disconnect(), planner.end()])
  })
  await planner.connect()
  await prisma.organization.create({ data: { id: organizationId, name: 'Run summary fixture' } })
  await prisma.user.create({ data: { id: userId, email: `${userId}@pagination.invalid`, displayName: 'Local reader' } })
  await prisma.organizationMember.create({ data: { organizationId, userId, role: 'member' } })
  await prisma.project.createMany({ data: [projectId, foreignProjectId].map(id => ({
    id, organizationId, name: 'Summary project',
  })) })
  await prisma.team.createMany({ data: [{ id: teamId, projectId }, { id: foreignTeamId, projectId: foreignProjectId }]
    .map(row => ({ ...row, name: row.id })) })
  await prisma.project.update({ where: { id: projectId }, data: { teamId } })
  await prisma.project.update({ where: { id: foreignProjectId }, data: { teamId: foreignTeamId } })
  await prisma.channel.createMany({ data: [
    { id: channelId, teamId, projectId }, { id: hiddenChannelId, teamId, projectId },
    { id: foreignChannelId, teamId: foreignTeamId, projectId: foreignProjectId },
  ].map(row => ({ ...row, organizationId, slug: row.id, label: row.id, visibility: 'protected' as const })) })
  await prisma.channelMember.createMany({ data: [channelId, foreignChannelId].map(id => ({ channelId: id, userId })) })
  await prisma.workflowTemplate.create({ data: { id: templateId, organizationId, name: 'Summary workflow',
    graphJson: { steps: [] }, createdByActorType: 'user', createdByActorId: userId } })
  const installationRows = [...installations.map(id => ({ id, channelId, teamId })),
    { id: hiddenId, channelId: hiddenChannelId, teamId },
    { id: foreignId, channelId: foreignChannelId, teamId: foreignTeamId },
    { id: noChannelId, channelId: null, teamId }]
  await prisma.workflowInstallation.createMany({ data: installationRows.map(row => ({ ...row, organizationId,
    workflowTemplateId: templateId, workflowTemplateVersion: 1, active: true, status: 'active' as const,
    createdByActorType: 'user', createdByActorId: userId, createdAt: at })) })
  for (const [index, installation] of installationRows.entries()) {
    if (index === 24) continue // Explicit never-run case on the displayed page.
    const ties = [randomUUID(), randomUUID()].sort()
    const status = index % 2 ? 'failed' as const : 'completed' as const
    latest.set(installation.id, { id: ties[1]!, status })
    const rows: Prisma.WorkflowRunCreateManyInput[] = Array.from({ length: 998 }, (_, history) => ({
      id: randomUUID(), organizationId, installationId: installation.id, status: 'completed',
      createdAt: new Date(at.getTime() - 1000 * (history + 1)), input: { payload }, output: { payload },
      summary: payload, errorMessage: payload, startedByActorType: 'user', startedByActorId: userId,
    }))
    rows.push(...ties.map((id, position) => ({ id, organizationId, installationId: installation.id,
      status: position === 1 ? status : 'running' as const, createdAt: at, input: { payload }, output: { payload },
      summary: payload, startedByActorType: 'user', startedByActorId: userId })))
    await prisma.workflowRun.createMany({ data: rows })
  }
  await prisma.$executeRawUnsafe('ANALYZE workflow_runs')
  const read = async (channel = channelId) => {
    const response = await app.inject({ url: `/api/workflow-installations?channelId=${channel}&limit=25` })
    assert.equal(response.statusCode, 200, response.body)
    assert.ok(!response.body.includes('PRIVATE_WORKFLOW_PAYLOAD_'))
    return WorkflowInstallationRecordSchema.array().parse(response.json().data)
  }
  const history = (id: string) => app.inject({ url: `/api/workflow-installations/${id}/runs?limit=25` })
  const exact = async (installationId: string, workflowTemplateId = templateId) => {
    const response = await app.inject({ url: '/api/workflow-installations?' +
      new URLSearchParams({ installationId, workflowTemplateId, limit: '1' }) })
    assert.equal(response.statusCode, 200, response.body)
    return response.json()
  }
  await drain(); statements.length = 0
  const first = await read()
  await drain()
  assert.deepEqual(first.map(row => row.id), installations.slice(0, 25))
  for (const row of first) {
    assert.deepEqual(row.latestRun, latest.has(row.id)
      ? { status: latest.get(row.id)!.status, createdAt: at.toISOString() } : null)
  }
  const runSelects = statements.filter(row => row.query.includes('workflow_runs'))
  assert.equal(runSelects.length, 1, 'constant one summary statement for the displayed page')
  const selected = runSelects[0]!
  assert.ok(selected.query.includes('LEFT JOIN LATERAL') && selected.query.includes('LIMIT 1'))
  assert.match(selected.query, /ORDER BY created_at DESC, id DESC/)
  assert.doesNotMatch(selected.query, /\b(input|output|summary|graph_snapshot|error_message)\b/)
  const params = JSON.parse(selected.params) as unknown[]
  assert.deepEqual(params[0], installations.slice(0, 25), 'no sentinel, off-page or inaccessible installation is queried')
  assert.equal(params[1], organizationId)
  const explained = await planner.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${selected.query}`, params)
  const root = explained.rows[0]['QUERY PLAN'][0].Plan
  assert.equal(root['Actual Rows'], 25)
  const limits: Array<{ rows: number; loops: number }> = []
  let scannedRunRows = 0
  const walkPlan = (node: Record<string, unknown>) => {
    if (node['Node Type'] === 'Limit') limits.push({ rows: Number(node['Actual Rows']), loops: Number(node['Actual Loops']) })
    if (node['Relation Name'] === 'workflow_runs') scannedRunRows += Number(node['Actual Loops'])
      * (Number(node['Actual Rows']) + Number(node['Rows Removed by Filter'] ?? 0))
    for (const child of (node['Plans'] ?? []) as Array<Record<string, unknown>>) walkPlan(child)
  }
  walkPlan(root)
  assert.ok(limits.some(node => node.rows <= 1 && node.loops === 25), 'the latest limit executes inside PostgreSQL')
  assert.ok(scannedRunRows <= 25 * 64, 'the representative plan must not sort/materialize each 1000-row history')
  t.diagnostic(JSON.stringify({ proof: 'real-postgres-resource-route', visible: 25, historiesPerRunInstallation: 1000,
    sqlStatementsForLatest: runSelects.length, scannedRunRows, plan: explained.rows[0]['QUERY PLAN'] }))
  statements.length = 0
  const formerRowReads: Awaited<ReturnType<typeof history>>[] = []
  for (const installation of first) {
    const response = await history(installation.id)
    assert.equal(response.statusCode, 200)
    formerRowReads.push(response)
  }
  await drain()
  t.diagnostic(JSON.stringify({ proof: 'explicit-reproduction-of-former-25-row-history-read-pattern',
    historyHttpReads: formerRowReads.length, historySqlStatements: statements.length,
    returnedHistoryRows: formerRowReads.reduce((count, response) => count + response.json().data.length, 0),
    historyResponseBytes: formerRowReads.reduce((count, response) => count + Buffer.byteLength(response.body), 0),
    limitations: 'Route/service count reproduction, not a frozen browser latency comparison.' }))
  assert.equal(formerRowReads[0]!.json().data[0].id, latest.get(installations[0]!)!.id,
    'same deterministic latest as canonical history')
  await drain(); statements.length = 0
  const deepSelection = await exact(installations[25]!)
  await drain()
  assert.deepEqual(deepSelection.data.map((row: { id: string }) => row.id), [installations[25]])
  assert.equal(deepSelection.meta.total, 1)
  const exactSelect = statements.filter(row => row.query.includes('workflow_installations') && row.query.includes('LIMIT'))
  assert.equal(exactSelect.length, 1)
  const exactParams = JSON.parse(exactSelect[0]!.params) as unknown[]
  assert.ok(exactParams.includes(installations[25]) && exactParams.includes(templateId) && exactParams.includes(2),
    'primary-key and owning-template predicates precede the bounded take')
  assert.deepEqual((await exact(installations[25]!, randomUUID())).data, [], 'a mismatched owner never selects another row')
  assert.deepEqual((await exact(randomUUID())).data, [], 'missing selections remain missing')
  assert.equal((await app.inject({ url: `/api/workflow-installations?installationId=invalid&workflowTemplateId=${templateId}` }))
    .statusCode, 400)
  assert.equal((await app.inject({ url: `/api/workflow-installations?installationId=${installations[25]}` })).statusCode, 400)
  for (const [scopeOrganizationId, filters] of [
    [organizationId, { installationId: installations[25]!, workflowTemplateId: templateId,
      entitlementWhere: { id: installations[0]! } }],
    [organizationId, { workflowTemplateId: randomUUID(), entitlementWhere: { workflowTemplateId: templateId } }],
    [organizationId, { channelId: hiddenChannelId, entitlementWhere: { channelId } }],
    [randomUUID(), { entitlementWhere: { organizationId } }],
  ] satisfies Array<[string, Parameters<typeof listWorkflowInstallations>[2]]>) {
    const intersected = await listWorkflowInstallations(prisma, scopeOrganizationId, filters)
    assert.deepEqual(intersected.data, [], 'an authority fragment cannot replace an explicit selector or organization')
    assert.equal(intersected.meta.total, 0)
  }
  const mismatchedId = randomUUID()
  await prisma.workflowInstallation.create({ data: { id: mismatchedId, organizationId, channelId,
    teamId: foreignTeamId, workflowTemplateId: templateId, workflowTemplateVersion: 1, active: true, status: 'active',
    createdAt: new Date(at.getTime() - 100_000), createdByActorType: 'user', createdByActorId: userId } })
  await prisma.workflowRun.create({ data: { organizationId, installationId: mismatchedId, status: 'cancelled',
    createdAt: at, startedByActorType: 'user', startedByActorId: userId, input: { payload } } })
  for (const role of ['member', 'admin']) {
    actor = AuthorizedActionContextSchema.parse({ ...actor, actor: { ...actor.actor, roles: [role] } })
    assert.equal((await read())[0]?.latestRun?.status, latest.get(installations[0]!)!.status)
    assert.deepEqual(await read(foreignChannelId), [])
    assert.equal((await history(foreignId)).statusCode, 404)
    assert.equal((await history(hiddenId)).statusCode, role === 'admin' ? 200 : 404)
    assert.equal((await read(hiddenChannelId)).length, role === 'admin' ? 1 : 0)
    assert.deepEqual((await exact(hiddenId)).data.map((row: { id: string }) => row.id), role === 'admin' ? [hiddenId] : [])
    assert.deepEqual((await exact(foreignId)).data, [], 'an exact ID cannot widen selected-team access')
    assert.equal((await history(mismatchedId)).statusCode, 404, 'canonical history refuses another installing team')
    assert.deepEqual((await exact(mismatchedId)).data, [],
      'a visible channel must not disclose a foreign-team installation or its run summary')
    const globalRuns = await app.inject({ url: '/api/workflow-runs?status=cancelled&limit=25' })
    assert.equal(globalRuns.statusCode, 200, globalRuns.body)
    assert.deepEqual(globalRuns.json().data, [], 'the same installation authority also scopes the global run feed')
    assert.equal(globalRuns.json().meta.total, 0)
    actor = AuthorizedActionContextSchema.parse({ ...actor, tenant: { ...actor.tenant, teamId: foreignTeamId } })
    assert.deepEqual(await read(), [])
    assert.equal((await read(foreignChannelId))[0]?.latestRun?.status, latest.get(foreignId)!.status)
    actor = AuthorizedActionContextSchema.parse({ ...actor, tenant: { ...actor.tenant, teamId } })
  }
  const runId = latest.get(installations[0]!)!.id
  await prisma.channelMember.deleteMany({ where: { channelId, userId } })
  actor = AuthorizedActionContextSchema.parse({ ...actor, actor: { ...actor.actor, roles: ['member'] } })
  const revoked = await exact(installations[25]!)
  assert.deepEqual(revoked.data, [])
  assert.equal(revoked.meta.total, 0)
  await prisma.channelMember.create({ data: { channelId, userId } })
  await prisma.workflowRun.update({ where: { id: runId }, data: { status: 'cancelled' } })
  assert.equal((await read())[0]?.latestRun?.status, 'cancelled')
  const newerId = randomUUID(), newerAt = new Date(at.getTime() + 1000)
  await prisma.workflowRun.create({ data: { id: newerId, organizationId, installationId: installations[0]!,
    createdAt: newerAt, status: 'pending', startedByActorType: 'user', startedByActorId: userId } })
  assert.deepEqual((await read())[0]?.latestRun, { status: 'pending', createdAt: newerAt.toISOString() })
  await prisma.workflowRun.delete({ where: { id: newerId } })
  assert.equal((await read())[0]?.latestRun?.status, 'cancelled')
  const admittedRuns = await app.inject({ url: '/api/workflow-runs?status=cancelled&limit=25' })
  assert.equal(admittedRuns.statusCode, 200, admittedRuns.body)
  assert.deepEqual(admittedRuns.json().data.map((row: { id: string }) => row.id), [runId])
  assert.equal(admittedRuns.json().meta.total, 1, 'the feed still includes the matching admitted run')
  const noChannel = await app.inject({ url: `/api/workflow-installations?workflowTemplateId=${templateId}&limit=100` })
  assert.ok(noChannel.json().data.some((row: { id: string }) => row.id === noChannelId))
  assert.equal((await history(noChannelId)).statusCode, 200)
  // Legacy non-user list metadata does not grant the history that the canonical route refuses.
  await prisma.channel.update({ where: { id: channelId }, data: { visibility: 'public' } })
  for (const actorType of ['agent', 'service']) {
    actor = AuthorizedActionContextSchema.parse({ ...actor, actor: { actorType, actorId: randomUUID(), roles: [] } })
    await drain(); statements.length = 0
    const nonHuman = await read()
    await drain()
    assert.equal(nonHuman.length, 25)
    assert.ok(nonHuman.every(row => row.latestRun === undefined))
    assert.ok(!statements.some(row => row.query.includes('workflow_runs')))
    assert.equal((await history(installations[0]!)).statusCode, 404)
    const noOverride = await app.inject({ url: '/api/workflow-installations?includeLatestRun=true&limit=25' })
    assert.ok(noOverride.json().data.every((row: { latestRun?: unknown }) => row.latestRun === undefined))
  }
})
