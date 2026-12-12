import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { PrismaClient } from '@prisma/client'
import { insertDeepWaterBriefRun } from '@nessie/runtime'
import { DEEP_WATER_DELIVERY_PURPOSE, RunExecuteJobPayloadSchema } from '@nessie/schemas'
import Fastify from 'fastify'

import { watchDeepWaterRun } from '../../../worker/src/control/deepwater-watch.js'
import { deepWaterWakeKickoffId } from '../../../worker/src/control/deepwater-wake.js'
import { revalidateDeepWaterWakeAdmission } from '../../../worker/src/run/execute/deepwater-wake-admission.js'
import { planProducerCase } from '../../../worker/test-harness/producer-observation.js'
import { researchId, seedWatchFixture, wireScope } from '../../../worker/test/db/deep-water-watch-fixture.js'
import { assertGlobalQueuesQuiet } from '../../../worker/test/db/support.js'
import { registerResearchRunRoutes } from '../../src/routes/integrations/research-runs.js'
import type { RouteDeps } from '../../src/routes/types.js'

const key = ['17.24', 'worker-run', 'original-agent-with-current-source-authority',
  'reauthorize-research-parent-before-protected-effect', 'resume', 'origin-research-conversation'] as const

const databaseClock = async (prisma: PrismaClient): Promise<Date> => {
  const [row] = await prisma.$queryRaw<{ instant: Date }[]>`SELECT clock_timestamp() AS instant`
  return row!.instant
}

type AdmissionRow = {
  runId: string
  triggerId: string | null
  deliveryId: string | null
  deliverySource: string | null
  admittedRevision: string | null
  currentRevision: string | null
  admissionVerified: boolean
  nestedResponsibleSubject: string | null
  nestedParentTriggerId: string | null
  nestedRootTriggerId: string | null
  contributingDeliveries: string[]
  effectiveUserId: string | null
}

