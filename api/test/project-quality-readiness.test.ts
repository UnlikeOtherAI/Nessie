import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { parseOrganizationId, parseTeamId, type AuthorizedActionContext } from '@nessie/schemas'
import { registerProjectQualityReadinessRoutes } from '../src/routes/project-quality-readiness.js'
import type { RouteDeps } from '../src/routes/types.js'
import {
  buildProjectDashboardSignals,
  isFailedTaskLiveVerification,
  isProjectSentryWebhookTrigger,
} from '../src/services/project-dashboard-signals.js'
import {
  evaluateProjectQualityReadiness,
  type ProjectQualitySignals,
} from '../src/services/project-quality-readiness.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

const PROJECT_ID = '00000000-0000-4000-8000-000000000101'

const emptySignals = (overrides: Partial<ProjectQualitySignals> = {}): ProjectQualitySignals => ({
  projectId: PROJECT_ID,
  hasLiveVerificationTarget: false,
  boardSourceProviders: [],
  bugTaskCount: 0,
  hasSentryTrigger: false,
  hasVerifiedRepoTrigger: false,
  connectedApps: [],
  hasDevThread: false,
  hasDevelopmentDoc: false,
  hasLinkedClientsTickets: false,
  hasProjectBrief: false,
  ...overrides,
})

test('non-software projects and non-project-scoped connectors stay silent without false positives', () => {
  const result = evaluateProjectQualityReadiness(
    emptySignals({
      connectedApps: [
        { name: 'amazon-web-services', label: 'AWS Hosting', projectScoped: true },
        { name: 'sentry', label: 'Team Sentry', projectScoped: false },
      ],
    }),
    { hidden: false, enabled: false, dismissed: [] },
    true,
  )
  assert.equal(result.hasSoftwareSignals, false)
  assert.equal(result.isSoftwareProject, false)
  assert.equal(result.missingCount, 0)
  assert.equal(result.checks.find((c) => c.id === 'bug_tracking')?.status, 'missing')
  assert.equal(result.checks.find((c) => c.id === 'crash_reporting')?.status, 'missing')
  assert.equal(result.checks.find((c) => c.id === 'server_monitoring')?.status, 'missing')
})

test('software projects surface only missing quality checks with exact doorways and strict project-scoped apps', () => {
  const result = evaluateProjectQualityReadiness(
    emptySignals({
      hasDevelopmentDoc: true,
      connectedApps: [
        { name: 'nessie-github', label: 'GitHub', projectScoped: true },
        { name: 'nessie-sentry', label: 'Sentry', projectScoped: true },
        { name: 'nessie-datadog', label: 'Datadog', projectScoped: true },
        { name: 'nessie-posthog', label: 'PostHog', projectScoped: true },
      ],
    }),
    { hidden: false, enabled: false, dismissed: [] },
    true,
  )
  assert.equal(result.hasSoftwareSignals, true)
  assert.equal(result.isSoftwareProject, true)
  assert.equal(result.missingCount, 1)

  const byId = new Map(result.checks.map((item) => [item.id, item]))
  assert.equal(byId.get('bug_tracking')?.status, 'connected')
  assert.equal(byId.get('crash_reporting')?.status, 'connected')
  assert.deepEqual(byId.get('crash_reporting')?.detectedSources, ['Sentry (read-only)'])
  assert.equal(byId.get('crash_reporting')?.actionHref, '/admin/automations')
  assert.equal(byId.get('development_playbook')?.status, 'connected')
  assert.equal(byId.get('server_monitoring')?.status, 'connected')
  assert.equal(byId.get('analytics_demand')?.status, 'connected')
  assert.equal(byId.get('live_verification')?.status, 'missing')
  assert.equal(byId.get('live_verification')?.actionHref, `/projects/${PROJECT_ID}/settings?section=verification`)
  // The brief has its own card on Overview, so it is never counted as a gap here.
  assert.equal(byId.get('project_brief')?.status, 'missing')
})

