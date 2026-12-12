import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { insertDeepWaterBriefRun } from '@nessie/runtime'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'
import Fastify from 'fastify'

import { planProducerCase } from '../../../worker/test-harness/producer-observation.js'
import { researchId, seedWatchFixture, wireScope } from '../../../worker/test/db/deep-water-watch-fixture.js'
import { assertGlobalQueuesQuiet } from '../../../worker/test/db/support.js'
import type { RouteDeps } from '../../src/routes/types.js'
import { startIsolatedWorkerFixture } from './manual-trigger-worker-start.js'

const key = ['17.24', 'worker-run', 'original-agent-with-current-source-authority',
  'reauthorize-research-parent-before-protected-effect', 'resume', 'origin-research-conversation'] as const

test('17.24 executes a healthy queued DeepWater wake and holds a revoked wake before claim', async t => {
  const address = new URL(process.env.DATABASE_URL ?? '')
  assert.equal(decodeURIComponent(address.pathname.slice(1)), process.env.NESSIE_DEEPWATER_FIXTURE_DB,
    'Name the exclusive disposable database explicitly')
  const evidenceRoot = process.env.NESSIE_PRODUCER_EVIDENCE
  assert.ok(evidenceRoot, 'Set NESSIE_PRODUCER_EVIDENCE to an ignored or external directory')
  const observer = new PrismaClient()
  t.after(() => observer.$disconnect())
  const starts: Array<{ runId: string; threadId: string; startedAt: Date; observedAt: string }> = []
  const worker = await startIsolatedWorkerFixture(t, {
    onStreamStart: async (runId) => {
      const run = await observer.run.findUniqueOrThrow({
        where: { id: runId }, select: { startedAt: true, threadId: true },
      })
      assert.ok(run.startedAt, 'A stream.start must correspond to a persisted physical claim')
      starts.push({ runId, threadId: run.threadId, startedAt: run.startedAt, observedAt: new Date().toISOString() })
    },
  })
  await assertGlobalQueuesQuiet(observer)
  const fixture = await seedWatchFixture(true)
  t.after(() => fixture.cleanup())
  const { prisma, ids, identity, sourceActor } = fixture
  const authority = fixture.deps.humanAuthorityAdmission
  assert.ok(authority)
  const { registerResearchRunRoutes } = await import('../../src/routes/integrations/research-runs.js')
  const { watchDeepWaterRun } = await import('../../../worker/src/control/deepwater-watch.js')
  const { deepWaterWakeKickoffId } = await import('../../../worker/src/control/deepwater-wake.js')
  const app = Fastify({ logger: false })
  t.after(() => app.close())
  registerResearchRunRoutes(app, {
    prisma, requireActorContext: () => sourceActor, requireUserActor: () => true, humanAuthority: authority,
  } as unknown as RouteDeps)
  await app.ready()

  await prisma.channel.update({ where: { id: ids.channel }, data: { visibility: 'private' } })
  await prisma.channelMember.create({ data: { channelId: ids.channel, userId: ids.requester } })
  const seed = async () => {
    const marker = `Synthetic research input ${randomUUID()}`
    const reply = `Synthetic research reply ${randomUUID()}`
    const { run } = await prisma.$transaction(tx => insertDeepWaterBriefRun(tx, {
      organizationId: ids.organization, teamId: ids.team, connectorId: ids.connector,
      requestedByUserId: ids.requester, channelId: ids.channel, threadId: ids.thread, identity, sourceActor,
      input: { schemaVersion: 1, topic: marker, context: null, pillars: null,
        settings: { depth: 'light' }, originRootMessageId: null },
      sourceScopes: [{ scopeType: 'channel', scopeId: ids.channel }], disclosureSources: [],
      origin: { kind: 'agent', agentId: ids.agent, runId: ids.originRun, toolCallId: `fixture:${randomUUID()}`,
        principalUserId: null },
    }))
    return { run, marker, reply }
  }
  const allow = await seed()
  const deny = await seed()
  const record = planProducerCase(key, {
    actor: ids.requester, agent: ids.agent, team: ids.team, resource: allow.run.id, deniedResource: deny.run.id,
    fixtureRevision: 'deepwater-wake-execution-v1',
  }, {
    allow: 'private-room-membership', deny: 'private-room-membership-revoked',
    partial: 'The ordinary GET compares research source access. No equivalent REST operation was established for the agent reply.',
  })
  const folder = join(resolve(evidenceRoot), `17.24-worker-checkpoints-${randomUUID()}`)
  mkdirSync(folder, { recursive: true })
  const save = (name: string, value: unknown) => {
    writeFileSync(join(folder, name), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' })
  }
  save('expected-boundaries.json', {
    key, requester: ids.requester, team: ids.team, destination: { channelId: ids.channel, threadId: ids.thread },
    allow: { research: allow.run.id, apiStatus: 200, sourceMarker: allow.marker, reply: allow.reply, starts: 1 },
    deny: { research: deny.run.id, apiStatus: 404, sourceMarker: deny.marker, forbiddenReply: deny.reply, starts: 0 },
  })

  const queue = async ({ run, marker }: Awaited<ReturnType<typeof seed>>) => {
    const research = researchId()
    const turnId = randomUUID()
    await fixture.attach(run.id, { id: research, status: 'drafting', title: marker, errorCode: null,
      brief: null, turn: { id: turnId, seq: 1, status: 'pending', authorKind: 'agent', errorCode: null, retryable: false } })
    fixture.ledger.answer('research_scope_get', args => wireScope({
      id: research, turn: { id: turnId, seq: 1, status: 'complete', author_kind: 'agent' }, revision: 1,
      withTranscript: args.include_transcript === true,
    }))
    await watchDeepWaterRun(fixture.deps, await fixture.read(run.id))
    const kickoffId = deepWaterWakeKickoffId(run.id, 'turn', turnId)
    const wake = await observer.run.findFirstOrThrow({ where: { triggerMessageId: kickoffId } })
    const job = await observer.queueJob.findUniqueOrThrow({ where: { idempotencyKey: `run:${wake.id}` } })
    const actor = RunExecuteJobPayloadSchema.parse(job.payload).actorContext
    const admission = await observer.independentRunAdmissionReceipt.findUniqueOrThrow({ where: { runId: wake.id } })
    assert.equal(job.topic, 'run.execute')
    assert.equal(actor.actionContext.effectiveUserId, ids.requester)
    assert.equal(wake.launchParentRunId, ids.originRun)
    assert.equal(wake.startedAt, null)
    assert.equal(admission.verified, true)
    assert.ok(wake.triggerDeliveryId && admission.triggerDeliveryIds.includes(wake.triggerDeliveryId))
    save(`${run.id}-queued.json`, { runId: wake.id, jobId: job.id, occurrenceId: wake.triggerDeliveryId,
      parentRunId: wake.launchParentRunId, verified: admission.verified, nestedLineage: admission.nestedLineage })
    return wake
  }

  const read = (runId: string) =>
    app.inject({ method: 'GET', url: `/api/v1/integrations/products/deep-water/research-runs/${runId}` })
  const replies = () => observer.message.findMany({
    where: { threadId: ids.thread, agentId: ids.agent, role: 'assistant' },
    orderBy: { createdAt: 'asc' }, select: { id: true, content: true, rootMessageId: true },
  })
  const dispatch = async (arm: 'allow' | 'deny', wakeId: string, reply: string) => {
    const before = new Set((await replies()).map(row => row.id))
    const { run, sinkCalls } = await worker.dispatch(wakeId, { reply, humanAuthorityAdmission: authority })
    const persisted = (await replies()).filter(row => !before.has(row.id))
    const observedStarts = starts.filter(item => item.runId === wakeId)
    const checkpoints = { runId: wakeId, state: run.status, startedAt: run.startedAt, observedStarts, sinkCalls }
    save(`${arm}-physical-start.json`, checkpoints)
    record(arm, 'agent', checkpoints, { persisted })
    return { ...checkpoints, persisted }
  }

  const allowedWake = await queue(allow)
  const allowed = await read(allow.run.id)
  record('allow', 'api', { status: allowed.statusCode }, { body: allowed.json() })
  assert.equal(allowed.statusCode, 200, allowed.body)
  assert.ok(allowed.body.includes(allow.marker))
  const healthy = await dispatch('allow', allowedWake.id, allow.reply)
  assert.equal(healthy.state, 'completed')
  assert.equal(healthy.observedStarts.length, 1)
  assert.equal(healthy.observedStarts[0]?.threadId, ids.thread)
  assert.ok(healthy.sinkCalls > 0)
  assert.deepEqual(healthy.persisted.map(row => row.content), [allow.reply])

  const revokedWake = await queue(deny)
  await prisma.channelMember.deleteMany({ where: { channelId: ids.channel, userId: ids.requester } })
  assert.equal(await observer.productIntegrationRun.count({ where: { id: deny.run.id } }), 1)
  const denied = await read(deny.run.id)
  record('deny', 'api', { status: denied.statusCode }, { body: denied.json() })
  assert.equal(denied.statusCode, 404, denied.body)
  assert.ok(!denied.body.includes(deny.marker))
  const revoked = await dispatch('deny', revokedWake.id, deny.reply)
  assert.equal(revoked.state, 'cancelled')
  assert.equal(revoked.startedAt, null)
  assert.equal(revoked.observedStarts.length, 0)
  assert.equal(revoked.sinkCalls, 0)
  assert.deepEqual(revoked.persisted, [])
  assert.deepEqual(starts.map(item => item.runId), [allowedWake.id])
  console.log(JSON.stringify({ key, checkpoints: folder, allowedWake: allowedWake.id, revokedWake: revokedWake.id }))
})
