import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import test from 'node:test'

import { createMockLlmServer, parseScenario } from '@nessie/mock-llm'
import Fastify from 'fastify'
import { captureActorAuthorityReference, OrchestrateDecideJobPayloadSchema, parseUserId, RunExecuteJobPayloadSchema,
  type AuthorizedActionContext, type CrmWatchEvent } from '@nessie/schemas'
import type { Prisma } from '@prisma/client'
import type { WsEventMessage } from '@nessie/runtime'
import type { BoardWatchEvent } from '@nessie/team-admin'
import type { UserSseConnection } from '../../api/src/realtime/connection-types.js'
import type { RouteDeps } from '../../api/src/routes/types.js'
import { seedWorkflowInstallation, seedWorkflowRun, workflowLocalActor } from '../test/db/workflow-local-fixture.js'
import { createOutputEvidence } from './output-recipient-evidence.js'

test('CRM watch reaches its authorized DM and board and call outputs respect recipient scope',
  { timeout: 1_200_000 }, async t => {
    assert.equal(Reflect.get(globalThis, Symbol.for('nessie.test.loopbackOnly')), true,
      'Preload scripts/agent-permissions/loopback-only.cjs through NODE_OPTIONS')
    const address = new URL(process.env.DATABASE_URL ?? '')
    assert.ok(['postgres:', 'postgresql:'].includes(address.protocol)
      && ['localhost', '127.0.0.1', '[::1]'].includes(address.hostname)
      && !address.searchParams.has('host') && address.pathname === '/utility_outputs_test',
    'Use a newly migrated loopback database named utility_outputs_test')
    const evidence = createOutputEvidence()
    t.after(() => { t.diagnostic(JSON.stringify({ directory: evidence.directory, index: evidence.finish() })) })

    const marker = 'Synthetic observer calibration completed.'
    const mock = await createMockLlmServer({ scenario: parseScenario({
      name: 'utility-output-observer', turns: [{ text: marker }],
    }) })
    const stop: (() => Promise<unknown>)[] = [() => mock.close()]
    t.after(async () => { for (const close of stop) await close() })
    Object.assign(process.env, { NESSIE_DB_URL: process.env.DATABASE_URL, NESSIE_MODEL_PROVIDER: 'openai',
      NESSIE_MODEL_NAME: 'mock-model', NESSIE_MODEL_BASE_URL: mock.url + '/v1',
      NESSIE_MODEL_API_KEY: 'mock-token', OPENAI_API_KEY: 'mock-token' })

    const { seedScope, startMockPipeline } = await import('./pipeline.js')
    const { prepareLocalFixtureActor } = await import('./local-human-authority.js')
    const { registerAlertRoutes } = await import('../../api/src/routes/alerts.js')
    const { registerThreadReplyRoutes } = await import('../../api/src/routes/thread-replies.js')
    const { createRealtimeDeliveryEntitlements } = await import('../../api/src/realtime/delivery-entitlements.js')
    const { createWsNotificationDelivery } = await import('../../api/src/realtime/notification-delivery.js')
    const { createLivePersonDisplayResolver, startCallForUser } = await import('@nessie/team-admin')
    const { notifyBoardWatchers } = await import('../src/control/board-watch-notify.js')
    const { handleBudgetAlertDispatch } = await import('../src/control/budget-alert-dispatch.js')
    const { executeWorkflowRun } = await import('../src/control/workflows.js')
    const { handleCallRingTimeout } = await import('../src/control/call-lifecycle.js')
    const { checkCrmRecordWatch } = await import('../src/control/crm-record-watch.js')
    const { dispatchOrchestratorDecisions } = await import('../src/run/orchestrate-dispatch.js')
    const { executeRunJob } = await import('../src/run/execute.js')
    const { resolveDeepCrmPerson } = await import('@nessie/runtime')
    const { loadConfig } = await import('@nessie/config')
    const pipeline = await startMockPipeline({ workers: 0 })
    stop.unshift(() => pipeline.stop())
    const { prisma } = pipeline
    assert.equal(await prisma.organization.count(), 0, 'The run subscriber must only see this fixture')
    assert.equal(await prisma.queueJob.count(), 0, 'Use an empty queue')

    // Same physical boundary as trigger-resource-evidence: observe the real
    // worker's stream.start after forwarding it to the Postgres transport.
    const starts: { runId: string; threadId: string }[] = []
    const transport = pipeline.deps.realtimeTransport
    const publishSse = transport.publishSse.bind(transport)
    transport.publishSse = async (...args: Parameters<typeof publishSse>) => {
      const [threadId, event, frame] = args
      const published = await publishSse(...args)
      if (event === 'stream.start' && frame && typeof frame === 'object' && 'runId' in frame
        && typeof frame.runId === 'string') starts.push({ runId: frame.runId, threadId })
      return published
    }
    const scope = await seedScope(prisma, 'utility-outputs')
    const { organizationId, projectId, teamId, channelId, agentId, userId: owner } = scope
    await prisma.agent.update({ where: { id: agentId }, data: { visibility: 'team', agentKind: 'shared' } })
    // Revocation may publish a setup notice through the installation's PA.
    await prisma.agent.create({ data: { organizationId, name: 'Personal Assistant', agentKind: 'personal_assistant',
      systemManaged: true, visibility: 'team', surfacePolicy: 'dm_only', delegationMode: 'act_as_requesting_user' } })
    await evidence.checkpoint('calibration-before', { organizationId, teamId, channelId })
    const watchOwner = { actor: { actorId: owner, actorType: 'user', roles: ['owner'] },
      actionContext: { requestId: randomUUID() }, tenant: { organizationId, teamId, projectId },
    } as AuthorizedActionContext
    const calibrationThread = await prisma.thread.create({ data: { channelId } })
    const prompt = await prisma.message.create({ data: { threadId: calibrationThread.id,
      content: 'Calibrate the physical start observer.', role: 'user', userId: owner } })
    const ingress = OrchestrateDecideJobPayloadSchema.parse({
      actorContext: await prepareLocalFixtureActor(prisma, watchOwner),
      channelId, threadId: calibrationThread.id, messageId: prompt.id, role: 'user', content: prompt.content,
      channelAgents: [{ id: agentId, name: 'Calibration agent', role: 'assistant', systemPrompt: null }],
    })
    await prisma.queueJob.create({ data: { topic: 'orchestrate.decide', idempotencyKey: `orchestrate:${prompt.id}`,
      status: 'done', completedAt: new Date(), payload: ingress as unknown as Prisma.InputJsonValue } })
    await dispatchOrchestratorDecisions({ prisma, realtimeTransport: transport }, ingress,
      { systemChannelType: null }, [{ agentId, action: 'reply' }])
    const initialRun = await prisma.run.findFirstOrThrow({ where: { threadId: calibrationThread.id, agentId } })
    const abort = new AbortController()
    let beforeCrmDispatch: Promise<void> | undefined
    const subscription = pipeline.queueProvider.subscribe('run.execute', async (job, { signal }) => {
      const payload = RunExecuteJobPayloadSchema.parse(job.payload)
      if (payload.actorContext.actionContext.purpose === 'crm_record_watch') await beforeCrmDispatch
      await executeRunJob(pipeline.deps, payload,
        { attempt: job.attempt, maxAttempts: job.maxAttempts }, { signal })
    }, { signal: abort.signal })
    stop.unshift(async () => { abort.abort(); await subscription.done })
    const observed = await pipeline.waitForTerminalRuns([initialRun.id], 120_000)
    const calibration = { runId: initialRun.id, threadId: calibrationThread.id }
    assert.equal(observed.get(initialRun.id), 'completed')
    assert.deepEqual(starts, [calibration])
    assert.equal(await prisma.message.count({ where: { threadId: calibration.threadId, content: marker } }), 1)
    await evidence.checkpoint('calibration-after', { organizationId, teamId, channelId, calibration })
    t.diagnostic(JSON.stringify({ calibration }))

    const binding = { externalOrgId: 'synthetic-org', externalTeamId: 'synthetic-team' }
    const authority = await prisma.commsCrmAuthority.create({ data: { organizationId, teamId,
      provider: 'deepcrm', connectionRef: 'synthetic-watch', ...binding,
      objectType: 'company', displayNameAttribute: 'name' } })
    const watch = await prisma.commsCrmRecordWatch.create({ data: {
      organizationId, teamId, userId: owner, objectId: randomUUID(), recordId: randomUUID(),
      authorityId: authority.id, enabled: true, level: 'any', target: 'agent', agentId, criteria: '', cursor: '0',
      authorizerOrigin: captureActorAuthorityReference(watchOwner) as unknown as Prisma.InputJsonValue,
    }, include: { authority: true } })
    const event: CrmWatchEvent = { id: randomUUID(), seq: '1', group_id: null, kind: 'set',
      attribute: 'name', relation_type: null, occurred_at: new Date().toISOString(),
      record: { id: watch.recordId, object_type: 'company', display_name: 'Private synthetic CRM label' },
      old_value: null, new_value: 'Private synthetic CRM value' }
    const queuedEvent: CrmWatchEvent = { ...event, id: randomUUID(), seq: '2' }
    const deniedEvent: CrmWatchEvent = { ...event, id: randomUUID(), seq: '3' }
    const feedPlan = evidence.freeze([
      '19.05', 'worker', 'configured-service', 'read-input', 'inference', 'crm-watch-audience',
    ], {
      team: teamId, fixtureRevision: event.id, taskScope: watch.id, census: 'frozen',
      allow: { principal: owner, target: watch.recordId, grantRevision: 'selected-team-membership' },
      deny: { principal: owner, target: watch.recordId, grantRevision: 'withdrawn-selected-team-membership' },
      apiComparator: 'No public CRM watch feed read as the configured service. Human CRM reads change the actor.',
    })
    const entryPlan = evidence.freeze([
      '19.05', 'worker', 'configured-service', 'start-watch-agent', 'admission', 'crm-watch-audience',
    ], {
      team: teamId, fixtureRevision: event.id, taskScope: watch.id, census: 'supplemental',
      allow: { principal: agentId, target: watch.recordId, grantRevision: 'selected-team-membership' },
      deny: { principal: agentId, target: watch.recordId, grantRevision: 'archived-agent-dm' },
      apiComparator: 'Public CRM record GET does not admit the captured agent principal.',
    })
    const feedReads: { attempt: string; actor: string; record: string; sequence: string }[] = []
    await checkCrmRecordWatch({ prisma, pool: pipeline.pool, connection: { mcpUrl: mock.url, identity: null },
      readFeed: async (_connection, current, actor) => {
        feedReads.push({ attempt: feedPlan.arm('allow').attempts.worker, actor: actor.actor.actorId,
          record: current.recordId, sequence: event.seq })
        return { changes: [event], next_cursor: '1', has_more: false }
      },
    }, watch)
    assert.equal(feedReads.length, 1)
    assert.equal(feedReads[0]?.actor, owner)
    feedPlan.capture('allowed-feed-effect', feedReads[0])
    const admitted = await prisma.run.findFirstOrThrow({
      where: { agentId, triggerDelivery: { source: 'crm_record_watch' } },
      include: { triggerDelivery: true, trigger: true },
    })
    assert.equal(admitted.triggerDelivery?.source, 'crm_record_watch')
    assert.ok(await prisma.independentRunAdmissionReceipt.findUnique({ where: { runId: admitted.id } }))
    const job = await prisma.queueJob.findFirstOrThrow({ where: { topic: 'run.execute',
      payload: { path: ['runId'], equals: admitted.id } } })
    const queued = RunExecuteJobPayloadSchema.parse(job.payload)
    assert.equal(queued.actorContext.actor.actorId, agentId)
    assert.equal(queued.actorContext.actionContext.effectiveUserId, owner)
    assert.equal(queued.actorContext.tenant.teamId, teamId)
    assert.deepEqual(resolveDeepCrmPerson(queued.actorContext, binding), { refusal: 'not_signed_in' })
    const settled = await pipeline.waitForTerminalRuns([admitted.id], 120_000)
    // A legacy-shaped Trigger keeps its original CRM receipt and canonical DM.
    assert.equal(admitted.trigger?.type, 'event')
    assert.equal(admitted.trigger?.eventName, null)
    assert.equal(admitted.trigger?.targetThreadId, null)
    assert.equal(settled.get(admitted.id), 'completed')
    const crmStart = { runId: admitted.id, threadId: admitted.threadId }
    assert.deepEqual(starts, [calibration, crmStart])
    const scopedReplies = await prisma.message.findMany({
      where: { threadId: admitted.threadId, content: marker },
      select: { id: true, threadId: true, role: true, content: true },
    })
    assert.equal(scopedReplies.length, 1)
    assert.equal(scopedReplies[0]?.role, 'assistant')
    entryPlan.capture('allowed-worker-admission', { attempt: entryPlan.arm('allow').attempts.worker,
      actor: queued.actorContext, delivery: admitted.triggerDelivery, trigger: admitted.trigger,
      queueJob: job.id, runId: admitted.id, status: settled.get(admitted.id),
      starts: starts.slice(1), replies: scopedReplies })
    t.diagnostic(JSON.stringify({ crmRun: admitted.id, status: settled.get(admitted.id), starts: starts.slice(1) }))

    const queueGate = Promise.withResolvers<void>()
    beforeCrmDispatch = queueGate.promise
    const watchThread = await prisma.thread.findUniqueOrThrow({ where: { id: admitted.threadId } })
    const refreshWatch = () => prisma.commsCrmRecordWatch.findUniqueOrThrow({ where: { id: watch.id },
      include: { authority: true } })
    let revokedRunId: string
    let messageCountBeforeDispatch: number
    try {
      await checkCrmRecordWatch({ prisma, pool: pipeline.pool, connection: { mcpUrl: mock.url, identity: null },
        readFeed: async () => ({ changes: [queuedEvent], next_cursor: queuedEvent.seq, has_more: false }),
      }, await refreshWatch())
      const pending = await prisma.run.findFirstOrThrow({ where: { triggerId: admitted.triggerId,
        triggerDelivery: { dedupeKey: `${watch.revision}:${queuedEvent.id}` } } })
      revokedRunId = pending.id
      assert.equal(pending.threadId, watchThread.id)
      await prisma.channel.update({ where: { id: watchThread.channelId }, data: { archivedAt: new Date() } })
      messageCountBeforeDispatch = await prisma.message.count({ where: { threadId: watchThread.id } })
    } finally { queueGate.resolve() }
    const revokedStatus = await pipeline.waitForTerminalRuns([revokedRunId], 120_000)
    assert.equal(revokedStatus.get(revokedRunId), 'cancelled')
    assert.deepEqual(starts, [calibration, crmStart])
    const messageCountAfterDispatch = await prisma.message.count({ where: { threadId: watchThread.id } })
    assert.equal(messageCountAfterDispatch, messageCountBeforeDispatch)
    entryPlan.capture('revoked-before-queue-use', { attempt: entryPlan.arm('deny').attempts.worker,
      runId: revokedRunId, status: revokedStatus.get(revokedRunId), threadId: watchThread.id,
      messageCountBeforeDispatch, messageCountAfterDispatch,
      starts: starts.filter(start => start.runId === revokedRunId) })
    await prisma.channel.update({ where: { id: watchThread.channelId }, data: { archivedAt: null } })
    await prisma.teamMember.deleteMany({ where: { teamId, userId: owner } })
    const withheldWatch = await prisma.commsCrmRecordWatch.findUniqueOrThrow({ where: { id: watch.id },
      include: { authority: true } })
    let deniedFeedReads = 0
    await checkCrmRecordWatch({ prisma, pool: pipeline.pool, connection: { mcpUrl: mock.url, identity: null },
      readFeed: async () => {
        deniedFeedReads++
        return { changes: [deniedEvent], next_cursor: deniedEvent.seq, has_more: false }
      },
    }, withheldWatch)
    const deniedWatch = await prisma.commsCrmRecordWatch.findUniqueOrThrow({ where: { id: watch.id } })
    const admittedRuns = await prisma.run.count({ where: { triggerId: admitted.triggerId } })
    assert.equal(deniedWatch.health, 'needs_sign_in')
    assert.equal(deniedWatch.cursor, withheldWatch.cursor)
    assert.equal(deniedFeedReads, 0)
    assert.equal(admittedRuns, 2)
    const healthNotice = await prisma.commsCrmWatchDelivery.findUniqueOrThrow({ where: { watchId_eventKey: {
      watchId: watch.id, eventKey: `${watch.revision}:health:needs_sign_in`,
    } } })
    assert.equal(await prisma.agentTriggerDelivery.count({ where: { id: healthNotice.id } }), 0)
    feedPlan.capture('withheld-feed-effect', { attempt: feedPlan.arm('deny').attempts.worker,
      health: deniedWatch.health, cursor: deniedWatch.cursor, heldEventId: deniedEvent.id, deniedFeedReads })
    await prisma.teamMember.create({ data: { teamId, userId: owner, role: 'owner' } })

    const recipients = await Promise.all(['Eligible', 'Withheld'].map(displayName =>
      prisma.user.create({ data: { displayName } })))
    const allowed = recipients[0]!.id
    const denied = recipients[1]!.id
    for (const userId of [allowed, denied]) {
      await prisma.organizationMember.create({ data: { organizationId, userId, role: 'member' } })
      await prisma.teamMember.create({ data: { teamId, userId, role: 'member' } })
    }
    await prisma.projectMember.create({ data: { projectId, userId: allowed, role: 'member' } })
    await prisma.channelMember.create({ data: { channelId, userId: allowed, role: 'member' } })
    await prisma.channel.update({ where: { id: channelId }, data: { visibility: 'private' } })
    await prisma.team.update({ where: { id: teamId }, data: { callProvider: 'jitsi' } })

    const readers = new Map([allowed, denied].map(userId => [randomUUID(), userId]))
    const otherReaderScopes = new Map<string, { organizationId: string; teamId: string; projectId: string }>()
    const crmProbeToken = randomUUID()
    const actors = new WeakMap<object, AuthorizedActionContext>()
    const tokenFor = (userId: string) => Array.from(readers).find(([, id]) => id === userId)![0]
    const app = Fastify({ requestIdHeader: 'x-request-id' })
    stop.unshift(() => app.close())
    app.addHook('preHandler', async (request, reply) => {
      const token = request.headers.authorization?.replace(/^Bearer /u, '') ?? ''
      if (token === crmProbeToken) {
        actors.set(request, queued.actorContext)
        return
      }
      const userId = readers.get(token)
      if (!userId) return reply.code(401).send()
      const actor = { actor: { actorId: userId, actorType: 'user', roles: ['member'] },
        actionContext: { requestId: request.id }, tenant: otherReaderScopes.get(userId) ?? { organizationId, projectId, teamId },
      } as AuthorizedActionContext
      actors.set(request, await prepareLocalFixtureActor(prisma, actor))
    })
    const deps = { prisma, requireActorContext: request => actors.get(request) ?? null,
      personDisplays: createLivePersonDisplayResolver() } as RouteDeps
    registerAlertRoutes(app, deps)
    registerThreadReplyRoutes(app, deps)
    const { registerCommsCrmRecordRoutes } = await import('../../api/src/routes/comms/crm-records.js')
    const config = loadConfig()
    registerCommsCrmRecordRoutes(app, { ...deps, config: { ...config,
      integrations: { ...config.integrations, deepCrmMcpUrl: mock.url + '/unused-crm' },
    }, encryptionKeyRing: pipeline.deps.atRestEncryptionKeyRing, deepCrmMcpIdentity: null })
    // An already captured worker context probes REST capability. This does not
    // give the agent a public HTTP credential or substitute the human actor.
    const crmProbe = await app.inject({ method: 'GET',
      url: `/api/v1/comms/crm-records/businesses/deepcrm/${teamId}/objects/${watch.objectId}/records/${watch.recordId}`,
      headers: { authorization: `Bearer ${crmProbeToken}`, 'x-request-id': entryPlan.arm('allow').attempts.api },
    })
    assert.equal(crmProbe.statusCode, 404, crmProbe.body)
    assert.equal(crmProbe.json().error.code, 'CRM_SCOPE_NOT_FOUND')
    assert.doesNotMatch(crmProbe.body, /Private synthetic CRM/u)
    entryPlan.capture('api-capability-probe', { attempt: entryPlan.arm('allow').attempts.api, principal: agentId,
      authenticated: false, status: crmProbe.statusCode, body: crmProbe.body })
    t.diagnostic(JSON.stringify({ crmRestProbe: crmProbe.statusCode, code: crmProbe.json().error.code }))
    const get = (userId: string, url: string, requestId: string = randomUUID()) => app.inject({
      method: 'GET', url, headers: { authorization: `Bearer ${tokenFor(userId)}`, 'x-request-id': requestId },
    })
    const bells = async (userId: string, requestId?: string, capture?: (bytes: unknown) => void) => {
      const response = await get(userId, '/api/v1/messaging/alerts', requestId)
      capture?.({ attempt: requestId, userId, status: response.statusCode, body: response.body })
      assert.equal(response.statusCode, 200, response.body)
      return response.json<{ data: { id: string; kind: string }[] }>().data
    }

    const board = await prisma.board.create({ data: { name: 'Synthetic board', projectId, organizationId,
      isDefault: true, position: 0 } })
    const task = await prisma.task.create({ data: { title: 'Synthetic board change', projectId, organizationId,
      priority: 'medium' } })
    await prisma.boardWatcher.createMany({ data: [allowed, denied].map(userId => ({
      boardId: board.id, organizationId, userId, addedByUserId: owner,
    })) })
    const boardEvent: BoardWatchEvent = { taskId: task.id, projectId, organizationId, fingerprint: randomUUID(),
      changes: ['status'] }
    const boardPlan = evidence.freeze([
      '20.01', 'bell', 'board-watcher', 'send-to-recipient', 'delivery', 'eligible-watcher',
    ], {
      team: teamId, fixtureRevision: boardEvent.fingerprint, taskScope: board.id, census: 'supplemental',
      allow: { principal: allowed, target: task.id, grantRevision: 'project-member-with-watch' },
      deny: { principal: denied, target: task.id, grantRevision: 'watch-without-project-membership' },
      apiComparator: 'GET /api/v1/messaging/alerts reads the recipient’s persisted bell. No board-watch realtime or push sender.',
    })

    const workflow = await seedWorkflowInstallation(prisma)
    const workflowThread = await prisma.thread.create({ data: { channelId: workflow.channelId } })
    await prisma.channel.update({ where: { id: workflow.channelId }, data: { visibility: 'private' } })
    const outputMarker = 'The synthetic workflow completed its rehearsal.'
    const workflowPlan = evidence.freeze([
      '20.07', 'worker', 'workflow-controller', 'commit-publication', 'publication', 'configured-destination',
    ], {
      team: workflow.teamId, fixtureRevision: workflow.installationId, taskScope: workflow.channelId, census: 'supplemental',
      allow: { principal: workflow.userId, target: workflowThread.id, grantRevision: 'current-destination-member' },
      deny: { principal: workflow.userId, target: workflowThread.id, grantRevision: 'destination-membership-withdrawn' },
      apiComparator: 'GET reads the committed copy; it cannot execute the workflow controller publication operation.',
    })
    readers.set(randomUUID(), workflow.userId)
    otherReaderScopes.set(workflow.userId, workflow)

    const periodStart = new Date('2026-12-07T00:00:00.000Z')
    const markerRow = await prisma.budgetAlert.create({ data: {
      organizationId, scopeType: 'team', scopeId: teamId, kind: 'threshold', period: 'weekly',
      periodStart, percentUsed: 85,
    } })
    const budgetPlan = evidence.freeze([
      '20.02', 'bell', 'budget-recipient', 'send-to-recipient', 'delivery', 'eligible-budget-recipient',
    ], {
      team: teamId, fixtureRevision: markerRow.id, taskScope: teamId, census: 'supplemental',
      allow: { principal: allowed, target: markerRow.id, grantRevision: 'active-organization-admin' },
      deny: { principal: denied, target: markerRow.id, grantRevision: 'ordinary-organization-member' },
      apiComparator: 'GET /api/v1/messaging/alerts reads the durable bell. This dispatcher has no realtime sender.',
    })
    const outputScope = { organizationId, teamId, channelId, relatedOrganizationId: workflow.organizationId,
      workflowThreadId: workflowThread.id, calibration, budgetMarkerId: markerRow.id, boardTaskId: task.id }
    await evidence.checkpoint('recipient-before', outputScope)

    const boardOffset = starts.length
    const notified = await notifyBoardWatchers(prisma, [boardEvent], { delivery: 'webhook' })
    assert.deepEqual(notified, { told: 1 })
    const boardAlerts = await prisma.userAlert.findMany({ where: { taskId: task.id } })
    assert.deepEqual(boardAlerts.map(alert => alert.userId), [allowed])
    for (const side of ['allow', 'deny'] as const) {
      const arm = boardPlan.arm(side)
      const rows = boardAlerts.filter(alert => alert.userId === arm.principal)
      const listed = await bells(arm.principal, arm.attempts.api, raw => boardPlan.capture(side + '-api-bell', raw))
      assert.deepEqual(listed.map(alert => alert.id), rows.map(alert => alert.id))
      boardPlan.capture(side + '-worker-bell', { attempt: arm.attempts.worker, rows })
    }
    boardPlan.capture('worker-dispatch-outcome', { notified, fingerprint: boardEvent.fingerprint,
      attempts: { allow: boardPlan.arm('allow').attempts.worker, deny: boardPlan.arm('deny').attempts.worker } })
    await prisma.projectMember.deleteMany({ where: { projectId, userId: allowed } })
    assert.deepEqual(await notifyBoardWatchers(prisma, [{ ...boardEvent, fingerprint: randomUUID() }],
      { delivery: 'webhook' }), { told: 0 })
    assert.deepEqual(await bells(allowed), [])
    assert.equal(await prisma.userAlert.count({ where: { taskId: task.id } }), 1)
    assert.deepEqual(starts.slice(boardOffset), [])
    assert.equal(await prisma.queueJob.count({ where: { topic: 'run.execute' } }), 3)
    boardPlan.capture('board-start-observation', { starts: starts.slice(boardOffset) })

    const call = await startCallForUser(prisma, { actingUserId: owner, channelId },
      { callLink: { env: { NESSIE_JITSI_DOMAIN: 'utility-meeting.example.test' } } })
    const callFixture = { team: teamId, fixtureRevision: call.id, taskScope: channelId, census: 'frozen' as const,
      allow: { principal: allowed, target: call.id, grantRevision: 'current-room-invitee' },
      deny: { principal: denied, target: call.id, grantRevision: 'team-member-without-room-invitation' },
      apiComparator: 'Recipient thread GET reads the committed notice. API fan-out separately admits the invite update.',
    }
    const callPlan = evidence.freeze([
      '20.03', 'realtime', 'call-recipient', 'send-to-recipient', 'delivery', 'eligible-call-recipient',
    ], callFixture)
    const noStartPlan = evidence.freeze(['20.03', 'realtime', 'call-recipient', 'observe-zero-unexpected-starts',
      'control', 'eligible-call-recipient'], callFixture)
    const callFrames: Parameters<typeof transport.publishWs>[] = []
    const publishWs = transport.publishWs.bind(transport)
    transport.publishWs = async (...args: Parameters<typeof publishWs>) => {
      const published = await publishWs(...args)
      callFrames.push(args)
      return published
    }
    const callOffset = starts.length
    assert.equal(await handleCallRingTimeout(prisma, transport, call.id), true)
    const delivery = createWsNotificationDelivery({ entitlements: createRealtimeDeliveryEntitlements(prisma) })
    const siblingProject = await prisma.project.create({ data: { organizationId, name: 'Sibling project' } })
    const sibling = await prisma.team.create({ data: { projectId: siblingProject.id, name: 'Sibling team' } })
    await prisma.teamMember.create({ data: { teamId: sibling.id, userId: allowed } })
    const registerSocket = (userId: string, selected = teamId) => {
      const received: WsEventMessage[] = []
      const scopes = [{ kind: 'user' as const, userId: parseUserId(userId), organizationId }]
      delivery.wsConnections.add({ organizationId, teamId: selected, userId, scopes,
        close: () => undefined, send: event => received.push(event) })
      return { received, scopes }
    }
    const invitee = registerSocket(allowed)
    const starter = registerSocket(owner)
    const bystander = registerSocket(denied)
    const otherTeam = registerSocket(allowed, sibling.id)
    const inviteFrames = callFrames.flatMap(([scopes, data]) => data.event === 'call.invite.updated'
      ? [{ kind: 'ws' as const, scopes, message: { type: 'event' as const, ts: new Date().toISOString(), ...data } }]
      : [])
    for (const frame of inviteFrames) await delivery.deliverNotification(frame)
    const received = () => ({ invitee: invitee.received.length, starter: starter.received.length,
      bystander: bystander.received.length, otherTeam: otherTeam.received.length })
    const delivered = { invitee: 1, starter: 1, bystander: 0, otherTeam: 0 }
    assert.deepEqual(received(), delivered)
    const incoming = inviteFrames.find(frame => frame.scopes.some(scope =>
      scope.kind === 'user' && scope.userId === allowed))
    assert.ok(incoming)
    const replayConnection: UserSseConnection = {
      organizationId, teamId, userId: allowed, scopes: invitee.scopes, kind: 'user', channelIds: new Set(),
      hydrating: false, lastEventId: 0n, pending: [], response: { once: () => undefined, write: () => true },
    }
    const legacyReplay = { id: 1n, channelId: null, recipientUserId: allowed, createdAt: new Date(),
      eventType: incoming.message.event, payload: incoming.message }
    assert.equal(await delivery.canReadUserReplay(replayConnection, legacyReplay), true)
    callPlan.capture('current-delivery-fanout', { recipients: received(), legacyReplay: true })
    const callAlerts = await prisma.userAlert.findMany({ where: { callId: call.id } })
    assert.deepEqual(callAlerts.map(alert => alert.userId), [allowed])
    assert.deepEqual((await bells(allowed)).map(alert => alert.id), callAlerts.map(alert => alert.id))
    assert.deepEqual(await bells(denied), [])
    const message = await prisma.message.findFirstOrThrow({ where: { thread: { channelId },
      metadata: { path: ['kind'], equals: 'call_missed' } } })
    const url = `/api/v1/messaging/threads/${message.threadId}/messages/${message.id}`
    for (const side of ['allow', 'deny'] as const) {
      const arm = callPlan.arm(side)
      const response = await get(arm.principal, url, arm.attempts.api)
      assert.equal(response.statusCode, side === 'allow' ? 200 : 404, response.body)
      if (side === 'allow') assert.equal(response.json().data.message.content, 'Missed call')
      callPlan.capture(side + '-api-message', { attempt: arm.attempts.api, url, principal: arm.principal,
        status: response.statusCode, body: response.body })
      const frames = callFrames.filter(([scopes, frame]) => frame.event === 'call.invite.updated'
        && frame.data.callId === call.id
        && scopes.some(scope => scope.kind === 'user' && scope.userId === arm.principal))
      assert.equal(frames.length, side === 'allow' ? 1 : 0)
      callPlan.capture(side + '-worker-user-scoped-realtime', { attempt: arm.attempts.worker,
        principal: arm.principal, callId: call.id, frames })
      const control = noStartPlan.arm(side)
      const read = await get(control.principal, url, control.attempts.api)
      noStartPlan.capture(side + '-api-read', { attempt: control.attempts.api, url, principal: control.principal,
        status: read.statusCode, body: read.body })
      assert.equal(read.statusCode, response.statusCode)
    }
    await prisma.channelMember.deleteMany({ where: { channelId, userId: allowed } })
    await delivery.deliverNotification(incoming)
    assert.deepEqual(received(), delivered, 'The already-open invitee socket receives no revoked update')
    assert.equal(await delivery.canReadUserReplay(replayConnection, legacyReplay), false)
    callPlan.capture('revoked-delivery-fanout', { recipients: received(), legacyReplay: false })
    const revoked = await get(allowed, url)
    const revokedBell = await bells(allowed)
    const retained = await prisma.userAlert.count({ where: { callId: call.id } })
    assert.equal(revoked.statusCode, 404)
    assert.deepEqual(revokedBell, [], 'The bell must not reveal a revoked private call')
    assert.equal(retained, 1)
    callPlan.capture('revoked-room-additional-observation', { principal: allowed,
      response: { status: revoked.statusCode, body: revoked.body }, alerts: revokedBell, retained })


    await prisma.organizationMember.updateMany({ where: { organizationId, userId: allowed }, data: { role: 'admin' } })
    const budget = await handleBudgetAlertDispatch({ prisma, encryptionKeyRing: pipeline.deps.atRestEncryptionKeyRing }, {
      organizationId, scopeType: 'team', scopeId: teamId, kind: 'threshold', period: 'weekly',
      periodStart: periodStart.toISOString(), percentUsed: 85, scopeLabel: 'Synthetic selected team',
      reason: 'The synthetic weekly budget reached 85 percent.',
    })
    assert.equal(budget.sent, 0, 'No device transports are enabled in this fixture')
    const budgetAlerts = await prisma.userAlert.findMany({ where: { budgetAlertId: markerRow.id },
      orderBy: { userId: 'asc' } })
    assert.deepEqual(budgetAlerts.map(row => row.userId).sort(), [owner, allowed].sort())
    for (const side of ['allow', 'deny'] as const) {
      const arm = budgetPlan.arm(side)
      const listed = await bells(arm.principal, arm.attempts.api, raw => budgetPlan.capture(side + '-api-bell', raw))
      const rows = budgetAlerts.filter(row => row.userId === arm.principal)
      assert.deepEqual(listed.filter(alert => alert.kind === 'budget_alert').map(alert => alert.id), rows.map(row => row.id))
      budgetPlan.capture(side + '-worker-bell', { attempt: arm.attempts.worker, rows })
    }
    await prisma.organizationMember.updateMany({ where: { organizationId, userId: allowed }, data: { role: 'member' } })

    const workflowRuns: string[] = []
    for (const side of ['allow', 'deny'] as const) {
      const arm = workflowPlan.arm(side)
      if (side === 'deny') await prisma.channelMember.deleteMany({
        where: { channelId: workflow.channelId, userId: workflow.userId },
      })
      const run = await seedWorkflowRun(prisma, workflow, { graph: { steps: [{
        id: 'announce', type: 'tool', title: 'Announce',
        input: { toolName: 'message_send', channelId: workflow.channelId, threadId: workflowThread.id, body: outputMarker },
      }] } })
      workflowRuns.push(run.id)
      await executeWorkflowRun({ prisma, workflowRunId: run.id, actorContext: workflowLocalActor(workflow, run),
        ledgerIdentity: null })
      const step = await prisma.workflowStepRun.findFirstOrThrow({ where: { workflowRunId: run.id } })
      assert.equal(step.status, side === 'allow' ? 'completed' : 'failed')
      const messages = await prisma.message.findMany({ where: { threadId: workflowThread.id } })
      assert.equal(messages.length, 1, 'Only the eligible workflow publication writes a message')
      const [copy] = messages
      assert.ok(copy)
      assert.equal(copy.content, outputMarker)
      assert.equal(copy.userId, workflow.userId)
      const url = `/api/v1/messaging/threads/${workflowThread.id}/messages/${copy.id}`
      const response = await get(arm.principal, url, arm.attempts.api)
      assert.equal(response.statusCode, side === 'allow' ? 200 : 404, response.body)
      if (side === 'allow') assert.equal(response.json().data.message.content, outputMarker)
      workflowPlan.capture(side + '-api-copy', { attempt: arm.attempts.api, url, principal: arm.principal,
        status: response.statusCode, body: response.body })
      workflowPlan.capture(side + '-worker-commit', { attempt: arm.attempts.worker, workflowRunId: run.id,
        stepStatus: step.status, messages })
    }
    assert.equal(await prisma.agentMailboxMessage.count({ where: { workflowRunId: { in: workflowRuns } } }), 0)

    await sleep(1_100)
    const outputStarts = starts.slice(boardOffset)
    assert.deepEqual(outputStarts, [])
    const runs = await prisma.run.findMany({
      select: { id: true, status: true, startedAt: true, triggerDeliveryId: true },
    })
    const jobs = await prisma.queueJob.findMany({ where: { topic: 'run.execute' }, select: { id: true, status: true } })
    assert.deepEqual(runs.map(run => run.id).sort(), [calibration.runId, admitted.id, revokedRunId].sort())
    assert.equal(jobs.length, 3)
    noStartPlan.capture('independent-start-observation', {
      calibration, callId: call.id, starts: starts.slice(callOffset),
      attempts: { allow: noStartPlan.arm('allow').attempts.worker, deny: noStartPlan.arm('deny').attempts.worker },
      before: callOffset, after: starts.length })
    noStartPlan.capture('database-run-census', { runs, jobs })
    await evidence.checkpoint('recipient-after', { ...outputScope, callId: call.id, workflowRuns })
    t.diagnostic(JSON.stringify({ calibration, crmRun: { id: admitted.id, status: settled.get(admitted.id) },
      crmRestProbe: crmProbe.statusCode, outputStarts,
      boardAlerts: boardAlerts.map(a => a.id), callAlerts: callAlerts.map(a => a.id), callMessage: message.id }))
  })
