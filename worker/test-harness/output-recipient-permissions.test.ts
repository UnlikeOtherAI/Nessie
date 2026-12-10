import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import test from 'node:test'

import { createMockLlmServer, parseScenario } from '@nessie/mock-llm'
import Fastify from 'fastify'
import { captureActorAuthorityReference, OrchestrateDecideJobPayloadSchema, RunExecuteJobPayloadSchema,
  type AuthorizedActionContext, type CrmWatchEvent } from '@nessie/schemas'
import type { Prisma } from '@prisma/client'
import type { BoardWatchEvent } from '@nessie/team-admin'
import type { RouteDeps } from '../../api/src/routes/types.js'

test('CRM watch reaches the worker guard and board and call outputs respect recipient scope',
  { timeout: 1_200_000 }, async t => {
    const address = new URL(process.env.DATABASE_URL ?? '')
    assert.ok(['postgres:', 'postgresql:'].includes(address.protocol)
      && ['localhost', '127.0.0.1', '[::1]'].includes(address.hostname)
      && !address.searchParams.has('host') && address.pathname === '/utility_outputs_test',
    'Use a newly migrated loopback database named utility_outputs_test')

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
    const { createLivePersonDisplayResolver, startCallForUser } = await import('@nessie/team-admin')
    const { notifyBoardWatchers } = await import('../src/control/board-watch-notify.js')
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
    const watchOwner = { actor: { actorId: owner, actorType: 'user', roles: ['owner'] },
      actionContext: { requestId: randomUUID() }, tenant: { organizationId, teamId, projectId },
    } as AuthorizedActionContext
    const calibrationThread = await prisma.thread.create({ data: { channelId } })
    const prompt = await prisma.message.create({ data: { threadId: calibrationThread.id,
      content: 'Calibrate the physical start observer.', role: 'user', userId: owner } })
    const ingress = OrchestrateDecideJobPayloadSchema.parse({ actorContext: await prepareLocalFixtureActor(prisma, watchOwner),
      channelId, threadId: calibrationThread.id, messageId: prompt.id, role: 'user', content: prompt.content,
      channelAgents: [{ id: agentId, name: 'Calibration agent', role: 'assistant', systemPrompt: null }],
    })
    await prisma.queueJob.create({ data: { topic: 'orchestrate.decide', idempotencyKey: `orchestrate:${prompt.id}`,
      status: 'done', completedAt: new Date(), payload: ingress as unknown as Prisma.InputJsonValue } })
    await dispatchOrchestratorDecisions({ prisma, realtimeTransport: transport }, ingress,
      { systemChannelType: null }, [{ agentId, action: 'reply' }])
    const initialRun = await prisma.run.findFirstOrThrow({ where: { threadId: calibrationThread.id, agentId } })
    const abort = new AbortController()
    const subscription = pipeline.queueProvider.subscribe('run.execute', async (job, { signal }) => {
      await executeRunJob(pipeline.deps, RunExecuteJobPayloadSchema.parse(job.payload),
        { attempt: job.attempt, maxAttempts: job.maxAttempts }, { signal })
    }, { signal: abort.signal })
    stop.unshift(async () => { abort.abort(); await subscription.done })
    const observed = await pipeline.waitForTerminalRuns([initialRun.id], 120_000)
    const calibration = { runId: initialRun.id, threadId: calibrationThread.id }
    assert.equal(observed.get(initialRun.id), 'completed')
    assert.deepEqual(starts, [calibration])
    assert.equal(await prisma.message.count({ where: { threadId: calibration.threadId, content: marker } }), 1)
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
    await checkCrmRecordWatch({ prisma, pool: pipeline.pool, connection: { mcpUrl: mock.url, identity: null },
      readFeed: async () => ({ changes: [event], next_cursor: '1', has_more: false }),
    }, watch)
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
    assert.deepEqual(resolveDeepCrmPerson(queued.actorContext, binding), { refusal: 'not_signed_in' })
    const settled = await pipeline.waitForTerminalRuns([admitted.id], 120_000)
    // This event Trigger has no named internal event or generic destination.
    // The worker's unattended-trigger guard cancels it before model dispatch.
    assert.equal(admitted.trigger?.type, 'event')
    assert.equal(admitted.trigger?.eventName, null)
    assert.equal(admitted.trigger?.targetThreadId, null)
    assert.equal(settled.get(admitted.id), 'cancelled')
    assert.deepEqual(starts, [calibration])
    assert.equal(await prisma.message.count({ where: { threadId: admitted.threadId, content: marker } }), 0)
    t.diagnostic(JSON.stringify({ crmRun: admitted.id, status: settled.get(admitted.id), starts: starts.slice(1) }))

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
    const crmProbeToken = randomUUID()
    const actors = new WeakMap<object, AuthorizedActionContext>()
    const tokenFor = (userId: string) => Array.from(readers).find(([, id]) => id === userId)![0]
    const app = Fastify()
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
        actionContext: { requestId: randomUUID() }, tenant: { organizationId, projectId, teamId },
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
      url: `/api/comms/crm-records/businesses/deepcrm/${teamId}/objects/${watch.objectId}/records/${watch.recordId}`,
      headers: { authorization: `Bearer ${crmProbeToken}` },
    })
    assert.equal(crmProbe.statusCode, 404, crmProbe.body)
    assert.equal(crmProbe.json().error.code, 'CRM_SCOPE_NOT_FOUND')
    assert.doesNotMatch(crmProbe.body, /Private synthetic CRM/u)
    t.diagnostic(JSON.stringify({ crmRestProbe: crmProbe.statusCode, code: crmProbe.json().error.code }))
    const get = (userId: string, url: string) => app.inject({
      method: 'GET', url, headers: { authorization: `Bearer ${tokenFor(userId)}` },
    })
    const bells = async (userId: string) => {
      const response = await get(userId, '/api/alerts')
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
    assert.deepEqual(await notifyBoardWatchers(prisma, [boardEvent], { delivery: 'webhook' }), { told: 1 })
    const boardAlerts = await prisma.userAlert.findMany({ where: { taskId: task.id } })
    assert.deepEqual(boardAlerts.map(alert => alert.userId), [allowed])
    assert.deepEqual((await bells(allowed)).map(alert => alert.id), boardAlerts.map(alert => alert.id))
    assert.deepEqual(await bells(denied), [])
    await prisma.projectMember.deleteMany({ where: { projectId, userId: allowed } })
    assert.deepEqual(await notifyBoardWatchers(prisma, [{ ...boardEvent, fingerprint: randomUUID() }],
      { delivery: 'webhook' }), { told: 0 })
    assert.deepEqual(await bells(allowed), [])
    assert.equal(await prisma.userAlert.count({ where: { taskId: task.id } }), 1)

    const call = await startCallForUser(prisma, { actingUserId: owner, channelId },
      { callLink: { env: { NESSIE_JITSI_DOMAIN: 'utility-meeting.example.test' } } })
    assert.equal(await handleCallRingTimeout(prisma, transport, call.id), true)
    const callAlerts = await prisma.userAlert.findMany({ where: { callId: call.id } })
    assert.deepEqual(callAlerts.map(alert => alert.userId), [allowed])
    assert.deepEqual((await bells(allowed)).map(alert => alert.id), callAlerts.map(alert => alert.id))
    assert.deepEqual(await bells(denied), [])
    const message = await prisma.message.findFirstOrThrow({ where: { thread: { channelId },
      metadata: { path: ['kind'], equals: 'call_missed' } } })
    const url = `/api/threads/${message.threadId}/messages/${message.id}`
    const visible = await get(allowed, url)
    assert.equal(visible.statusCode, 200, visible.body)
    assert.equal(visible.json().data.message.content, 'Missed call')
    assert.equal((await get(denied, url)).statusCode, 404)
    await prisma.channelMember.deleteMany({ where: { channelId, userId: allowed } })
    assert.equal((await get(allowed, url)).statusCode, 404)
    assert.deepEqual(await bells(allowed), [], 'The bell must not reveal a revoked private call')
    assert.equal(await prisma.userAlert.count({ where: { callId: call.id } }), 1)

    await sleep(1_100)
    const outputStarts = starts.slice(1)
    assert.deepEqual(outputStarts, [])
    assert.deepEqual((await prisma.run.findMany({ select: { id: true } })).map(run => run.id).sort(),
      [calibration.runId, admitted.id].sort())
    assert.equal(await prisma.queueJob.count({ where: { topic: 'run.execute' } }), 2)
    t.diagnostic(JSON.stringify({ calibration, crmRun: { id: admitted.id, status: settled.get(admitted.id) },
      crmRestProbe: crmProbe.statusCode, outputStarts,
      boardAlerts: boardAlerts.map(a => a.id), callAlerts: callAlerts.map(a => a.id), callMessage: message.id }))
  })
