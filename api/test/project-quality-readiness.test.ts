import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { parseOrganizationId, parseTeamId, type AuthorizedActionContext } from '@nessie/schemas'
import { registerProjectQualityReadinessRoutes } from '../src/routes/project-quality-readiness.js'
import type { RouteDeps } from '../src/routes/types.js'
import { buildProjectDashboardSignals } from '../src/services/project-dashboard-signals.js'
import {
  evaluateProjectQualityReadiness,
  readProjectQualityReadiness,
  updateProjectQualityPreferences,
  type ProjectQualitySignals,
} from '../src/services/project-quality-readiness.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

const PROJECT_ID = '00000000-0000-4000-8000-000000000101'

const emptySignals = (overrides: Partial<ProjectQualitySignals> = {}): ProjectQualitySignals => ({
  projectId: PROJECT_ID,
  hasLiveVerificationTarget: false,
  boardSourceProviders: [],
  activeTaskCount: 0,
  hasBugTaskType: false,
  hasSentryTrigger: false,
  hasVerifiedRepoTrigger: false,
  connectedApps: [],
  hasProjectComputer: false,
  hasDevThread: false,
  hasDevelopmentDoc: false,
  hasActiveClientsEndpoint: false,
  ...overrides,
})

test('non-software projects stay silent with zero missing notifications by default', () => {
  const result = evaluateProjectQualityReadiness(
    emptySignals({ activeTaskCount: 4 }),
    { hidden: false, enabled: false, dismissed: [] },
    true,
  )
  assert.equal(result.hasSoftwareSignals, false)
  assert.equal(result.isSoftwareProject, false)
  assert.equal(result.missingCount, 0)
})

test('software projects surface only missing quality checks with exact doorways', () => {
  const result = evaluateProjectQualityReadiness(
    emptySignals({
      hasProjectComputer: true,
      hasDevelopmentDoc: true,
      hasBugTaskType: true,
      connectedApps: [{ name: 'sentry', label: 'Sentry', projectScoped: true }],
    }),
    { hidden: false, enabled: false, dismissed: [] },
    true,
  )
  assert.equal(result.hasSoftwareSignals, true)
  assert.equal(result.isSoftwareProject, true)
  assert.equal(result.missingCount, 3)

  const byId = new Map(result.checks.map((item) => [item.id, item]))
  assert.equal(byId.get('bug_tracking')?.status, 'connected')
  assert.equal(byId.get('crash_reporting')?.status, 'connected')
  assert.equal(byId.get('development_playbook')?.status, 'connected')
  assert.equal(byId.get('server_monitoring')?.status, 'missing')
  assert.equal(byId.get('analytics_demand')?.status, 'missing')
  assert.equal(byId.get('live_verification')?.status, 'missing')
  assert.equal(byId.get('live_verification')?.actionHref, `/projects/${PROJECT_ID}/settings?section=verification`)
})

test('dismissing individual checks or hiding a software project clears missingCount cleanly', () => {
  const withDismissed = evaluateProjectQualityReadiness(
    emptySignals({
      hasProjectComputer: true,
      hasDevelopmentDoc: true,
      hasBugTaskType: true,
      hasSentryTrigger: true,
      hasLiveVerificationTarget: true,
      hasActiveClientsEndpoint: true,
    }),
    { hidden: false, enabled: false, dismissed: ['server_monitoring'] },
    true,
  )
  assert.equal(withDismissed.isSoftwareProject, true)
  assert.equal(withDismissed.missingCount, 0)
  assert.equal(withDismissed.checks.find((c) => c.id === 'server_monitoring')?.status, 'dismissed')

  const hiddenProject = evaluateProjectQualityReadiness(
    emptySignals({ hasProjectComputer: true }),
    { hidden: true, enabled: false, dismissed: [] },
    true,
  )
  assert.equal(hiddenProject.isSoftwareProject, false)
  assert.equal(hiddenProject.hidden, true)
  assert.equal(hiddenProject.missingCount, 0)
})

