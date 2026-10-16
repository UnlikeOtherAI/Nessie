import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import { QueueRetryAfterError, type DeepWaterBriefRun, type UoaDelegatedIdentitySettings } from '@nessie/runtime'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import type { TestContext } from 'node:test'

import { drainPendingThreadMessages } from '../../src/run/thread-serialization.js'
import {
  deepWaterWakeKickoffId,
  prepareDeepWaterWakeAuthorization,
  wakeDeepWaterAgent,
} from '../../src/control/deepwater-wake.js'
import { researchId, seedWatchFixture, type WatchFixture } from './deep-water-watch-fixture.js'
import { assertGlobalQueuesQuiet, runDatabaseTest } from './support.js'

/**
 * The per-thread claim a DeepWater wake takes (Water plan amendments N4,
 * amendments-fable F7.2): a wake an idle agent starts at once is its run's
 * trigger, so a replay finds it and is a duplicate on the direct path as on
 * the drained one; and a Personal Assistant's wake is keyed to the person it
 * speaks for, so it waits behind that person's run in the room and never
 * behind someone else's.
 */

const withFixture = (
  name: string,
  body: (fixture: WatchFixture, t: TestContext) => Promise<void>,
  options: { bound?: boolean } = {},
): void => {
  runDatabaseTest(name, async (t) => {
    const probe = new PrismaClient()
    await assertGlobalQueuesQuiet(probe)
    await probe.$disconnect()
    const fixture = await seedWatchFixture(options)
    t.after(() => fixture.cleanup())
    await body(fixture, t)
  })
}

const attachedAgentBrief = async (fixture: WatchFixture): Promise<DeepWaterBriefRun> => {
  const run = await fixture.insert('agent')
  await fixture.attach(run.id, {
    id: researchId(), status: 'drafting', errorCode: null, title: null, brief: null,
    turn: { id: randomUUID(), seq: 1, status: 'complete', authorKind: 'agent', errorCode: null, retryable: false },
  })
  return fixture.read(run.id)
}

const jobOf = async (fixture: WatchFixture, key: string) => {
  const [job] = await fixture.prisma.$queryRawUnsafe<Array<{ payload: RunExecuteJobPayload }>>(
    'SELECT payload FROM queue_jobs WHERE idempotency_key = $1',
    key,
  )
  return job?.payload
}