test('dismissing checks or hiding a software project clears missingCount cleanly', () => {
  const withDismissed = evaluateProjectQualityReadiness(
    emptySignals({
      hasDevThread: true,
      hasDevelopmentDoc: true,
      bugTaskCount: 1,
      hasSentryTrigger: true,
      hasLiveVerificationTarget: true,
      hasLinkedClientsTickets: true,
    }),
    { hidden: false, enabled: false, dismissed: ['server_monitoring'] },
    true,
  )
  assert.equal(withDismissed.isSoftwareProject, true)
  assert.equal(withDismissed.missingCount, 0)
  assert.equal(withDismissed.checks.find((c) => c.id === 'server_monitoring')?.status, 'dismissed')

  const hiddenProject = evaluateProjectQualityReadiness(
    emptySignals({ hasDevThread: true }),
    { hidden: true, enabled: false, dismissed: [] },
    true,
  )
  assert.equal(hiddenProject.isSoftwareProject, false)
  assert.equal(hiddenProject.hidden, true)
  assert.equal(hiddenProject.missingCount, 0)
})

test('Sentry config and Task liveVerification proof predicates match canonical schemas', () => {
  const validConfig = {
    sentry: {
      organizationSlug: 'acme',
      mode: 'new_issues',
      projectId: PROJECT_ID,
      boardId: randomUUID(),
      bugTypeId: randomUUID(),
      routes: [{ projectSlug: 'api', epicId: randomUUID() }],
    },
  }
  assert.equal(isProjectSentryWebhookTrigger(validConfig, PROJECT_ID), true)
  assert.equal(isProjectSentryWebhookTrigger(validConfig, randomUUID()), false)
  assert.equal(isProjectSentryWebhookTrigger({ source: 'sentry' }, PROJECT_ID), false)

  const sha = 'a'.repeat(40)
  assert.equal(
    isFailedTaskLiveVerification(
      {
        liveVerificationRevision: 2,
        liveVerification: {
          state: 'failed',
          projectId: PROJECT_ID,
          mergedSha: sha,
          targetRevision: 5,
          evalRevision: 2,
          observedAt: '2026-12-19T12:00:00.000Z',
          flows: [],
        },
      },
      5,
      PROJECT_ID,
    ),
    true,
  )
  assert.equal(
    isFailedTaskLiveVerification(
      {
        liveVerificationRevision: 2,
        liveVerification: {
          state: 'failed',
          projectId: randomUUID(),
          mergedSha: sha,
          targetRevision: 5,
          evalRevision: 2,
          observedAt: '2026-12-19T12:00:00.000Z',
          flows: [],
        },
      },
      5,
      PROJECT_ID,
    ),
    false,
  )
  assert.equal(
    isFailedTaskLiveVerification(
      {
        liveVerificationRevision: 3,
        liveVerification: {
          state: 'failed',
          projectId: PROJECT_ID,
          mergedSha: sha,
          targetRevision: 5,
          evalRevision: 2,
          observedAt: '2026-12-19T12:00:00.000Z',
          flows: [],
        },
      },
      5,
      PROJECT_ID,
    ),
    false,
  )
})