test('custom monitoring & analytics apps count regardless of company vendor choice', () => {
  const result = evaluateProjectQualityReadiness(
    emptySignals({
      hasVerifiedRepoTrigger: true,
      boardSourceProviders: ['linear'],
      hasLiveVerificationTarget: true,
      hasDevelopmentDoc: true,
      connectedApps: [
        { name: 'bugsnag-custom', label: 'Bugsnag', projectScoped: true },
        { name: 'prometheus-ops', label: 'Prometheus Uptime', projectScoped: false },
        { name: 'posthog', label: 'PostHog', projectScoped: true },
      ],
    }),
    { hidden: false, enabled: false, dismissed: [] },
    false,
  )
  assert.equal(result.isSoftwareProject, true)
  assert.equal(result.missingCount, 0)
  assert.equal(result.canManage, false)
  assert.deepEqual(
    result.checks.find((c) => c.id === 'crash_reporting')?.detectedSources,
    ['Bugsnag'],
  )
  assert.deepEqual(
    result.checks.find((c) => c.id === 'server_monitoring')?.detectedSources,
    ['Prometheus Uptime'],
  )
  assert.deepEqual(
    result.checks.find((c) => c.id === 'analytics_demand')?.detectedSources,
    ['PostHog'],
  )
})

test('readProjectQualityReadiness and updateProjectQualityPreferences round-trip with team isolation', async () => {
  const orgId = '00000000-0000-4000-8000-000000000001'
  const teamId = '00000000-0000-4000-8000-000000000010'
  const userId = '00000000-0000-4000-8000-000000000099'
  const settings = new Map<string, { id: string; value: unknown }>()

  const fakePrisma = {
    scopedSetting: {
      findFirst: async ({ where }: { where: { key: string; teamId: string } }) =>
        settings.get(`${where.teamId}:${where.key}`) ?? null,
      create: async ({ data }: { data: { key: string; teamId: string; value: unknown } }) => {
        settings.set(`${data.teamId}:${data.key}`, { id: 'setting-1', value: data.value })
      },
      update: async ({ where, data }: { where: { id: string }; data: { value: unknown } }) => {
        for (const [k, v] of settings.entries()) {
          if (v.id === where.id) settings.set(k, { id: v.id, value: data.value })
        }
      },
    },
    boardSource: { findMany: async () => [{ provider: 'github' }] },
    task: { count: async () => 2 },
    taskType: { findFirst: async () => null },
    agentTrigger: { findMany: async () => [{ config: { source: 'sentry' } }] },
    mcpServerInstance: { findMany: async () => [] },
    executorProjectAccess: { count: async () => 1 },
    devThreadLink: { count: async () => 0 },
    knowledgePage: { count: async () => 0 },
    commsEndpoint: { count: async () => 0 },
  } as unknown as Parameters<typeof readProjectQualityReadiness>[0]

  const initial = await readProjectQualityReadiness(fakePrisma, {
    organizationId: orgId,
    teamId,
    projectId: PROJECT_ID,
    liveVerificationTarget: null,
    canManage: true,
  })
  assert.equal(initial.isSoftwareProject, true)
  assert.equal(initial.missingCount, 4)

  await updateProjectQualityPreferences(fakePrisma, {
    organizationId: orgId,
    teamId,
    projectId: PROJECT_ID,
    updatedByUserId: userId,
    patch: { dismissCheckId: 'server_monitoring' },
  })
  const afterDismiss = await readProjectQualityReadiness(fakePrisma, {
    organizationId: orgId,
    teamId,
    projectId: PROJECT_ID,
    liveVerificationTarget: null,
    canManage: true,
  })
  assert.equal(afterDismiss.missingCount, 3)
  assert.equal(afterDismiss.checks.find((c) => c.id === 'server_monitoring')?.status, 'dismissed')

  await updateProjectQualityPreferences(fakePrisma, {
    organizationId: orgId,
    teamId,
    projectId: PROJECT_ID,
    updatedByUserId: userId,
    patch: { restoreCheckId: 'server_monitoring', hidden: true },
  })
  const afterHide = await readProjectQualityReadiness(fakePrisma, {
    organizationId: orgId,
    teamId,
    projectId: PROJECT_ID,
    liveVerificationTarget: null,
    canManage: true,
  })
  assert.equal(afterHide.hidden, true)
  assert.equal(afterHide.isSoftwareProject, false)
  assert.equal(afterHide.missingCount, 0)
})