withFixture('bound DeepWater wakes use exact live UOA teams and retry without writes on expired or unavailable reads', async (fixture, t) => {
  const { prisma, ids, identity } = fixture
  assert.notEqual(ids.organization, identity.organizationId)
  assert.notEqual(ids.team, identity.teamId)
  assert.equal(await prisma.organizationMember.count({ where: { organizationId: ids.organization } }), 0)
  assert.equal(await prisma.teamMember.count({ where: { teamId: ids.team } }), 0)
  assert.equal(await prisma.projectMember.count({ where: { projectId: ids.project } }), 0)
  assert.equal(await prisma.organizationPrincipal.count({
    where: { organizationId: ids.organization, userId: ids.requester, uoaSub: identity.subject },
  }), 1)
  assert.deepEqual(await prisma.user.findUniqueOrThrow({
    where: { id: ids.requester }, select: { displayName: true, email: true, avatarUrl: true },
  }), { displayName: null, email: null, avatarUrl: null })
  assert.deepEqual(await prisma.organization.findUniqueOrThrow({
    where: { id: ids.organization }, select: { externalOrgId: true, name: true },
  }), { externalOrgId: identity.organizationId, name: null })
  assert.deepEqual(await prisma.team.findUniqueOrThrow({
    where: { id: ids.team }, select: { externalOrgId: true, externalTeamId: true, name: true },
  }), { externalOrgId: identity.organizationId, externalTeamId: identity.teamId, name: null })
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const exported = privateKey.export({ type: 'pkcs8', format: 'pem' })
  const settings: UoaDelegatedIdentitySettings = {
    authBaseUrl: 'https://auth.example.test',
    clientSecret: 'test-secret',
    configUrl: 'https://auth.example.test/config',
    kid: 'test-key',
    privateKeyPem: Buffer.isBuffer(exported) ? exported.toString('utf8') : exported,
    sourceDomain: 'nessie-test.example.test',
  }
  const teamBProject = await prisma.project.create({ data: { name: null, organizationId: ids.organization } })
  const teamB = await prisma.team.create({
    data: {
      name: null,
      projectId: teamBProject.id,
      externalOrgId: identity.organizationId,
      externalTeamId: `uoa-team-b-${randomUUID()}`,
    },
  })
  const brief = await attachedAgentBrief(fixture)
  const wakeInput = { agentId: ids.agent, kind: 'turn' as const, turnId: randomUUID(), content: 'Answered.' }
  let responseStatus = 200
  let responseTeamIds = [identity.teamId]
  const deps = {
    settings,
    fetchImpl: async () => new Response(JSON.stringify({
      org: {
        org_id: identity.organizationId,
        org_role: 'member',
        teams: responseTeamIds,
        team_roles: { [identity.teamId]: 'member' },
      },
    }), { status: responseStatus, headers: { 'content-type': 'application/json' } }),
    resolveHost: async () => ['8.8.8.8'],
  }
  const snapshot = async () => ({
    messages: await prisma.message.count({ where: { threadId: ids.thread } }),
    runs: await prisma.run.count({ where: { agentId: ids.agent } }),
    jobs: await prisma.$queryRawUnsafe<Array<{ count: number }>>(
      "SELECT count(*)::int AS count FROM queue_jobs WHERE payload->>'organizationId' = $1",
      ids.organization,
    ),
  })

  const allowed = await prepareDeepWaterWakeAuthorization(prisma, brief, deps)
  assert.equal(allowed.kind, 'ready', 'same subject, status and epoch survive last-seen metadata movement')
  if (allowed.kind !== 'ready') return
  const claimed = await prisma.$transaction((tx) => wakeDeepWaterAgent(tx, brief, wakeInput, allowed))
  assert.equal(claimed.kind, 'claimed', 'the live UOA team member is admitted without local memberships')

  const afterClaim = await snapshot()
  const otherTeamRead = await prepareDeepWaterWakeAuthorization(prisma, brief, deps)
  assert.equal(otherTeamRead.kind, 'ready')
  if (otherTeamRead.kind !== 'ready') return
  const otherTeam = await prisma.$transaction((tx) => wakeDeepWaterAgent(
    tx, { ...brief, teamId: teamB.id }, { ...wakeInput, turnId: randomUUID() }, otherTeamRead,
  ))
  assert.equal(otherTeam.kind, 'unreachable', 'UOA membership in team A does not authorize team B')
  assert.deepEqual(await snapshot(), afterClaim)

  responseTeamIds = []
  const revoked = await prepareDeepWaterWakeAuthorization(prisma, brief, deps)
  assert.equal(revoked.kind, 'ready')
  if (revoked.kind === 'ready') {
    const beforeRevokedWake = await snapshot()
    assert.equal((await prisma.$transaction((tx) => wakeDeepWaterAgent(
      tx, brief, { ...wakeInput, turnId: randomUUID() }, revoked,
    ))).kind, 'unreachable')
    assert.deepEqual(await snapshot(), beforeRevokedWake)
  }

  responseStatus = 503
  const unavailable = await prepareDeepWaterWakeAuthorization(prisma, brief, deps)
  assert.equal(unavailable.kind, 'retry')
  const beforeUnavailableWake = await snapshot()
  await assert.rejects(prisma.$transaction((tx) => wakeDeepWaterAgent(
    tx, brief, { ...wakeInput, turnId: randomUUID() }, unavailable,
  )), QueueRetryAfterError)
  assert.deepEqual(await snapshot(), beforeUnavailableWake, 'outage cannot claim or write a kickoff/job')

  responseStatus = 200
  responseTeamIds = [identity.teamId]
  const expired = await prepareDeepWaterWakeAuthorization(prisma, brief, deps)
  assert.equal(expired.kind, 'ready')
  if (expired.kind === 'ready') {
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
    t.mock.timers.tick(1_001)
    const beforeExpiredWake = await snapshot()
    await assert.rejects(prisma.$transaction((tx) => wakeDeepWaterAgent(
      tx, brief, { ...wakeInput, turnId: randomUUID() }, expired,
    )), QueueRetryAfterError)
    assert.deepEqual(await snapshot(), beforeExpiredWake)
  }
}, { bound: true })

withFixture('a wake an idle agent starts at once is its run\'s trigger, so a replay is a duplicate', async (fixture) => {
  const { prisma, ids } = fixture
  const brief = await attachedAgentBrief(fixture)
  const turnId = brief.scopeState?.turn?.id ?? ''
  const wake = async () => {
    const authorization = await prepareDeepWaterWakeAuthorization(prisma, brief)
    return prisma.$transaction((tx) => wakeDeepWaterAgent(tx, brief, {
      agentId: ids.agent, kind: 'turn', turnId, content: 'The planner answered.',
    }, authorization))
  }

  const first = await wake()
  assert.equal(first.kind, 'claimed')
  const kickoffId = first.kind === 'claimed' ? first.kickoffId : ''
  const started = await prisma.run.findMany({ where: { agentId: ids.agent, triggerMessageId: kickoffId } })
  assert.equal(started.length, 1, 'the direct path records the kickoff as the run\'s trigger')
  assert.equal(started[0]?.principalUserId, null)

  // The same wake again — a replayed job, or the watch and a retry racing —
  // finds the run it started, even after that run finished.
  assert.equal((await wake()).kind, 'duplicate')
  await prisma.run.update({ where: { id: started[0]?.id ?? '' }, data: { status: 'completed' } })
  assert.equal((await wake()).kind, 'duplicate')
  assert.equal(await prisma.run.count({ where: { agentId: ids.agent, triggerMessageId: kickoffId } }), 1)
  assert.equal(await prisma.runThreadPendingMessage.count({ where: { threadId: ids.thread } }), 0)
  assert.equal(await prisma.message.count({ where: { id: kickoffId } }), 1)
})

