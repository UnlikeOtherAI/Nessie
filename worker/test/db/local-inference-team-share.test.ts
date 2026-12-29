import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import {
  parseAgentId,
  parseChannelId,
  parseOrganizationId,
  parseTeamId,
  parseThreadId,
  parseUserId,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import { cleanupScope, seedRun, seedScope, startMockPipeline } from '../../test-harness/pipeline.js'
import { prepareLocalFixtureActor } from '../../test-harness/local-human-authority.js'
import { loadRunContext } from '../../src/run/execute/lifecycle.js'
import { resolveRunLocalInferenceBinding } from '../../src/run/execute/local-inference-binding.js'
import { authorizeLocalInferenceRecipient } from '../../src/run/execute/local-inference-recipient.js'
import { runDatabaseTest } from './support.js'
import { createUoaWorkerAuthorityFixture } from './uoa-worker-authority-fixture.js'

process.env['NESSIE_MODEL_PROVIDER'] = 'openai'
process.env['NESSIE_MODEL_API_KEY'] = 'unavailable-team-share-fixture'
process.env['OPENAI_API_KEY'] = 'unavailable-team-share-fixture'
process.env['NESSIE_MODEL_BASE_URL'] = 'http://127.0.0.1:9/v1'
process.env['NESSIE_DB_URL'] = process.env['DATABASE_URL'] ?? ''

/**
 * A team agent pinned to its owner's computer answers a teammate only while
 * the owner shares that computer with everyone in the team
 * (docs/standards/local-ollama-agents.md → "Shared computers"). The share is
 * read at admission and again inside the dispatch transaction.
 */
const fixture = async (t: TestContext, options: { codexSnapshot?: Record<string, unknown> } = {}) => {
  const pipeline = await startMockPipeline({ workers: 0 })
  const { prisma } = pipeline
  const scope = await seedScope(prisma, 'local-team-share')
  const seeded = await seedRun(prisma, scope, 'Kolik je 2+2? quick pls')
  const teammate = await prisma.user.create({ data: { displayName: 'Teammate', email: `${randomUUID()}@example.com` } })
  await prisma.organizationMember.create({ data: { organizationId: scope.organizationId, role: 'member', userId: teammate.id } })
  await prisma.teamMember.create({ data: { role: 'member', teamId: scope.teamId, userId: teammate.id } })
  await prisma.channelMember.create({ data: { channelId: scope.channelId, role: 'member', userId: teammate.id } })
  const codex = options.codexSnapshot !== undefined
  const modelName = codex ? 'cli:codex' : 'strata:local'
  const manifestDigest = 'b'.repeat(64)
  const executor = await prisma.executor.create({ data: { organizationId: scope.organizationId, scopeKind: 'private',
    pairingOwnerUserId: scope.userId, pairingTeamId: scope.teamId, label: 'Maxis', status: 'online' } })
  const host = await prisma.localInferenceHost.create({ data: {
    organizationId: scope.organizationId, custodianUserId: scope.userId, displayLabel: 'Maxis', transport: 'executor',
    executorId: executor.id, lastSeenAt: new Date(), inventoryObservedAt: new Date(),
    ...(codex ? { role: 'local_cli', cliEngine: 'codex' } : {}),
    inventory: [{ capabilities: ['text'], manifestDigest, name: modelName, numCtxCap: codex ? null : 8192,
      ...(codex ? { cliEngine: 'codex', cliEngineState: 'ready', identitySource: 'owner_configuration' } : {}),
      remoteHost: null, remoteModel: null, reportedAt: new Date().toISOString(), sizeBytes: codex ? null : 100 }],
  } })
  const agent = await prisma.agent.findUniqueOrThrow({ where: { id: scope.agentId } })
  const owner = await prisma.user.findUniqueOrThrow({ where: { id: scope.userId } })
  const stored = await prisma.agentLocalInferenceBinding.create({ data: {
    organizationId: scope.organizationId, agentId: scope.agentId, hostId: host.id, modelName, manifestDigest,
    numCtx: 8192, policyVersion: 0, capabilitySnapshot: (options.codexSnapshot ?? {}) as never,
    agentEditRevision: agent.updatedAt, status: 'active',
    preparedEditorUserId: owner.id, preparedEditorTokenVersion: owner.tokenVersion,
  } })
  await prisma.scopedSetting.create({ data: { organizationId: scope.organizationId, scope: 'organization',
    key: 'inference.localAgents.enabled', value: true, updatedByUserId: scope.userId } })
  await prisma.agent.update({ where: { id: agent.id },
    data: { provider: 'local/ollama', localInferenceBindingId: stored.id, visibility: 'team' } })
  const context = await loadRunContext(prisma, seeded.payload)
  assert(context)
  const ownerActor = context.originalHumanActor
  const teammateActor: AuthorizedActionContext = await prepareLocalFixtureActor(prisma, {
    ...seeded.payload.actorContext,
    actor: { actorId: teammate.id, actorType: 'user', roles: ['member'] },
    actionContext: { ...seeded.payload.actorContext.actionContext, effectiveUserId: teammate.id,
      requestId: randomUUID() },
  } as AuthorizedActionContext)
  const share = (everyone: boolean) => prisma.executorTeamAccess.upsert({ where: { executorId: executor.id },
    create: { executorId: executor.id, teamId: scope.teamId, everyone }, update: { everyone } })
  const beforeCleanup: Array<() => Promise<void>> = []
  t.after(async () => {
    for (const cleanup of beforeCleanup) await cleanup()
    await prisma.queueJob.deleteMany({ where: { idempotencyKey: `push:reply:${seeded.runId}` } })
    await prisma.executorTeamAccess.deleteMany({ where: { executorId: executor.id } })
    await prisma.agent.update({ where: { id: agent.id }, data: { localInferenceBindingId: null } })
    await prisma.agentLocalInferenceBinding.delete({ where: { id: stored.id } })
    await prisma.localInferenceHost.delete({ where: { id: host.id } })
    await prisma.executor.delete({ where: { id: executor.id } })
    try { await cleanupScope(prisma, pipeline.pool, scope, [seeded.runId]) }
    finally {
      await prisma.user.delete({ where: { id: teammate.id } }).catch(() => undefined)
      await pipeline.stop()
    }
  })
  return { beforeCleanup, context, deps: pipeline.deps, ownerActor, prisma, scope, seeded, share, stored, teammate,
    teammateActor }
}

/** What a team-wide trigger runs as: the agent, under the person who set it up. */
const teamTriggerActor = (f: Awaited<ReturnType<typeof fixture>>, userId: string): AuthorizedActionContext => {
  const organizationId = parseOrganizationId(f.scope.organizationId)
  const teamId = parseTeamId(f.scope.teamId)
  return {
    actor: { actorId: f.scope.agentId, actorType: 'agent', roles: ['system'] },
    tenant: { organizationId, teamId },
    actionContext: {
      agentId: parseAgentId(f.scope.agentId),
      authorizerOrigin: { organizationId, teamId, userId: parseUserId(userId) },
      channelId: parseChannelId(f.scope.channelId),
      purpose: 'webhook',
      requestId: randomUUID(),
      threadId: parseThreadId(f.seeded.threadId),
    },
  }
}

runDatabaseTest('a teammate runs a team agent on its owner\'s computer only while it is shared with the team', async t => {
  const f = await fixture(t)
  f.context.originalHumanActor = f.teammateActor
  const refused = await resolveRunLocalInferenceBinding(f.deps, f.context)
  assert.equal(refused.kind, 'unavailable')
  assert.equal(refused.kind === 'unavailable' && refused.remedy, 'share')

  // A project or person share is not the team switch.
  await f.share(false)
  assert.equal((await resolveRunLocalInferenceBinding(f.deps, f.context)).kind, 'unavailable')

  await f.share(true)
  const shared = await resolveRunLocalInferenceBinding(f.deps, f.context)
  assert.equal(shared.kind, 'local', JSON.stringify(shared))
  assert.equal(shared.kind === 'local' && shared.binding.bindingId, f.stored.id)
  assert.deepEqual(await authorizeLocalInferenceRecipient(f.deps, f.context), { allowed: true },
    'the teammate is the sender of a public team room\'s prompt')
  const stillShared = shared.kind === 'local' ? shared.binding.sourceStillAuthorized : undefined
  assert(stillShared)
  assert.equal(await f.prisma.$transaction(tx => stillShared(tx)), true)

  // Turning the share off stops the next generation, re-read inside the dispatch transaction.
  await f.share(false)
  assert.equal(await f.prisma.$transaction(tx => stillShared(tx)), false)
})

runDatabaseTest('the owner\'s own run never needs the share, and a private agent is never shared', async t => {
  const f = await fixture(t)
  assert.equal((await resolveRunLocalInferenceBinding(f.deps, f.context)).kind, 'local')
  await f.share(true)
  await f.prisma.agent.update({ where: { id: f.context.agent.id }, data: { visibility: 'private' } })
  f.context.originalHumanActor = f.teammateActor
  assert.equal((await resolveRunLocalInferenceBinding(f.deps, f.context)).kind, 'unavailable')
  f.context.agent.visibility = 'private'
  assert.deepEqual(await authorizeLocalInferenceRecipient(f.deps, f.context),
    { allowed: false, reason: 'sender_refused' })
})

runDatabaseTest('team-wide triggers authorize local inference under their creator\'s authorizerOrigin', async t => {
  const f = await fixture(t)
  // Owner-armed team-wide trigger works on the owner's computer without a team share.
  f.context.originalHumanActor = teamTriggerActor(f, f.scope.userId)
  const ownerBound = await resolveRunLocalInferenceBinding(f.deps, f.context)
  assert.equal(ownerBound.kind, 'local', JSON.stringify(ownerBound))
  assert.deepEqual(await authorizeLocalInferenceRecipient(f.deps, f.context), { allowed: true })

  // Teammate-armed team-wide trigger requires the computer to be shared with the team.
  f.context.originalHumanActor = teamTriggerActor(f, f.teammate.id)
  const unshared = await resolveRunLocalInferenceBinding(f.deps, f.context)
  assert.equal(unshared.kind, 'unavailable')
  assert.equal(unshared.kind === 'unavailable' && unshared.remedy, 'share')

  await f.share(true)
  const shared = await resolveRunLocalInferenceBinding(f.deps, f.context)
  assert.equal(shared.kind, 'local', JSON.stringify(shared))
  assert.deepEqual(await authorizeLocalInferenceRecipient(f.deps, f.context), { allowed: true })
  const stillShared = shared.kind === 'local' ? shared.binding.sourceStillAuthorized : undefined
  assert(stillShared)
  assert.equal(await f.prisma.$transaction(tx => stillShared(tx)), true)

  // Turning off the share stops subsequent runs for the teammate-armed trigger.
  await f.share(false)
  assert.equal(await f.prisma.$transaction(tx => stillShared(tx)), false)
})

/** The same world in a team UOA knows, where the owner chose their own Codex for the agent. */
const ownCodexFixture = async (t: TestContext) => {
  const grant = randomUUID()
  const f = await fixture(t, { codexSnapshot: { cliEngine: 'codex', ownPlanForTeam: true, uoaTeamGrant: grant } })
  const { prisma, scope } = f
  const externalOrgId = `own-codex-org-${randomUUID()}`
  const externalTeamId = `own-codex-team-${randomUUID()}`
  await prisma.organization.update({ where: { id: scope.organizationId }, data: { externalOrgId } })
  await prisma.team.update({ where: { id: scope.teamId }, data: { externalOrgId, externalTeamId } })
  const users = []
  for (const id of [f.teammate.id, scope.userId]) {
    users.push(await prisma.user.update({ where: { id }, data: { uoaSub: `own-codex-${id}` },
      select: { id: true, uoaSub: true } }))
  }
  const uoa = await createUoaWorkerAuthorityFixture(prisma, { organizationId: scope.organizationId,
    teamId: scope.teamId, externalOrganizationId: externalOrgId, externalTeamId, users })
  f.beforeCleanup.push(uoa.cleanup)
  uoa.setInferenceGrant(grant)
  await uoa.openSignIn(scope.userId)
  const ownerIdentity = uoa.identity(scope.userId)
  // Who chose the connection cannot be edited later, so the owner chooses again with their team sign-in.
  await prisma.agent.update({ where: { id: scope.agentId }, data: { localInferenceBindingId: null } })
  await prisma.agentLocalInferenceBinding.delete({ where: { id: f.stored.id } })
  await prisma.agentLocalInferenceBinding.create({ data: { ...f.stored,
    capabilitySnapshot: f.stored.capabilitySnapshot as never, inferenceSource: undefined, personalPrincipal: undefined,
    preparedEditorUoaIdentity: ownerIdentity, preparedEditorUoaSubject: ownerIdentity.subject,
    preparedEditorUoaTokenVersion: ownerIdentity.tokenVersion } })
  await prisma.agent.update({ where: { id: scope.agentId }, data: { localInferenceBindingId: f.stored.id } })
  const person = (actor: AuthorizedActionContext, userId: string) => uoa.prepare({ ...actor,
    actionContext: { ...actor.actionContext, uoaIdentity: uoa.identity(userId) } })
  const trigger = teamTriggerActor(f, scope.userId)
  const actors = {
    owner: await person(f.ownerActor!, scope.userId),
    teammate: await person(f.teammateActor, f.teammate.id),
    trigger: { ...trigger, actionContext: { ...trigger.actionContext,
      authorizerOrigin: { ...trigger.actionContext.authorizerOrigin!, uoaIdentity: ownerIdentity } } },
  }
  const deps = { ...f.deps, humanAuthorityAdmission: uoa.admission }
  const resolve = (actor: AuthorizedActionContext) => {
    f.context.originalHumanActor = actor
    return resolveRunLocalInferenceBinding(deps, f.context)
  }
  return { ...f, actors, grant, resolve, uoa }
}

runDatabaseTest('only a previously ready ticket CLI may wait for a fresh connection', async t => {
  const f = await ownCodexFixture(t)
  const seen = new Date(Date.now() - 90_000)
  const where = { id: f.stored.hostId }
  await f.prisma.localInferenceHost.update({ where, data: { lastSeenAt: seen, inventoryObservedAt: seen } })
  const resolve = () => f.resolve(f.actors.trigger)
  const wait = async () => {
    const result = await resolve()
    assert.equal(result.kind, 'unavailable')
    return result.offlineCliLastSeenAt
  }
  assert.equal(await wait(), undefined, 'a regular conversation still gets an immediate notice')
  f.context.run.ticketWorkId = randomUUID()
  assert.deepEqual(await wait(), seen)
  await f.prisma.localInferenceHost.update({ where, data: { pausedAt: new Date() } })
  assert.equal(await wait(), undefined)
  await f.prisma.localInferenceHost.update({ where, data: { pausedAt: null, inventoryObservedAt: null } })
  assert.equal(await wait(), undefined)
  await f.prisma.localInferenceHost.update({ where, data: { inventoryObservedAt: seen } })
  f.uoa.setInferenceGrant(null)
  assert.equal(await wait(), undefined, 'a withdrawn approval is a refusal')
  f.uoa.setInferenceGrant(f.grant)
  const fresh = new Date()
  await f.prisma.localInferenceHost.update({ where, data: { lastSeenAt: fresh, inventoryObservedAt: fresh } })
  assert.equal((await resolve()).kind, 'local')
})

runDatabaseTest('in an approved team, an agent runs on its owner\'s own Codex for everyone there', async t => {
  const f = await ownCodexFixture(t)
  // No computer share: the owner's yes covers this agent, never the computer.
  for (const actor of Object.values(f.actors)) {
    const run = await f.resolve(actor)
    assert.equal(run.kind, 'local', JSON.stringify(run))
    assert.equal(run.kind === 'local' && run.binding.cli?.engine, 'codex')
    const authorized = run.kind === 'local' ? run.binding.sourceStillAuthorized : undefined
    assert(authorized)
    assert.equal(await f.prisma.$transaction(tx => authorized(tx)), true)
  }
  // Turned off on the computer is said as that, not as a missing permission.
  await f.prisma.localInferenceHost.update({ where: { id: f.stored.hostId },
    data: { cliWithdrawnAt: new Date(), cliWithdrawnReason: 'switched_off' } })
  const off = await f.resolve(f.actors.trigger)
  assert.equal(off.kind === 'unavailable' && off.remedy, 'computer', JSON.stringify(off))
})

runDatabaseTest('without the team\'s live approval nobody runs it, its owner and triggers included', async t => {
  const f = await ownCodexFixture(t)
  // Withdrawn, or withdrawn and given again: the earlier choice does not come back by itself.
  for (const grant of [null, randomUUID()]) {
    f.uoa.setInferenceGrant(grant)
    for (const actor of Object.values(f.actors)) {
      const refused = await f.resolve(actor)
      assert.equal(refused.kind === 'unavailable' && refused.remedy, 'choose-again', JSON.stringify(refused))
    }
  }
})

runDatabaseTest('without the owner\'s yes, or on another person\'s Codex, a team agent is refused', async t => {
  // The database refuses such a choice; the run refuses it on its own as well.
  const f = await ownCodexFixture(t)
  const resolve = () => f.resolve(f.actors.owner)
  const snapshot = (value: Record<string, string | boolean>) => f.prisma.agentLocalInferenceBinding.update({
    where: { id: f.stored.id }, data: { capabilitySnapshot: { cliEngine: 'codex', ...value } } })
  await snapshot({ uoaTeamGrant: f.grant })
  const refused = await resolve()
  assert.equal(refused.kind === 'unavailable' && refused.remedy, 'choose-again', JSON.stringify(refused))
  await snapshot({ uoaTeamGrant: f.grant, ownPlanForTeam: true })
  assert.equal((await resolve()).kind, 'local')
  await f.prisma.localInferenceHost.update({ where: { id: f.stored.hostId }, data: { cliProfileId: randomUUID() } })
  assert.equal((await resolve()).kind, 'unavailable', 'an added account is not the owner\'s own sign-in')
  await f.prisma.localInferenceHost.update({ where: { id: f.stored.hostId },
    data: { cliProfileId: null, custodianUserId: f.teammate.id } })
  assert.equal((await resolve()).kind, 'unavailable')
  await f.prisma.localInferenceHost.update({ where: { id: f.stored.hostId },
    data: { custodianUserId: f.scope.userId } })
})

for (const race of ['live', 'claim', 'admission error', 'silent successor', 'recovery', 'stop', 'recovered stop',
  'stop during error'] as const) {
  runDatabaseTest(`paused local host at funding admission: ${race}`, async t => {
    const { assertRunAdmission } = await import('@nessie/db')
    const { executeRunJob } = await import('../../src/run/execute/run-job.js')
    const { claimRunForExecution, withRunExecutorFence } = await import('../../src/run/execute/lifecycle.js')
    const { prisma, scope, seeded, deps, stored } = await fixture(t)
    const { runId, taskId, threadId, payload } = seeded
    const { agentId } = scope
    await assertRunAdmission(prisma, payload)
    await prisma.localInferenceHost.update({ where: { id: stored.hostId }, data: { pausedAt: new Date() } })
    const pushKey = `push:reply:${runId}`
    const claim = async (silent: boolean) => {
      const owner = await withRunExecutorFence(runId, () => claimRunForExecution(prisma, runId))
      assert.ok(owner.claimed)
      if (silent) await prisma.run.update({ where: { id: runId }, data: { executorHeartbeatAt: new Date(0) } })
      return owner.token
    }
    const stale = race === 'recovery' || race === 'recovered stop' || race === 'silent successor'
    const initialToken = stale || race === 'live' ? await claim(stale) : null
    let winner = initialToken
    const stopped = race === 'stop' || race === 'recovered stop' || race === 'stop during error'
    const lost = !stopped && race !== 'recovery'
    const stop = () => prisma.run.update({ where: { id: runId }, data: { cancelRequestedAt: new Date() } })
    if (stopped && race !== 'stop during error') await stop()
    // Another run on a different thread keeps this agent busy even if this one ends.
    const sibling = await prisma.thread.create({ data: { channelId: scope.channelId } })
    const other = await prisma.run.create({ data: { threadId: sibling.id, agentId,
      status: 'running', executorToken: randomUUID(), executorHeartbeatAt: new Date() } })
    await prisma.agent.update({ where: { id: agentId }, data: { status: 'executing' } })
    await prisma.runToolEffect.create({ data: { runId, toolCallId: 'keep', toolName: 'test', state: 'dispatched' } })
    let fundingReads = 0
    const db = prisma.$extends({ query: { localInferenceHost: { async findFirst({ args, query }) {
      const host = await query(args)
      fundingReads++
      if (race === 'stop during error') {
        await stop()
        throw new Error('deliberate admission failure after Stop')
      }
      if (race === 'claim' || race === 'admission error' || race === 'silent successor') {
        winner = await claim(race === 'silent successor')
        if (race === 'admission error') throw new Error('deliberate admission failure after competing claim')
      }
      return host
    } } } }) as unknown as typeof prisma
    const events: string[] = []
    const realtimeTransport = new Proxy(deps.realtimeTransport, { get(target, key) {
      if (key === 'publishWs') return async (_scopes: unknown, event: { event: string }) => { events.push(event.event) }
      if (key === 'publishSse') return async (_threadId: string, name: string) => { events.push(name) }
      return Reflect.get(target, key)
    } })
    await executeRunJob({ ...deps, prisma: db, realtimeTransport }, payload, { attempt: 3, maxAttempts: 3 })
    assert.equal(fundingReads, race === 'live' ? 0 : 1)
    const run = await prisma.run.findUniqueOrThrow({ where: { id: runId } })
    assert.equal(run.status, lost ? 'running' : stopped ? 'cancelled' : 'failed')
    if (lost) assert.equal(run.executorToken, winner)
    else if (stale) assert.ok(run.executorToken && run.executorToken !== initialToken)
    assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: taskId } })).status, lost ? 'inbox' : run.status)
    assert.equal(await prisma.runToolEffect.count({ where: { runId } }), lost ? 1 : 0)
    assert.equal(await prisma.taskEvent.count({ where: { taskId, eventType: 'run.failed' } }), 0)
    assert.equal(await prisma.taskEvent.count({ where: { taskId, eventType: 'run.cancelled' } }), stopped ? 1 : 0)
    assert.equal((await prisma.agent.findUniqueOrThrow({ where: { id: agentId } })).status, 'executing')
    assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: other.id } })).executorToken, other.executorToken)
    assert.ok(!events.includes('agent.status') && !events.includes('stream.start'))
    if (lost) assert.deepEqual(events, [])
    const messages = await prisma.message.findMany({ where: { threadId, role: 'assistant' } })
    assert.equal(messages.length, lost ? 0 : 1)
    if (stopped) assert.equal(messages[0]?.content, 'cancelled')
    if (race === 'recovery') assert.match(messages[0]!.content, /selected local host is paused/)
    assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: pushKey } }), lost ? 0 : 1)
  })
}