test('17.24 ordinary research access and the queued wake use the same private source rights', async t => {
  assert.equal(Reflect.get(globalThis, Symbol.for('nessie.test.loopbackOnly')), true,
    'Preload scripts/agent-permissions/loopback-only.cjs')
  const address = new URL(process.env.DATABASE_URL ?? '')
  assert.ok(['postgres:', 'postgresql:'].includes(address.protocol) &&
    ['localhost', '127.0.0.1', '[::1]'].includes(address.hostname) && !address.searchParams.has('host'))
  const database = decodeURIComponent(address.pathname.slice(1))
  assert.equal(database, process.env.NESSIE_DEEPWATER_FIXTURE_DB, 'Name the exclusive disposable database explicitly')
  const evidenceRoot = process.env.NESSIE_PRODUCER_EVIDENCE
  assert.ok(evidenceRoot, 'Set NESSIE_PRODUCER_EVIDENCE to an ignored or external directory')
  const sourceRevision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  const observer = new PrismaClient()
  t.after(() => observer.$disconnect())
  await assertGlobalQueuesQuiet(observer)
  const start = await databaseClock(observer)
  const fixture = await seedWatchFixture(true)
  t.after(() => fixture.cleanup())
  const { prisma, ids, identity, sourceActor } = fixture
  const app = Fastify({ logger: false })
  t.after(() => app.close())
  registerResearchRunRoutes(app, {
    prisma, requireActorContext: () => sourceActor, requireUserActor: () => true,
    humanAuthority: fixture.deps.humanAuthorityAdmission,
  } as unknown as RouteDeps)
  await app.ready()

  await prisma.channel.update({ where: { id: ids.channel }, data: { visibility: 'private' } })
  await prisma.channelMember.create({ data: { channelId: ids.channel, userId: ids.requester } })
  const marker = `Synthetic research source ${randomUUID()}`
  const { run } = await prisma.$transaction(tx => insertDeepWaterBriefRun(tx, {
    organizationId: ids.organization, teamId: ids.team, connectorId: ids.connector,
    requestedByUserId: ids.requester, channelId: ids.channel, threadId: ids.thread,
    identity, sourceActor,
    input: { schemaVersion: 1, topic: marker, context: null, pillars: null,
      settings: { depth: 'light' }, originRootMessageId: null },
    sourceScopes: [{ scopeType: 'channel', scopeId: ids.channel }], disclosureSources: [],
    origin: { kind: 'agent', agentId: ids.agent, runId: ids.originRun, toolCallId: `fixture:${randomUUID()}`,
      principalUserId: null },
  }))
  const record = planProducerCase(key, {
    actor: ids.requester, agent: ids.agent, team: ids.team, resource: run.id, fixtureRevision: 'deepwater-wake-v1',
  }, { allow: 'private-room-membership', deny: 'private-room-membership-revoked', marker,
    partial: 'Ordinary GET and queued wake admission. This fixture does not dispatch run.execute or observe physical starts.' })

  const calibration = await observer.run.findUniqueOrThrow({
    where: { id: ids.originRun }, select: { triggerId: true, triggerDeliveryId: true },
  })
  assert.ok(calibration.triggerId && calibration.triggerDeliveryId)
  const clientId = researchId()
  const turnId = randomUUID()
  await fixture.attach(run.id, { id: clientId, status: 'drafting', errorCode: null, title: marker, brief: null,
    turn: { id: turnId, seq: 1, status: 'pending', authorKind: 'agent', errorCode: null, retryable: false } })
  fixture.ledger.answer('research_scope_get', (args) => wireScope({
    id: clientId, turn: { id: turnId, seq: 1, status: 'complete', author_kind: 'agent' }, revision: 1,
    withTranscript: args.include_transcript === true,
  }))
  await watchDeepWaterRun(fixture.deps, await fixture.read(run.id))
  const kickoffId = deepWaterWakeKickoffId(run.id, 'turn', turnId)
  const wakeRun = await prisma.run.findFirstOrThrow({ where: { triggerMessageId: kickoffId } })
  const job = await prisma.queueJob.findUniqueOrThrow({ where: { idempotencyKey: `run:${wakeRun.id}` } })
  const payload = RunExecuteJobPayloadSchema.parse(job.payload)
  assert.equal(payload.actorContext.actionContext.effectiveUserId, sourceActor.actor.actorId)
  const wakeDecision = () => revalidateDeepWaterWakeAdmission(prisma, {
    runId: wakeRun.id, agentId: ids.agent, organizationId: ids.organization,
    channelId: ids.channel, threadId: ids.thread,
  }, payload, fixture.deps.humanAuthorityAdmission)
  const endpoint = `/api/v1/integrations/products/deep-water/research-runs/${run.id}`

  const allowed = await app.inject({ method: 'GET', url: endpoint })
  record('allow', 'api', { status: allowed.statusCode }, { body: allowed.json() })
  assert.equal(allowed.statusCode, 200, allowed.body)
  assert.ok(allowed.body.includes(marker))
  const allowedWake = await wakeDecision()
  record('allow', 'agent', { signal: allowedWake }, { runId: wakeRun.id })
  assert.equal(allowedWake, 'admitted')

  await prisma.channelMember.deleteMany({ where: { channelId: ids.channel, userId: ids.requester } })
  assert.equal(await observer.productIntegrationRun.count({ where: { id: run.id } }), 1)
  const denied = await app.inject({ method: 'GET', url: endpoint })
  record('deny', 'api', { status: denied.statusCode }, { body: denied.json() })
  assert.equal(denied.statusCode, 404, denied.body)
  assert.ok(!denied.body.includes(marker))
  const deniedWake = await wakeDecision()
  record('deny', 'agent', { signal: deniedWake }, { runId: wakeRun.id })
  assert.equal(deniedWake, 'cancelled')

  const end = await databaseClock(observer)
  const folder = join(resolve(evidenceRoot), `17.24-admissions-${randomUUID()}`)
  mkdirSync(folder, { recursive: true })
  const scope = join(folder, 'scope.json')
  const output = join(folder, 'admissions.json')
  writeFileSync(scope, JSON.stringify({ sourceRevision, database, organizationId: ids.organization,
    teamId: ids.team, channelIds: [ids.channel], start: start.toISOString(), end: end.toISOString() }) + '\n',
  { flag: 'wx' })
  execFileSync(process.execPath, [fileURLToPath(new URL('./capture-permission-admissions.mjs', import.meta.url)),
    scope, output], { stdio: 'inherit' })
  const snapshot = JSON.parse(readFileSync(output, 'utf8')) as { records: AdmissionRow[] }
  const parent = snapshot.records.find(item => item.runId === ids.originRun)
  assert.equal(parent?.triggerId, calibration.triggerId)
  assert.equal(parent?.deliveryId, calibration.triggerDeliveryId)
  assert.equal(parent?.admissionVerified, true)
  const admissions = snapshot.records.filter(item => item.deliverySource === DEEP_WATER_DELIVERY_PURPOSE)
  assert.equal(admissions.length, 1)
  const [wake] = admissions
  assert.equal(wake?.runId, wakeRun.id)
  assert.equal(wake?.effectiveUserId, ids.requester)
  assert.equal(wake?.admissionVerified, true)
  assert.equal(wake?.nestedResponsibleSubject, identity.subject)
  assert.equal(wake?.nestedParentTriggerId, calibration.triggerId)
  assert.equal(wake?.nestedRootTriggerId, calibration.triggerId)
  assert.ok(wake?.deliveryId && wake.contributingDeliveries.includes(wake.deliveryId))
  assert.ok(wake.contributingDeliveries.includes(calibration.triggerDeliveryId))
  assert.equal(wake.admittedRevision, wake.currentRevision)
  console.log(JSON.stringify({ key, sourceRevision, scope, output, parentRunId: ids.originRun, wakeRunId: wake.runId,
    allow: { api: allowed.statusCode, wake: allowedWake }, deny: { api: denied.statusCode, wake: deniedWake },
    markerSha256: createHash('sha256').update(marker).digest('hex'), inferenceInvocationsByFixture: 0 }))
})
