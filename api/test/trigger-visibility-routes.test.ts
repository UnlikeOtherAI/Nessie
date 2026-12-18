import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { startManualTriggerWorkerFixture } from './fixtures/manual-trigger-worker-start.js'

/**
 * Private or team-wide, through the real routes and the real fire
 * (docs/standards/trigger-visibility.md): what a create stamps, who then
 * reads and changes the trigger, whose identity its run carries, and what a
 * change of visibility moves.
 */
const databaseTest = process.env.DATABASE_URL || process.env.NESSIE_MANUAL_TRIGGER_WORKER_FIXTURE === '1' ? test : test.skip

type Json = Record<string, unknown>

databaseTest('a private trigger is its owner\'s and runs as them; a team-wide one is the team\'s and runs as the agent',
  async t => {
    // The run graph captures the deployment model during module initialization.
    const worker = await startManualTriggerWorkerFixture(t)
    const { exerciseWeeklyProjection } = await import('./fixtures/weekly-projection.js')
    const { PrismaClient: Database } = await import('@prisma/client')
    const { default: Fastify } = await import('fastify')
    const { AuthorizedActionContextSchema, RunExecuteJobPayloadSchema } = await import('@nessie/schemas')
    const { isAgentTriggerAccessibleToActor, resolveAgentTriggerHolder } = await import('@nessie/team-admin')
    const { queueTriggerRun } = await import('@nessie/worker')
    const { registerTriggerRoutes } = await import('../src/routes/triggers.js')
    const { readAccountUsedIn } = await import('../src/services/accounts/account-used-in.js')
    const { dispatchAgentTrigger } = await import('../src/services/trigger-dispatch.js')
    const { triggerOperationScope } = await import('../src/services/trigger-operation-scope.js')
    const { verifyManualTeamTrigger } = await import('./fixtures/manual-team-trigger.js')
    const { createLocalHumanAuthorityFixture } = await import('./fixtures/local-human-authority.js')
    const prisma = new Database()
    const app = Fastify({ logger: false })
    const suffix = randomUUID()
    const [owner, colleague] = await Promise.all(['Owner', 'Colleague'].map((displayName) =>
      prisma.user.create({ data: { uoaSub: null, displayName: `${displayName} ${suffix.slice(0, 6)}` } })))
    const organization = await prisma.organization.create({ data: { name: `Trigger visibility ${suffix}` } })
    try {
      const anchor = await prisma.project.create({ data: { organizationId: organization.id, name: 'Team home' } })
      const team = await prisma.team.create({ data: { projectId: anchor.id, name: 'Team' } })
      const project = await prisma.project.create({ data: {
        organizationId: organization.id, teamId: team.id, name: 'Project',
      } })
      for (const [user, role] of [[owner!, 'owner'], [colleague!, 'admin']] as const) {
        await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: user.id, role } })
        await prisma.teamMember.create({ data: { userId: user.id, teamId: team.id, role: 'admin' } })
        await prisma.projectMember.create({ data: { userId: user.id, projectId: project.id, role: 'owner' } })
      }
      const channel = await prisma.channel.create({ data: {
        organizationId: organization.id, projectId: project.id, teamId: team.id, label: 'Automation',
        slug: `automation-${suffix.slice(0, 8)}`, type: 'standard', visibility: 'private',
        members: { create: [{ userId: owner!.id }, { userId: colleague!.id }] },
      } })
      const threads = await Promise.all([1, 2, 3].map(() => prisma.thread.create({ data: { channelId: channel.id } })))
      const agent = await prisma.agent.create({ data: {
        organizationId: organization.id, projectId: project.id, teamId: team.id, name: 'Shared agent',
        agentKind: 'shared',
      } })
      await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id } })

      let signedIn = owner!
      let afterTriggerAdmission: ((id: string) => Promise<void>) | undefined
      const sourceFor = (user: { id: string }, role: string) => AuthorizedActionContextSchema.parse({
        actor: { actorType: 'user', actorId: user.id, roles: [role] },
        tenant: { organizationId: organization.id, projectId: project.id, teamId: team.id },
        actionContext: { requestId: randomUUID() },
      })
      const authority = createLocalHumanAuthorityFixture(prisma)
      app.addHook('onRequest', async request => { request.authenticatedWith = 'session' })
      registerTriggerRoutes(app, {
        prisma, ...authority,
        requireActorContext: authority.install(app,
          () => sourceFor(signedIn, signedIn.id === owner!.id ? 'owner' : 'admin')),
        requireUserActor: () => true, requireOrgAdmin: () => true,
        isAgentAccessibleToActor: async () => true,
        // The real gates: these are what the change is.
        resolveAgentTriggerHolder: (actor: Parameters<typeof resolveAgentTriggerHolder>[1], id: string) =>
          resolveAgentTriggerHolder(prisma, actor, id),
        isTriggerAccessibleToActor: async (actor: Parameters<typeof resolveAgentTriggerHolder>[1],
          record: { agentId?: string; id: string }) => {
          const admitted = Boolean(record.agentId && await isAgentTriggerAccessibleToActor(prisma, actor,
            { agentId: record.agentId, id: record.id }))
          if (admitted) await afterTriggerAdmission?.(record.id)
          return admitted
        },
        isTriggerTargetWritableByActor: async () => true,
      } as unknown as Parameters<typeof registerTriggerRoutes>[1])

      const create = async (payload: Json) => {
        const response = await app.inject({ method: 'POST', url: `/api/v1/workflows/agents/${agent.id}/triggers`, payload })
        assert.equal(response.statusCode, 201, response.body)
        return response.json().data as { id: string; visibility: string; config: Json }
      }
      const stored = async (id: string) =>
        (await prisma.agentTrigger.findUniqueOrThrow({ where: { id } })).config as Json
      const originOf = (user: { id: string }) =>
        ({ organizationId: organization.id, projectId: project.id, teamId: team.id, userId: user.id })

      // ── What a create stamps ────────────────────────────────────────────
      const mine = await create({ type: 'webhook', name: 'My webhook', visibility: 'private',
        targetThreadId: threads[0]!.id, config: { prompt: 'Read my notes' } })
      assert.equal(mine.visibility, 'private')
      const mineConfig = await stored(mine.id)
      assert.equal(mineConfig['createdByUserId'], owner!.id, 'every fire acts as its owner')
      assert.deepEqual(mineConfig['launchOrigin'], originOf(owner!))
      assert.equal(Object.hasOwn(mineConfig, 'authorizerOrigin'), false)
      assert.equal(Object.hasOwn(mine.config, 'createdByUserId'), false, 'the identity never leaves the server')

      const teams = await create({ type: 'scheduled', name: 'Team schedule', visibility: 'team',
        targetThreadId: threads[1]!.id, config: { cron: '0 9 * * 1-5', timezone: 'UTC', prompt: 'Post the report' } })
      assert.equal(teams.visibility, 'team')
      const teamsConfig = await stored(teams.id)
      assert.deepEqual(teamsConfig['authorizerOrigin'], originOf(owner!), 'who armed it pays for it')
      for (const key of ['createdByUserId', 'launchOrigin', 'carriedAuthority']) {
        assert.equal(Object.hasOwn(teamsConfig, key), false, `a team-wide schedule carries nobody: ${key}`)
      }

      // Nobody says: a schedule is its creator's, anything woken from outside the team's.
      const defaultSchedule = await create({ type: 'interval', name: 'Default interval',
        targetThreadId: threads[2]!.id, config: { interval_minutes: 60, sentry: {} } })
      assert.equal(defaultSchedule.visibility, 'private')
      for (const action of ['pause', 'resume']) {
        const response = await app.inject({ method: 'POST', url: `/api/v1/workflows/triggers/${defaultSchedule.id}/${action}` })
        assert.equal(response.statusCode, 200, response.body)
        assert.equal(response.json().data.status, action === 'pause' ? 'paused' : 'active')
      }
      const defaultWebhook = await create({ type: 'webhook', name: 'Default webhook', targetThreadId: threads[2]!.id })
      assert.equal(defaultWebhook.visibility, 'team')
      assert.deepEqual((await stored(defaultWebhook.id))['authorizerOrigin'], originOf(owner!))

      // ── Who reads and changes it ────────────────────────────────────────
      const listNames = async () => {
        const response = await app.inject({ method: 'GET', url: `/api/v1/workflows/agents/${agent.id}/triggers` })
        assert.equal(response.statusCode, 200, response.body)
        return (response.json().data as Array<{ name: string }>).map((row) => row.name).sort()
      }
      assert.deepEqual(await listNames(), ['Default interval', 'Default webhook', 'My webhook', 'Team schedule'])
      signedIn = colleague!
      assert.deepEqual(await listNames(), ['Default webhook', 'Team schedule'],
        'an organisation admin reads the team\'s, and nobody\'s private ones')
      const privateInterval = await app.inject({
        method: 'PUT', url: `/api/v1/workflows/triggers/${defaultSchedule.id}`, payload: { name: 'Taken' },
      })
      assert.equal(privateInterval.statusCode, 404, 'the Sentry exception is only for webhooks')
      for (const path of ['/api/v1/workflows/triggers', '/api/v1/workflows/triggers?index=1', '/api/v1/workflows/triggers/scheduled']) {
        const response = await app.inject({ method: 'GET', url: path })
        assert.equal(response.statusCode, 200, response.body)
        const names = (response.json().data as Array<{ name: string }>).map((row) => row.name)
        assert.ok(names.includes('Team schedule'), path)
        assert.ok(!names.includes('Default interval'), path)
        assert.ok(!names.includes('My webhook'), path)
      }
      const doors: Array<[string, string, Json?]> = [
        ['GET', `/api/v1/workflows/triggers/${mine.id}`],
        ['GET', `/api/v1/workflows/triggers/${mine.id}/history`],
        ['PUT', `/api/v1/workflows/triggers/${mine.id}`, { name: 'Taken' }],
        ['PUT', `/api/v1/workflows/triggers/${mine.id}`, { visibility: 'team' }],
        ['POST', `/api/v1/workflows/triggers/${mine.id}/pause`],
        ['POST', `/api/v1/workflows/triggers/${mine.id}/resume`],
        ['POST', `/api/v1/workflows/triggers/${mine.id}/reauthorize`],
        ['POST', `/api/v1/workflows/triggers/${mine.id}/fire`, { dedupeKey: 'x' }],
        ['DELETE', `/api/v1/workflows/triggers/${mine.id}`],
      ]
      for (const [method, url, payload] of doors) {
        const refused = await app.inject({ method: method as 'GET', url, ...(payload ? { payload } : {}) })
        assert.equal(refused.statusCode, 404, `${method} ${url}: somebody else's private trigger is not found`)
      }
      assert.equal((await stored(mine.id))['createdByUserId'], owner!.id, 'and nothing about it moved')
      const readable = await app.inject({ method: 'GET', url: `/api/v1/workflows/triggers/${teams.id}` })
      assert.equal(readable.statusCode, 200, readable.body)

      // ── Whose identity its run carries ──────────────────────────────────
      const fire = async (id: string, type: 'webhook' | 'scheduled' | 'interval', threadId: string) => {
        const trigger = await prisma.agentTrigger.findUniqueOrThrow({ where: { id } })
        await queueTriggerRun(prisma, {
          dedupeKey: `visibility:${randomUUID()}`, source: type === 'webhook' ? 'webhook' : 'scheduler',
          payload: { fired: true }, humanAuthorityAdmission: authority.humanAuthority,
          trigger: { ...trigger, agentId: agent.id, targetChannelId: channel.id, targetThreadId: threadId, type,
            agent: { agentKind: 'shared', organizationId: organization.id, projectId: project.id, teamId: team.id } },
        })
        const queued = await prisma.queueJob.findFirstOrThrow({ where: { topic: 'run.execute', AND: [
          { payload: { path: ['actorContext', 'tenant', 'organizationId'], equals: organization.id } },
          { payload: { path: ['threadId'], equals: threadId } },
        ] } })
        return RunExecuteJobPayloadSchema.parse(queued.payload).actorContext
      }
      const privateRun = await fire(mine.id, 'webhook', threads[0]!.id)
      assert.equal(privateRun.actor.actorType, 'agent')
      assert.equal(privateRun.actionContext.effectiveUserId, owner!.id,
        'a private webhook\'s run acts as its owner, so it reads what they read')
      assert.equal(privateRun.actionContext.authorizerOrigin, undefined)
      const intervalRun = await fire(defaultSchedule.id, 'interval', threads[2]!.id)
      assert.equal(intervalRun.actionContext.effectiveUserId, owner!.id, 'the interval still carries its owner')

      const teamRun = await fire(teams.id, 'scheduled', threads[1]!.id)
      assert.equal(teamRun.actor.actorType, 'agent')
      assert.equal(teamRun.actionContext.effectiveUserId, undefined,
        'a team-wide schedule\'s run acts as the agent, with nobody\'s private access')
      assert.deepEqual(teamRun.actionContext.authorizerOrigin, originOf(owner!))
      assert.deepEqual(teamRun.tenant, { organizationId: organization.id, projectId: project.id, teamId: team.id })

      // The final query must use the same definition and authority that the route admitted.
      await prisma.policyRule.create({ data: { organizationId: organization.id, scope: 'organization',
        scopeId: organization.id, resourceType: 'agent', action: 'invoke', effect: 'allow', createdBy: owner!.id,
        bindings: { create: { actorType: 'user', actorId: colleague!.id } } } })
      await verifyManualTeamTrigger(prisma, app, {
        organizationId: organization.id, projectId: project.id, teamId: team.id, agentId: agent.id,
        channelId: channel.id, threadId: threads[1]!.id, triggerId: teams.id, payer: owner!.id, invoker: colleague!.id,
      }, worker)
      signedIn = owner!
      await prisma.policyRule.create({ data: { organizationId: organization.id, scope: 'organization',
        scopeId: organization.id, resourceType: 'agent', action: 'invoke', effect: 'allow', createdBy: owner!.id,
        bindings: { create: { actorType: 'user', actorId: owner!.id } } } })
      const ownClick = await app.inject({ method: 'POST', url: `/api/v1/workflows/triggers/${mine.id}/fire`,
        payload: { dedupeKey: 'private-owner' } })
      assert.equal(ownClick.statusCode, 202, ownClick.body)
      const ownReceipt = await prisma.agentTriggerDelivery.findUniqueOrThrow({
        where: { id: ownClick.json().data.delivery.id },
      })
      assert.deepEqual(ownReceipt.manualAuthority, {
        agentId: agent.id, configuredByUserId: owner!.id, invokerOrigin: originOf(owner!),
      })
      const ownPending = await prisma.runThreadPendingMessage.findFirstOrThrow({
        where: { triggerDeliveryId: ownReceipt.id },
      })
      const ownExecutor = AuthorizedActionContextSchema.parse(ownPending.actorContext)
      assert.equal(ownExecutor.actor.actorType, 'user')
      assert.equal(ownExecutor.actor.actorId, owner!.id)
      signedIn = colleague!
      for (const [method, action, status] of [
        ['GET', '', 'active'], ['POST', '/pause', 'active'], ['POST', '/resume', 'paused'],
        ['POST', '/reauthorize', 'needs_reauthorization'], ['POST', '/fire', 'active'],
      ] as const) {
        const config = { interval_minutes: 30, prompt: 'Team instructions', authorizerOrigin: originOf(owner!) }
        const raced = await prisma.agentTrigger.create({ data: { agentId: agent.id, type: 'interval', config, status,
          enabled: status === 'active', targetChannelId: channel.id, targetThreadId: threads[1]!.id } })
        const promoted = { interval_minutes: 30, prompt: 'Private instructions', createdByUserId: owner!.id,
          launchOrigin: originOf(owner!) }
        afterTriggerAdmission = async id => {
          assert.equal(id, raced.id)
          afterTriggerAdmission = undefined
          await prisma.agentTrigger.update({ where: { id }, data: { config: promoted } })
        }
        const response = await app.inject({ method, url: `/api/v1/workflows/triggers/${raced.id}${action}`,
          ...(action === '/fire' ? { payload: { dedupeKey: 'stale' } } : {}) })
        assert.equal(response.statusCode, 404, `${method} ${action}: ${response.body}`)
        assert.equal(afterTriggerAdmission, undefined)
        const current = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: raced.id } })
        assert.deepEqual(current.config, promoted)
        assert.equal(current.status, status)
        assert.equal(current.enabled, status === 'active')
        assert.equal(await prisma.agentTriggerDelivery.count({ where: { triggerId: raced.id } }), 0)
      }

      const manual = await prisma.agentTrigger.create({ data: { agentId: agent.id, type: 'manual',
        config: { prompt: 'Original', authorizerOrigin: originOf(owner!) }, targetChannelId: channel.id, targetThreadId: threads[1]!.id } })
      const actor = sourceFor(colleague!, 'admin')
      const scope = triggerOperationScope(actor, manual.id)
      const dispatch = (client: PrismaClient, revision: typeof manual, dedupeKey: string) =>
        dispatchAgentTrigger(client, { actorContext: actor, operation: { scope, revision }, dedupeKey,
          source: 'manual', triggerId: manual.id })
      const changeAtDispatch = prisma.$extends({ query: { agentBinding: { async findFirst({ args, query }) {
        await prisma.agentTrigger.update({ where: { id: manual.id }, data: { config: { prompt: 'Edited', authorizerOrigin: originOf(owner!) } } })
        return query(args)
      } } } }) as unknown as PrismaClient
      assert.deepEqual(await dispatch(changeAtDispatch, manual, 'stale-at-commit'),
        { kind: 'rejected', reason: 'trigger_not_found' })
      assert.equal(await prisma.agentTriggerDelivery.count({ where: { triggerId: manual.id } }), 0)
      assert.equal((await prisma.agentTrigger.findUniqueOrThrow({ where: { id: manual.id } })).lastFiredAt, null)

      const currentManual = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: manual.id } })
      const otherProject = await prisma.project.create({ data: { organizationId: organization.id, name: 'Other project' } })
      const otherTeam = await prisma.team.create({ data: { projectId: otherProject.id, name: 'Other team' } })
      await prisma.teamMember.create({ data: { teamId: otherTeam.id, userId: colleague!.id, role: 'admin' } })
      const elsewhere = AuthorizedActionContextSchema.parse({ ...actor,
        tenant: { ...actor.tenant, projectId: otherProject.id, teamId: otherTeam.id } })
      assert.deepEqual(await dispatchAgentTrigger(prisma, { actorContext: elsewhere, source: 'manual', triggerId: manual.id,
        operation: { scope: triggerOperationScope(elsewhere, manual.id), revision: currentManual } }),
        { kind: 'rejected', reason: 'trigger_not_found' })
      const dispatchFailure = prisma.$extends({ query: { agentTriggerDelivery: { async create() {
        throw new Error('Fixture dispatch failure')
      } } } }) as unknown as PrismaClient
      const failed = { kind: 'rejected', reason: 'manual_dispatch_failed' }
      assert.deepEqual(await dispatch(dispatchFailure, currentManual, 'first-click'), failed)
      const receipt = await prisma.agentTriggerDelivery.findFirstOrThrow({ where: { triggerId: manual.id } })
      assert.equal(receipt.status, 'failed')
      assert.equal(receipt.nextRetryAt, null)
      assert.deepEqual(await dispatch(prisma, currentManual, 'first-click'), failed)
      assert.equal((await dispatch(prisma, currentManual, 'fresh-click')).kind, 'queued')

      // Run now on a configured manual trigger is still a trigger fire.
      // While its thread is busy, the next fire waits for the same slot.
      const afterFire = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: manual.id } })
      const queued = await dispatch(prisma, afterFire, 'waiting-click')
      assert.ok(queued.kind === 'queued')
      const pending = { where: { triggerDeliveryId: queued.delivery.id } }
      assert.equal(await prisma.runThreadPendingMessage.count(pending), 1)
      for (const action of ['pause', 'resume']) {
        const changed = await app.inject({ method: 'POST', url: `/api/v1/workflows/triggers/${manual.id}/${action}` })
        assert.equal(changed.statusCode, 200, changed.body)
      }
      assert.equal(await prisma.runThreadPendingMessage.count(pending), 0)
      const skipped = await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: queued.delivery.id } })
      assert.equal(skipped.status, 'skipped')
      assert.equal(skipped.errorMessage, 'trigger_paused')

      // A payer authorizes the team's schedule without being a reader of its destination.
      signedIn = owner!
      const pausedTeam = await create({ type: 'interval', visibility: 'team', enabled: false,
        targetThreadId: threads[0]!.id, config: { interval_minutes: 30 } })
      signedIn = colleague!
      await prisma.channelMember.deleteMany({ where: { channelId: channel.id, userId: owner!.id } })
      const resume = () => app.inject({ method: 'POST', url: `/api/v1/workflows/triggers/${pausedTeam.id}/resume` })
      const resumed = await resume()
      assert.equal(resumed.statusCode, 200, resumed.body)
      assert.equal(resumed.json().data.status, 'active')
      assert.deepEqual((await stored(pausedTeam.id))['authorizerOrigin'], originOf(owner!))
      assert.equal((await stored(pausedTeam.id))['createdByUserId'], undefined)
      const pause = await app.inject({ method: 'POST', url: `/api/v1/workflows/triggers/${pausedTeam.id}/pause` })
      assert.equal(pause.statusCode, 200, pause.body)
      assert.equal(pause.json().data.status, 'paused')
      await prisma.teamMember.deleteMany({ where: { teamId: team.id, userId: owner!.id } })
      const refusedResume = await resume()
      assert.equal(refusedResume.statusCode, 409, refusedResume.body)
      assert.equal((await prisma.agentTrigger.findUniqueOrThrow({ where: { id: pausedTeam.id } })).status, 'paused')
      await prisma.teamMember.create({ data: { teamId: team.id, userId: owner!.id, role: 'admin' } })
      await prisma.channelMember.create({ data: { channelId: channel.id, userId: owner!.id } })

      const visibilityRevision = randomUUID()
      const markAuthorizationStale = () => prisma.agentTrigger.update({ where: { id: pausedTeam.id },
        data: { enabled: false, status: 'needs_reauthorization' } })
      await prisma.agentTrigger.update({ where: { id: pausedTeam.id }, data: {
        config: { interval_minutes: 30, authorizerOrigin: originOf(owner!), visibilityRevision },
      } })
      await markAuthorizationStale()
      const refresh = (takeOver: boolean) => app.inject({ method: 'POST',
        url: `/api/v1/workflows/triggers/${pausedTeam.id}/reauthorize`, payload: { takeOver } })
      signedIn = owner!
      const repaired = await refresh(false)
      assert.equal(repaired.statusCode, 200, repaired.body)
      assert.equal((await stored(pausedTeam.id))['visibilityRevision'], visibilityRevision)
      await markAuthorizationStale()
      signedIn = colleague!
      const tookOver = await refresh(true)
      assert.equal(tookOver.statusCode, 200, tookOver.body)
      const replaced = await stored(pausedTeam.id)
      assert.deepEqual(replaced['authorizerOrigin'], originOf(colleague!))
      assert.notEqual(replaced['visibilityRevision'], visibilityRevision)
      assert.equal(typeof replaced['visibilityRevision'], 'string')
      assert.equal(replaced['createdByUserId'], undefined)

      // ── What a change of visibility moves ───────────────────────────────
      const change = async (id: string, visibility: 'private' | 'team') => {
        const response = await app.inject({ method: 'PUT', url: `/api/v1/workflows/triggers/${id}`, payload: { visibility } })
        assert.equal(response.statusCode, 200, response.body)
        return response.json().data as { visibility: string }
      }
      // The colleague takes the team's schedule for themself: it is theirs now, and the owner's no longer.
      assert.equal((await change(teams.id, 'private')).visibility, 'private')
      const taken = await stored(teams.id)
      assert.equal(taken['createdByUserId'], colleague!.id)
      assert.deepEqual(taken['launchOrigin'], originOf(colleague!))
      assert.equal(Object.hasOwn(taken, 'authorizerOrigin'), false)
      assert.equal(taken['cron'], '0 9 * * 1-5', 'nothing else about it moved')
      assert.equal(taken['prompt'], 'Post the report')
      signedIn = owner!
      assert.equal((await app.inject({ method: 'GET', url: `/api/v1/workflows/triggers/${teams.id}` })).statusCode, 404)

      // Its owner gives it back: it carries nobody again, and the team reads it.
      signedIn = colleague!
      assert.equal((await change(teams.id, 'team')).visibility, 'team')
      const given = await stored(teams.id)
      assert.deepEqual(given['authorizerOrigin'], originOf(colleague!))
      for (const key of ['createdByUserId', 'launchOrigin', 'carriedAuthority']) {
        assert.equal(Object.hasOwn(given, key), false, `given to the team it carries nobody: ${key}`)
      }
      signedIn = owner!
      assert.equal((await app.inject({ method: 'GET', url: `/api/v1/workflows/triggers/${teams.id}` })).statusCode, 200)

      // The connected account's dependents respect the same private-trigger boundary.
      const connectionId = randomUUID()
      const eventConfig = { events: ['email.received'], filter: { connectionId } }
      await create({ type: 'event', name: 'Private mail trigger', visibility: 'private',
        targetThreadId: threads[2]!.id, config: eventConfig })
      await create({ type: 'event', name: 'Team mail trigger', visibility: 'team',
        targetThreadId: threads[2]!.id, config: eventConfig })
      const dependents = async (userId: string) => readAccountUsedIn(prisma, {
        isManager: true, isOrganizationAdmin: true, organizationId: organization.id, teamId: team.id, userId,
      }, { id: connectionId, kind: 'comms' }, async () => 'all')
      assert.deepEqual((await dependents(owner!.id)).automations.map(({ name }) => name).sort(),
        ['Private mail trigger', 'Team mail trigger'])
      const visibleToColleague = await dependents(colleague!.id)
      assert.deepEqual(visibleToColleague.automations.map(({ name }) => name), ['Team mail trigger'])
      assert.equal(visibleToColleague.hiddenCount, 0)

      // Saying what it already is changes nothing, and needs no new capture.
      const before = await stored(mine.id)
      assert.equal((await change(mine.id, 'private')).visibility, 'private')
      assert.deepEqual(await stored(mine.id), before)

      const beforePrivate = await stored(defaultWebhook.id)
      await prisma.agentTrigger.update({
        where: { id: defaultWebhook.id },
        data: { config: { ...beforePrivate, apiKey: 'ntk_sharedkey' } },
      })
      await change(defaultWebhook.id, 'private')
      const newConfig = await stored(defaultWebhook.id)
      assert.equal(Object.hasOwn(newConfig, 'apiKey'), false)
      assert.equal(typeof newConfig.visibilityRevision, 'string')
      await change(defaultWebhook.id, 'private')
      assert.deepEqual(await stored(defaultWebhook.id), newConfig)

      const originalSecret = randomUUID()
      const signed = await create({ type: 'webhook', name: 'Signed delivery', visibility: 'team',
        targetThreadId: threads[0]!.id, webhookSigningSecret: originalSecret })
      const updateSigned = (replacement?: string) => app.inject({ method: 'PUT', url: `/api/v1/workflows/triggers/${signed.id}`,
        payload: { visibility: 'private', webhookSigningSecret: replacement } })
      for (const replacement of [undefined, originalSecret]) {
        const refused = await updateSigned(replacement)
        assert.equal(refused.json().error.code, 'TRIGGER_CONFIG_REFUSED')
        assert.equal((await stored(signed.id)).createdByUserId, undefined)
      }
      const replacement = randomUUID()
      const signedResponse = await updateSigned(replacement)
      assert.equal(signedResponse.statusCode, 200, signedResponse.body)
      assert.equal(signedResponse.json().data.hasWebhookSigningSecret, true)
      const saved = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: signed.id } })
      assert.equal(saved.signingSecret, replacement)
      await exerciseWeeklyProjection(app, prisma, { userId: owner!.id, recipientId: colleague!.id,
        organizationId: organization.id,
        teamId: team.id, projectId: project.id, channelId: channel.id, agentId: agent.id,
        humanAuthority: authority.humanAuthority })
    } finally {
      await app.close()
      await prisma.queueJob.deleteMany({ where: {
        payload: { path: ['actorContext', 'tenant', 'organizationId'], equals: organization.id },
      } })
      await prisma.organization.delete({ where: { id: organization.id } })
      await prisma.user.deleteMany({ where: { id: { in: [owner!.id, colleague!.id] } } })
      await prisma.$disconnect()
    }
  })
