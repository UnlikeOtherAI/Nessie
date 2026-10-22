import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import type { Prisma, PrismaClient } from '@prisma/client'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { createUoaHumanAdmission, createUoaAssuranceResolver, encryptWithKeyRing,
  prepareActorHumanAuthority, toEncryptionKeyRing } from '@nessie/runtime'
import { enqueueRunExecution } from '@nessie/db'
import { createKelpieJob, readKelpieJobRecord, recordKelpieEvent } from '@nessie/runtime/kelpie'
import { kelpieFixture } from '../../runtime/test/kelpie-fixture.js'
import { createKelpieResumeHook } from '../src/kelpie.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
  .export({ type: 'pkcs8', format: 'pem' }).toString()

const fixture = async (t: TestContext) => {
  let db: PrismaClient | undefined, organizationId: string | undefined
  const proofIds: string[] = []
  t.after(async () => { if (db && organizationId) await db.queueJob.deleteMany({ where: {
    payload: { path: ['actorContext', 'tenant', 'organizationId'], equals: organizationId },
  } }); if (db) await db.uoaAssuranceCredential.deleteMany({ where: { id: { in: proofIds } } }) })
  const f = await kelpieFixture(t, { boundUoa: true })
  db = f.prisma; organizationId = f.org.id
  const externalOrgId = f.org.externalOrgId!, externalTeamId = f.team.externalTeamId!
  await f.prisma.projectMember.create({ data: { projectId: f.team.projectId, userId: f.user.id, role: 'owner' } })
  const proofId = randomUUID(); proofIds.push(proofId)
  const identity = { subject: f.owner.subject, organizationId: externalOrgId, teamId: externalTeamId,
    tokenVersion: 1, assuranceCredentialId: proofId }
  await f.prisma.uoaAssuranceCredential.create({ data: { id: proofId, assuranceId: proofId,
    subject: identity.subject, organizationId: externalOrgId, teamId: externalTeamId, tokenVersion: 1,
    clientDomain: 'api.example.test', expiresAt: new Date(Date.now() + 600_000),
    ...encryptWithKeyRing(toEncryptionKeyRing(f.ring), 'uoa.assurance', proofId) } })
  const message = await f.prisma.message.create({ data: { threadId: f.thread.id, userId: f.user.id,
    role: 'user', content: 'Použij Kelpie na mém iPhonu a zjisti otevírací dobu.' } })
  await f.prisma.run.update({ where: { id: f.run.id }, data: { triggerMessageId: message.id } })
  const task = await f.prisma.task.create({ data: { organizationId: f.org.id, projectId: f.team.projectId,
    agentId: f.agent.id, runId: f.run.id, purpose: 'Verify this personal browser request.', status: 'in_progress' } })
  f.input.resumeState.messageId = message.id
  f.input.resumeState.actorContext.actionContext.uoaIdentity = identity
  const settings = { authBaseUrl: f.owner.issuer, clientSecret: 'test-only',
    configUrl: 'https://api.example.test/config', sourceDomain: 'api.example.test', kid: 'test', privateKeyPem }
  await enqueueRunExecution(f.prisma, RunExecuteJobPayloadSchema.parse({
    actorContext: f.input.resumeState.actorContext, taskId: task.id, agentId: f.agent.id, runId: f.run.id,
    threadId: f.thread.id, messageId: message.id, interactive: true }), `kelpie-fixture:${f.run.id}`)
  let available = true, locked = false, activeMember = true
  const admission = createUoaHumanAdmission(f.prisma, { settings,
    assuranceResolver: createUoaAssuranceResolver(f.prisma, f.ring), resolveHost: async () => ['8.8.8.8'],
    fetchImpl: async (url: URL, init: { body?: unknown }) => {
      const proofReference = typeof init.body === 'string'
        ? (JSON.parse(init.body) as { assurance_ref?: string }).assurance_ref : undefined
      assert.equal(locked, false, 'No authority HTTP under the wake transaction')
      return available ? new Response(JSON.stringify(url.pathname === '/org/assurance/validate'
      ? { ok: true, active: true, assurance_id: proofReference, method: 'sso', policy_generation: 1,
          expires_at: new Date(Date.now() + 600_000).toISOString(),
          recheck_by: new Date(Date.now() + 60_000).toISOString() }
      : { org: { org_id: externalOrgId, org_role: 'member', teams: activeMember ? [externalTeamId] : [],
          team_roles: { [externalTeamId]: 'member' } } })) : new Response('{}', { status: 503 })
    } })
  const hook = createKelpieResumeHook(f.prisma, { settings, humanAuthority: admission })
  const job = await createKelpieJob(f.prisma, f.ring, f.input)
  const scope = { owner: f.owner, teamId: f.team.id, jobId: job.id }
  const record = await readKelpieJobRecord(f.prisma, scope)
  const wake = async () => {
    const prepared = await hook.prepare!(job.id)
    await f.prisma.$transaction(async tx => {
      locked = true
      try {
        const rows = await tx.$queryRaw<import('@nessie/runtime/kelpie').KelpieJobRecord[]>`
          SELECT * FROM kelpie_jobs WHERE id = ${job.id}::uuid`
        if (rows[0]) await prepared(tx, rows[0])
      } finally { locked = false }
    }, { timeout: 30_000 })
  }
  const complete = () => recordKelpieEvent(f.prisma, f.ring, f.connection, {
    type: 'event', generation: f.connection.generation, jobId: job.id, attemptId: record.attempt_id, seq: 2,
    state: 'completed', output: { answer: 'Open until 18:00', sourceUrl: 'https://example.test/hours' },
  }, hook)
  const park = async () => {
    await f.prisma.runCheckpoint.create({ data: { organizationId: f.org.id, agentId: f.agent.id,
      runId: f.run.id, threadId: f.thread.id, reason: 'kelpie_result', note: 'Await this exact browser job.' } })
    await f.prisma.run.update({ where: { id: f.run.id }, data: { status: 'waiting_input' } })
  }
  const createSuccessorProof = async () => {
    const successorId = randomUUID(); proofIds.push(successorId)
    const original = await f.prisma.uoaAssuranceCredential.findUniqueOrThrow({ where: { id: proofId } })
    await f.prisma.uoaAssuranceCredential.create({ data: { ...original, id: successorId, assuranceId: successorId,
      revokedAt: null, expiresAt: new Date(Date.now() + 600_000),
      ...encryptWithKeyRing(toEncryptionKeyRing(f.ring), 'uoa.assurance', successorId) } })
    const actor = structuredClone(f.input.resumeState.actorContext)
    actor.actionContext.uoaIdentity!.assuranceCredentialId = successorId
    assert.equal((await prepareActorHumanAuthority(admission, actor)).decision.status, 'allowed',
      'the successor proof is independently live and healthy')
    return successorId
  }
  return { ...f, task, proofId, job, scope, complete, park, wake, createSuccessorProof,
    withdraw: () => { activeMember = false }, setAvailable: (value: boolean) => { available = value } }
}