test('buildProjectDashboardSignals builds all four operational sections and stays empty when healthy', () => {
  const quiet = buildProjectDashboardSignals({
    projectId: PROJECT_ID,
    brokenTriggers: [],
    waitingMachineWork: [],
    pendingApprovals: [],
    activeDevThreads: [],
    failedVerificationTasks: [],
    reviewTasks: [],
    customerTasks: [],
    sentryUntriagedTasks: [],
    regressedThoughts: [
      { id: 't-active', content: 'Keep SQL parameterized', metadata: { correction: true, status: 'active' } },
      { id: 't-note', content: 'Ordinary memory', metadata: { status: 'regressed' } },
    ],
  })
  assert.deepEqual(quiet, {
    needsAction: [],
    engineeringPulse: [],
    pressure: [],
    regressedCorrections: [],
  })

  const active = buildProjectDashboardSignals({
    projectId: PROJECT_ID,
    brokenTriggers: [
      { id: 'trig-1', name: 'Sentry Triage', status: 'needs_reauthorization', healthReason: 'identity_unverifiable' },
    ],
    waitingMachineWork: [
      { taskId: 'task-wait', taskTitle: 'Fix build pipeline' },
      { taskId: 'task-wait', taskTitle: 'Fix build pipeline' },
    ],
    pendingApprovals: [
      { id: 'app-1', action: 'tool.invoke', toolName: 'publish_release', channelId: 'chan-1', taskId: null },
    ],
    activeDevThreads: [
      { id: 'dev-1', taskId: 'task-live', title: 'Add dashboard checks', state: 'working', waitingKind: null, model: 'claude-sonnet-4-6' },
    ],
    failedVerificationTasks: [
      { id: 'task-verify', title: 'Login redirect fix' },
    ],
    reviewTasks: [
      { id: 'task-live', title: 'Add dashboard checks' },
      { id: 'task-rev', title: 'Billing invoice export' },
    ],
    customerTasks: [
      { id: 'task-cust', title: 'Checkout hangs on Safari', priority: 'high' },
    ],
    sentryUntriagedTasks: [
      { id: 'task-crash', title: 'TypeError in webhook handler', priority: 'urgent' },
    ],
    regressedThoughts: [
      {
        id: 'corr-1',
        content: 'Never run git reset --hard in shared worktrees',
        metadata: { correction: true, status: 'regressed', recurrenceCount: 2 },
      },
    ],
  })

  assert.equal(active.needsAction.length, 3)
  assert.equal(active.needsAction[0]?.kind, 'trigger_health')
  assert.equal(active.needsAction[0]?.tone, 'stopped')
  assert.equal(active.needsAction[0]?.href, '/admin/automations#trigger-trig-1')
  assert.equal(active.needsAction[1]?.kind, 'waiting_machine')
  assert.equal(active.needsAction[2]?.kind, 'approval')
  assert.equal(active.needsAction[2]?.href, '/channels/chan-1')

  assert.equal(active.engineeringPulse.length, 3)
  assert.equal(active.engineeringPulse[0]?.kind, 'coding_session')
  assert.equal(active.engineeringPulse[0]?.model, 'claude-sonnet-4-6')
  assert.equal(active.engineeringPulse[1]?.kind, 'failed_verification')
  assert.equal(active.engineeringPulse[2]?.kind, 'awaiting_review')
  assert.equal(active.engineeringPulse[2]?.id, 'review:task-rev')

  assert.equal(active.pressure.length, 2)
  assert.equal(active.pressure[0]?.kind, 'sentry_crash')
  assert.equal(active.pressure[1]?.kind, 'customer_ticket')

  assert.equal(active.regressedCorrections.length, 1)
  assert.equal(active.regressedCorrections[0]?.recurrenceCount, 2)
  assert.equal(active.regressedCorrections[0]?.href, `/projects/${PROJECT_ID}/docs`)
})

