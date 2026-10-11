import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'
import type { ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import { createKelpieJob, readKelpieJobRecord, recordKelpieEvent } from '@nessie/runtime/kelpie'
import { kelpieFixture } from '../../runtime/test/kelpie-fixture.js'
import { resumeKelpieJobInTransaction } from '../src/kelpie.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
  .export({ type: 'pkcs8', format: 'pem' }).toString()

const fixture = async (t: TestContext) => {
  let db: PrismaClient | undefined, organizationId: string | undefined
  t.after(async () => { if (db && organizationId) await db.queueJob.deleteMany({ where: {
    payload: { path: ['actorContext', 'tenant', 'organizationId'], equals: organizationId },
  } }) })
  const f = await kelpieFixture(t)
  db = f.prisma; organizationId = f.org.id
  const externalOrgId = `org-${randomUUID()}`, externalTeamId = `team-${randomUUID()}`
  await f.prisma.organization.update({ where: { id: f.org.id }, data: { externalOrgId } })
  await f.prisma.team.update({ where: { id: f.team.id }, data: { externalOrgId, externalTeamId } })
  await f.prisma.productAccountLink.create({ data: { organizationId: f.org.id, userId: f.user.id,
    productSlug: 'nessie', status: 'linked', uoaSub: f.owner.subject, uoaTokenVersion: 1,
    activeOrgId: externalOrgId, activeTeamId: externalTeamId } })
  const message = await f.prisma.message.create({ data: { threadId: f.thread.id, userId: f.user.id,
    role: 'user', content: 'Použij Kelpie na mém iPhonu a zjisti otevírací dobu.' } })
  await f.prisma.run.update({ where: { id: f.run.id }, data: { triggerMessageId: message.id } })
  f.input.resumeState.messageId = message.id
  f.input.resumeState.actorContext.actionContext.uoaIdentity = {
    subject: f.owner.subject, organizationId: externalOrgId, teamId: externalTeamId, tokenVersion: 1,
  }
  let available = true
  const authority: ResolveLiveEntitlementsDeps = { settings: { authBaseUrl: f.owner.issuer,
    clientSecret: 'test-only', configUrl: 'https://api.example.test/config', sourceDomain: 'api.example.test',
    kid: 'test', privateKeyPem }, resolveHost: async () => ['8.8.8.8'],
  fetchImpl: async () => available ? new Response(JSON.stringify({ org: {
    org_id: externalOrgId, org_role: 'member', teams: [externalTeamId],
  } })) : new Response('{}', { status: 503 }) }
  const job = await createKelpieJob(f.prisma, f.ring, f.input)
  const scope = { owner: f.owner, teamId: f.team.id, jobId: job.id }
  const record = await readKelpieJobRecord(f.prisma, scope)
  const wake = () => f.prisma.$transaction(tx => resumeKelpieJobInTransaction(tx, job.id, authority))
  const complete = () => recordKelpieEvent(f.prisma, f.ring, f.connection, {
    type: 'event', generation: f.connection.generation, jobId: job.id, attemptId: record.attempt_id, seq: 2,
    state: 'completed', output: { answer: 'Open until 18:00', sourceUrl: 'https://example.test/hours' },
  }, (tx, row) => resumeKelpieJobInTransaction(tx, row.id, authority))
  const park = async () => {
    await f.prisma.runCheckpoint.create({ data: { organizationId: f.org.id, agentId: f.agent.id,
      runId: f.run.id, threadId: f.thread.id, reason: 'kelpie_result', note: 'Await this exact browser job.' } })
    await f.prisma.run.update({ where: { id: f.run.id }, data: { status: 'waiting_input' } })
  }
  return { ...f, job, scope, complete, park, wake, setAvailable: (value: boolean) => { available = value } }
}

dbTest('fast completion persists then resumes once after parking without another model poll', async t => {
  const f = await fixture(t)
  await f.complete()
  assert.equal((await f.prisma.kelpieJob.findUniqueOrThrow({ where: { id: f.job.id } })).resumedRunId, null)
  await f.park()
  await Promise.all([f.wake(), f.wake(), f.complete()])
  const row = await f.prisma.kelpieJob.findUniqueOrThrow({ where: { id: f.job.id } })
  assert.ok(row.resumedRunId)
  const successors = await f.prisma.run.findMany({ where: { continuationOfRunId: f.run.id } })
  assert.equal(successors.length, 1)
  assert.equal(successors[0]?.principalUserId, f.user.id)
  const queue = await f.prisma.queueJob.findMany({ where: { idempotencyKey: `run:kelpie:${row.resumedRunId}` } })
  assert.equal(queue.length, 1)
  const payload = RunExecuteJobPayloadSchema.parse(queue[0]!.payload)
  assert.deepEqual(payload.preparedToolCalls?.[0]?.arguments, { jobId: f.job.id, action: 'read' })
  assert.equal(payload.actorContext.tenant.teamId, f.team.id)
})

dbTest('authority outage preserves the receipt and resumes from it when authority recovers', async t => {
  const f = await fixture(t)
  await f.park(); f.setAvailable(false)
  await f.complete()
  const row = await f.prisma.kelpieJob.findUniqueOrThrow({ where: { id: f.job.id } })
  assert.equal(row.status, 'completed'); assert.equal(row.resumedRunId, null)
  f.setAvailable(true); await f.wake()
  assert.ok((await f.prisma.kelpieJob.findUniqueOrThrow({ where: { id: f.job.id } })).resumedRunId)
})

for (const block of ['cancel', 'pause', 'epoch', 'grant', 'root_pause'] as const) {
  dbTest(`late browser completion cannot revive a ${block} fence`, async t => {
    const f = await fixture(t)
    await f.park()
    if (block === 'cancel' || block === 'pause') await f.prisma.run.update({ where: { id: f.run.id },
      data: block === 'cancel' ? { cancelRequestedAt: new Date() } : { pauseRequestedAt: new Date() } })
    if (block === 'epoch') await f.prisma.productAccountLink.updateMany({
      where: { organizationId: f.org.id, userId: f.user.id }, data: { uoaTokenVersion: 2 } })
    if (block === 'grant') await f.prisma.agent.update({ where: { id: f.agent.id },
      data: { toolPolicy: { kelpie_job: false } } })
    if (block === 'root_pause') {
      const root = await f.prisma.run.create({ data: { agentId: f.agent.id, threadId: f.thread.id,
        status: 'completed', pauseRequestedAt: new Date() } })
      await f.prisma.run.update({ where: { id: f.run.id }, data: { goalBudgetRootRunId: root.id } })
    }
    await f.complete(); await f.wake()
    assert.equal((await f.prisma.kelpieJob.findUniqueOrThrow({ where: { id: f.job.id } })).resumedRunId, null)
    assert.equal(await f.prisma.run.count({ where: { continuationOfRunId: f.run.id } }), 0)
  })
}

dbTest('a busy thread rolls back only the wake and keeps the terminal receipt for retry', async t => {
  const f = await fixture(t)
  await f.park()
  const other = await f.prisma.run.create({ data: { agentId: f.agent.id, threadId: f.thread.id,
    principalUserId: f.user.id, status: 'pending' } })
  await f.complete()
  assert.equal((await f.prisma.run.findUniqueOrThrow({ where: { id: f.run.id } })).status, 'waiting_input')
  assert.equal((await f.prisma.kelpieJob.findUniqueOrThrow({ where: { id: f.job.id } })).status, 'completed')
  await f.prisma.run.update({ where: { id: other.id }, data: { status: 'completed' } })
  await f.wake()
  assert.equal(await f.prisma.run.count({ where: { continuationOfRunId: f.run.id } }), 1)
})