test('buildProjectDashboardSignals builds all four operational sections with canonical links', () => {
  const quiet = buildProjectDashboardSignals({
    projectId: PROJECT_ID,
    brokenTriggers: [],
    waitingMachineWork: [],
    pendingApprovals: [],
    activeDevThreads: [],
    failedVerificationTasks: [],
    reviewTasks: [],
    customerTasks: [],
    sentryOpenTasks: [],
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
    ],
    pendingApprovals: [
      { id: 'app-1', action: 'tool.invoke', channelId: 'ch-1', toolName: 'publish_release', taskId: null },
      { id: 'app-2', action: 'tool.invoke', channelId: null, toolName: 'rotate_key', taskId: null },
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
    sentryOpenTasks: [
      { id: 'task-crash', title: 'TypeError in webhook handler', priority: 'urgent' },
    ],
    regressedThoughts: [
      {
        id: 'corr-1',
        content: 'Never run git reset --hard in shared worktrees',
        metadata: {
          correction: true,
          status: 'regressed',
          recurrenceCount: 2,
          checkedCount: 3,
          cleanStreak: 0,
          lastNotes: 'Repeated in PR #102',
        },
      },
    ],
  })

  assert.equal(active.needsAction[0]?.href, '/admin/automations/triggers/trig-1')
  assert.equal(active.needsAction[2]?.href, '/channels/ch-1')
  assert.equal(active.needsAction[3]?.href, '/alerts')
  assert.equal(active.engineeringPulse.length, 3)
  assert.equal(active.pressure.length, 2)
  assert.equal(active.regressedCorrections[0]?.lastNotes, 'Repeated in PR #102')
})