withFixture('a requester leaving the exact team after preparation cannot wake the agent', async (fixture) => {
  const { prisma, ids } = fixture
  const brief = await attachedAgentBrief(fixture)
  const authorization = await prepareDeepWaterWakeAuthorization(prisma, brief)
  await prisma.teamMember.deleteMany({ where: { teamId: ids.team, userId: ids.requester } })
  const wake = await prisma.$transaction((tx) => wakeDeepWaterAgent(tx, brief, {
    agentId: ids.agent,
    kind: 'turn',
    turnId: brief.scopeState?.turn?.id ?? '',
    content: 'The planner answered.',
  }, authorization))

  assert.equal(wake.kind, 'unreachable')
  assert.equal(await prisma.message.count({ where: {
    id: deepWaterWakeKickoffId(brief.id, 'turn', brief.scopeState?.turn?.id ?? ''),
  } }), 0)
})

withFixture('a Personal Assistant\'s wake waits behind its own person\'s run, never another person\'s', async (fixture) => {
  const { prisma, ids } = fixture
  const assistant = await prisma.agent.create({
    data: {
      name: 'Personal Assistant',
      organizationId: ids.organization,
      projectId: ids.project,
      teamId: ids.team,
      role: 'assistant',
      agentKind: 'personal_assistant',
      systemManaged: true,
      surfacePolicy: 'dm_only',
      delegationMode: 'act_as_requesting_user',
    },
  })
  const colleague = await prisma.user.create({
    data: { displayName: 'Colleague', email: `dw-pa-${randomUUID()}@example.test` },
  })
  // Runs, pending rows and the kickoffs go with the organisation; the colleague by id.
  const cleanupColleague = () => prisma.user.deleteMany({ where: { id: colleague.id } })
  try {
    // The assistant is busy in this room for the colleague.
    await prisma.run.create({
      data: { agentId: assistant.id, principalUserId: colleague.id, threadId: ids.thread, status: 'running' },
    })
    const brief = await attachedAgentBrief(fixture)
    // The brief the assistant opened for the requester, in their presence here.
    const asAssistant: DeepWaterBriefRun = { ...brief, originAgentId: assistant.id, principalUserId: ids.requester }
    const wake = async (turnId: string) => {
      const authorization = await prepareDeepWaterWakeAuthorization(prisma, asAssistant)
      return prisma.$transaction((tx) => wakeDeepWaterAgent(tx, asAssistant, {
        agentId: assistant.id, kind: 'turn', turnId, content: 'Answered.',
      }, authorization))
    }

    const first = await wake(randomUUID())
    assert.equal(first.kind, 'claimed', 'the colleague\'s run is another person\'s slot')
    const firstRun = await prisma.run.findFirstOrThrow({
      where: { agentId: assistant.id, triggerMessageId: first.kind === 'claimed' ? first.kickoffId : '' },
    })
    assert.equal(firstRun.principalUserId, ids.requester)
    assert.equal((await jobOf(fixture, `run:${firstRun.id}`))?.principalUserId, ids.requester)

    const second = await wake(randomUUID())
    assert.equal(second.kind, 'pended', 'it waits behind the requester\'s own run')
    const [pending] = await prisma.runThreadPendingMessage.findMany({ where: { agentId: assistant.id } })
    assert.equal(pending?.principalUserId, ids.requester)

    await prisma.run.update({ where: { id: firstRun.id }, data: { status: 'completed' } })
    const drained = await drainPendingThreadMessages(prisma, {
      agentId: assistant.id,
      principalUserId: ids.requester,
      threadId: ids.thread,
    })
    assert.ok(drained)
    const next = await prisma.run.findUniqueOrThrow({ where: { id: drained } })
    assert.equal(next.triggerMessageId, second.kind === 'pended' ? second.kickoffId : null)
    assert.equal(next.principalUserId, ids.requester)
    const payload = await jobOf(fixture, `run:batch:${next.id}`)
    assert.equal(payload?.actorContext.actionContext.purpose, 'deep_water.delivery')
    assert.equal(payload?.actorContext.actionContext.effectiveUserId, ids.requester)
  } finally {
    await prisma.run.deleteMany({ where: { agentId: assistant.id } })
    await cleanupColleague()
  }
})