databaseTest('GET and PUT quality-readiness routes execute all live Prisma queries with entitlement and dismissal persistence', async () => {
  const databaseUrl = new URL(process.env.DATABASE_URL!)
  databaseUrl.searchParams.set('application_name', `project-quality-readiness-${randomUUID()}`)
  databaseUrl.searchParams.set('connection_limit', '4')
  const prisma = new PrismaClient({ datasources: { db: { url: databaseUrl.toString() } } })
  const org = await prisma.organization.create({ data: { name: 'Quality Readiness Org' } })
  const member = await prisma.user.create({ data: {} })
  const outsider = await prisma.user.create({ data: {} })
  const anchor = await prisma.project.create({ data: { organizationId: org.id, name: 'Anchor' } })
  const team = await prisma.team.create({ data: { projectId: anchor.id, name: 'Engineering' } })
  await prisma.organizationMember.createMany({
    data: [member, outsider].map((u) => ({ organizationId: org.id, userId: u.id, role: 'member' })),
  })
  await prisma.teamMember.createMany({
    data: [member, outsider].map((u) => ({ teamId: team.id, userId: u.id, role: 'member' })),
  })
  const project = await prisma.project.create({
    data: {
      organizationId: org.id,
      teamId: team.id,
      name: 'Core Platform',
      visibility: 'protected',
      liveVerificationTarget: { url: 'https://staging.example.test' },
      members: { create: { userId: member.id, role: 'member' } },
    },
  })

  let currentUserId = outsider.id
  const actor = (): AuthorizedActionContext => ({
    actor: { actorType: 'user', actorId: currentUserId, roles: ['member'] },
    tenant: { organizationId: parseOrganizationId(org.id), teamId: parseTeamId(team.id) },
    actionContext: { requestId: randomUUID() },
  })
  const app = Fastify()
  registerProjectQualityReadinessRoutes(app, {
    prisma,
    requireActorContext: actor,
    requireProjectModifier: async (
      ctx: AuthorizedActionContext,
      _pid: string,
      reply: { code: (n: number) => { send: (v: unknown) => void } },
    ) => {
      if (ctx.actor.actorId !== member.id) {
        reply.code(403).send({ error: { code: 'FORBIDDEN', message: 'Forbidden' } })
        return false
      }
      return true
    },
  } as unknown as RouteDeps)

  try {
    // Protected project: outsider gets 404 on GET and 403 on PUT.
    const deniedGet = await app.inject({ method: 'GET', url: `/api/v1/tasks/projects/${project.id}/quality-readiness` })
    assert.equal(deniedGet.statusCode, 404)
    const deniedPut = await app.inject({
      method: 'PUT',
      url: `/api/v1/tasks/projects/${project.id}/quality-readiness`,
      payload: { dismissCheckId: 'server_monitoring' },
    })
    assert.equal(deniedPut.statusCode, 403)

    // Seed published development.md + regressed project correction in real Postgres.
    const space = await prisma.knowledgeSpace.create({
      data: {
        name: 'Project Documents',
        organizationId: org.id,
        projectId: project.id,
        teamId: team.id,
        visibility: 'project',
        createdBy: member.id,
      },
    })
    const page = await prisma.knowledgePage.create({
      data: {
        organizationId: org.id,
        projectId: project.id,
        spaceId: space.id,
        title: 'development.md',
        status: 'published',
        createdBy: member.id,
        visibility: 'project',
      },
    })
    const version = await prisma.knowledgePageVersion.create({
      data: {
        pageId: page.id,
        versionNumber: 1,
        body: '# Rules\nRun tests.',
        authorId: member.id,
        authorType: 'user',
      },
    })
    await prisma.knowledgePage.update({ where: { id: page.id }, data: { publishedVersionId: version.id } })
    await prisma.thought.create({
      data: {
        organizationId: org.id,
        projectId: project.id,
        ownerId: member.id,
        ownerType: 'user',
        audienceType: 'project',
        audienceId: project.id,
        visibility: 'project',
        memoryType: 'procedural',
        memoryCategory: 'constraint',
        content: 'Always register new worker DB tests in worker-components.mjs',
        contentHash: randomUUID(),
        metadata: { correction: true, status: 'regressed', recurrenceCount: 2 },
      },
    })

    currentUserId = member.id
    const res1 = await app.inject({ method: 'GET', url: `/api/v1/tasks/projects/${project.id}/quality-readiness` })
    assert.equal(res1.statusCode, 200)
    const body1 = res1.json().data
    assert.equal(body1.isSoftwareProject, true)
    assert.equal(body1.checks.find((c: { id: string }) => c.id === 'live_verification').status, 'connected')
    assert.equal(body1.checks.find((c: { id: string }) => c.id === 'development_playbook').status, 'connected')
    assert.equal(body1.checks.find((c: { id: string }) => c.id === 'crash_reporting').status, 'missing')
    assert.equal(body1.regressedCorrections.length, 1)
    assert.equal(body1.regressedCorrections[0].recurrenceCount, 2)

    // Dismiss crash_reporting and confirm persistence.
    const res2 = await app.inject({
      method: 'PUT',
      url: `/api/v1/tasks/projects/${project.id}/quality-readiness`,
      payload: { dismissCheckId: 'crash_reporting' },
    })
    assert.equal(res2.statusCode, 200)
    const body2 = res2.json().data
    assert.equal(body2.checks.find((c: { id: string }) => c.id === 'crash_reporting').status, 'dismissed')
    assert.equal(body2.missingCount, body1.missingCount - 1)
  } finally {
    await app.close()
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: [member.id, outsider.id] } } })
    await prisma.$disconnect()
  }
})