dbTest('fast completion persists then resumes once after parking without another model poll', async t => {
  const f = await fixture(t)
  await f.complete()
  assert.equal((await f.prisma.kelpieJob.findUniqueOrThrow({ where: { id: f.job.id } })).resumedRunId, null)
  await f.park()
  await Promise.all([f.wake(), f.wake(), f.complete()])
  const row = await f.prisma.kelpieJob.findUniqueOrThrow({ where: { id: f.job.id } })
  assert.ok(row.resumedRunId)
  assert.equal(await f.prisma.organizationMember.count({ where: { organizationId: f.org.id } }), 0)
  assert.equal(await f.prisma.teamMember.count({ where: { teamId: f.team.id } }), 0)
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
    if (block === 'epoch') await f.prisma.uoaAssuranceCredential.update({
      where: { id: f.proofId }, data: { revokedAt: new Date() } })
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


dbTest('a healthy successor login cannot replace the revoked original wake source', async t => {
  const f = await fixture(t)
  await f.park(); await f.createSuccessorProof()
  await f.prisma.uoaAssuranceCredential.update({ where: { id: f.proofId }, data: { revokedAt: new Date() } })
  await f.complete(); await f.wake()
  const row = await f.prisma.kelpieJob.findUniqueOrThrow({ where: { id: f.job.id } })
  assert.equal(row.status, 'completed'); assert.equal(row.resumedRunId, null)
})

for (const refusal of ['expired', 'withdrawn'] as const) {
  dbTest(`a ${refusal} original source preserves the terminal receipt without waking`, async t => {
    const f = await fixture(t)
    await f.park()
    if (refusal === 'expired') await f.prisma.uoaAssuranceCredential.update({
      where: { id: f.proofId }, data: { expiresAt: new Date(Date.now() - 1) } })
    else f.withdraw()
    await f.complete(); await f.wake()
    const row = await f.prisma.kelpieJob.findUniqueOrThrow({ where: { id: f.job.id } })
    assert.equal(row.status, 'completed'); assert.equal(row.resumedRunId, null)
  })
}


dbTest('a later waiter cannot replace the job creating run proof with a healthy successor', async t => {
  const f = await fixture(t)
  const successorId = await f.createSuccessorProof()
  await f.prisma.run.update({ where: { id: f.run.id }, data: { status: 'completed' } })
  const actor = structuredClone(f.input.resumeState.actorContext)
  actor.actionContext.uoaIdentity!.assuranceCredentialId = successorId
  const run = await f.prisma.run.create({ data: { agentId: f.agent.id, threadId: f.thread.id,
    principalUserId: f.user.id, status: 'waiting_input', triggerMessageId: f.input.resumeState.messageId } })
  const task = await f.prisma.task.create({ data: { organizationId: f.org.id, projectId: f.team.projectId,
    agentId: f.agent.id, runId: run.id, purpose: 'Wait explicitly for a personal browser request.', status: 'in_progress' } })
  await enqueueRunExecution(f.prisma, RunExecuteJobPayloadSchema.parse({ actorContext: actor, taskId: task.id,
    agentId: f.agent.id, runId: run.id, threadId: f.thread.id,
    messageId: f.input.resumeState.messageId, interactive: true }), `kelpie-fixture:${run.id}`)
  await f.prisma.runCheckpoint.create({ data: { organizationId: f.org.id, agentId: f.agent.id,
    runId: run.id, threadId: f.thread.id, reason: 'kelpie_result', note: 'A later explicit waiter.' } })
  await f.prisma.kelpieJob.update({ where: { id: f.job.id }, data: { waitRunId: run.id,
    resumeState: { ...f.input.resumeState, actorContext: actor } as Prisma.InputJsonValue } })
  await f.complete(); await f.wake()
  const row = await f.prisma.kelpieJob.findUniqueOrThrow({ where: { id: f.job.id } })
  assert.equal(row.status, 'completed'); assert.equal(row.resumedRunId, null)
  assert.equal(await f.prisma.run.count({ where: { continuationOfRunId: run.id } }), 0)
})


for (const missing of ['proof', 'person_session'] as const) {
  dbTest(`a saved source missing its ${missing} keeps the terminal receipt without repair by a login`, async t => {
    const f = await fixture(t)
    await f.park()
    const state = structuredClone(f.input.resumeState)
    if (missing === 'proof') delete state.actorContext.actionContext.uoaIdentity!.assuranceCredentialId
    else state.actorContext.actionContext.agentCredentialId = randomUUID()
    await f.prisma.kelpieJob.update({ where: { id: f.job.id }, data: {
      resumeState: JSON.parse(JSON.stringify(state)) as Prisma.InputJsonValue } })
    await f.complete(); await f.wake()
    const row = await f.prisma.kelpieJob.findUniqueOrThrow({ where: { id: f.job.id } })
    assert.equal(row.status, 'completed'); assert.equal(row.resumedRunId, null)
  })
}