databaseTest('GET/PUT readiness and POST correction actions match real writer rows in Postgres 16', async () => {
  const databaseUrl = new URL(process.env.DATABASE_URL!)
  databaseUrl.searchParams.set('application_name', `project-quality-readiness-${randomUUID()}`)
  databaseUrl.searchParams.set('connection_limit', '4')
  const prisma = new PrismaClient({ datasources: { db: { url: databaseUrl.toString() } } })
  const org = await prisma.organization.create({ data: { name: 'Quality Readiness Org' } })
  const member = await prisma.user.create({ data: {} })
  const outsider = await prisma.user.create({ data: {} })
  const anchor = await prisma.project.create({ data: { organizationId: org.id, name: 'Anchor', channelRoot: true } })
  const team = await prisma.team.create({ data: { projectId: anchor.id, name: 'Engineering' } })
  await prisma.project.update({ where: { id: anchor.id }, data: { teamId: team.id } })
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
      liveVerificationTargetRevision: 3,
      members: { create: { userId: member.id, role: 'member' } },
    },
  })
  const agent = await prisma.agent.create({
    data: {
      organizationId: org.id,
      teamId: team.id,
      visibility: 'team',
      name: 'Sentry Bot',
      role: 'engineering',
      ownerUserId: member.id,
    },
  })
  const board = await prisma.board.create({
    data: {
      organizationId: org.id,
      projectId: project.id,
      name: 'Main',
      position: 0,
    },
  })
  const bugType = await prisma.taskType.create({
    data: {
      organizationId: org.id,
      projectId: project.id,
      boardId: board.id,
      name: 'Bug',
      normalizedName: 'bug',
      systemNameKey: 'bug',
      icon: 'bug',
      position: 0,
    },
  })
  const epic = await prisma.task.create({
    data: { organizationId: org.id, projectId: project.id, boardId: board.id, title: 'API Epic', status: 'inbox' },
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
    // Outsider denied
    const deniedGet = await app.inject({ method: 'GET', url: `/api/v1/tasks/projects/${project.id}/quality-readiness` })
    assert.equal(deniedGet.statusCode, 404)

    // Seed real writer rows:
    // 1. Published development.md in team-scoped project space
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
      data: { pageId: page.id, versionNumber: 1, body: '# Rules\nRun tests.', authorId: member.id, authorType: 'user' },
    })
    await prisma.knowledgePage.update({ where: { id: page.id }, data: { publishedVersionId: version.id } })

    // 2. Real Sentry webhook trigger (no scopeProjectId!) + assigned Sentry bug task
    const sentryTask = await prisma.task.create({
      data: {
        organizationId: org.id,
        projectId: project.id,
        boardId: board.id,
        typeId: bugType.id,
        title: 'Crash in billing webhook',
        status: 'assigned',
        assigneeAgentId: agent.id,
        priority: 'urgent',
      },
    })
    const sentryTrigger = await prisma.agentTrigger.create({
      data: {
        agentId: agent.id,
        type: 'webhook',
        enabled: true,
        status: 'error',
        healthReason: 'board_unavailable',
        name: 'Sentry API',
        config: {
          sentry: {
            organizationSlug: 'acme',
            mode: 'new_issues',
            projectId: project.id,
            boardId: board.id,
            bugTypeId: bugType.id,
            routes: [{ projectSlug: 'api', epicId: epic.id }],
          },
        },
      },
    })
    await prisma.agentTriggerDelivery.create({
      data: {
        triggerId: sentryTrigger.id,
        source: 'sentry:issue',
        dedupeKey: `sentry-${randomUUID()}`,
        payload: { ticketId: sentryTask.id },
      },
    })

    // 3. Task with real failed Task.liveVerification proof matching targetRevision 3
    await prisma.task.create({
      data: {
        organizationId: org.id,
        projectId: project.id,
        boardId: board.id,
        title: 'Checkout redirect fix',
        status: 'in_progress',
        liveVerificationRequired: true,
        liveVerificationRevision: 1,
        liveVerification: {
          state: 'failed',
          projectId: project.id,
          mergedSha: 'b'.repeat(40),
          targetRevision: 3,
          evalRevision: 1,
          observedAt: '2026-12-19T12:00:00.000Z',
          flows: [],
        },
      },
    })

    // 4. Regressed project correction with teamId
    const corr = await prisma.thought.create({
      data: {
        organizationId: org.id,
        teamId: team.id,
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
        metadata: { correction: true, status: 'regressed', recurrenceCount: 2, lastNotes: 'Missed in PR #166' },
      },
    })

    currentUserId = member.id
    const res1 = await app.inject({ method: 'GET', url: `/api/v1/tasks/projects/${project.id}/quality-readiness` })
    assert.equal(res1.statusCode, 200)
    const body1 = res1.json().data
    assert.equal(body1.isSoftwareProject, true)
    assert.equal(body1.checks.find((c: { id: string }) => c.id === 'bug_tracking').status, 'connected')
    assert.equal(body1.checks.find((c: { id: string }) => c.id === 'crash_reporting').status, 'connected')
    assert.equal(body1.checks.find((c: { id: string }) => c.id === 'development_playbook').status, 'connected')
    assert.equal(body1.checks.find((c: { id: string }) => c.id === 'server_monitoring').status, 'missing')
    assert.equal(body1.needsAction.length, 1)
    assert.equal(body1.needsAction[0].href, `/admin/automations/triggers/${sentryTrigger.id}`)
    assert.equal(body1.engineeringPulse.length, 1)
    assert.equal(body1.engineeringPulse[0].kind, 'failed_verification')
    assert.equal(body1.pressure.length, 1)
    assert.equal(body1.pressure[0].kind, 'sentry_crash')
    assert.equal(body1.regressedCorrections.length, 1)
    assert.equal(body1.regressedCorrections[0].lastNotes, 'Missed in PR #166')

    // Retire correction inline via POST endpoint -> clears regressedCorrections & soft-deletes!
    const resRetire = await app.inject({
      method: 'POST',
      url: `/api/v1/tasks/projects/${project.id}/corrections/${corr.id}`,
      payload: { action: 'retire', notes: 'Enforced in CI' },
    })
    assert.equal(resRetire.statusCode, 200)
    assert.equal(resRetire.json().data.regressedCorrections.length, 0)
    const retiredThought = await prisma.thought.findUnique({ where: { id: corr.id }, select: { deletedAt: true } })
    assert.ok(retiredThought?.deletedAt, 'Retired correction must set deletedAt to exit lexical recall')

    // Stale/concurrent Keep after Retire is rejected with 409 Conflict (cannot resurrect retired rule!)
    const resStale = await app.inject({
      method: 'POST',
      url: `/api/v1/tasks/projects/${project.id}/corrections/${corr.id}`,
      payload: { action: 'kept' },
    })
    assert.equal(resStale.statusCode, 409)
  } finally {
    await app.close()
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: [member.id, outsider.id] } } })
    await prisma.$disconnect()
  }
})
