import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { createUoaHumanAdmission, createUoaAssuranceResolver, encryptWithKeyRing,
  prepareActorHumanAuthority, toEncryptionKeyRing } from '@nessie/runtime'
import { enqueueRunExecution } from '@nessie/db'
import { seedAdmittedChat } from '../../db/test/chat-launch-fixture.js'
import { createKelpieJob, readKelpieJobRecord, recordKelpieEvent } from '@nessie/runtime/kelpie'
import { kelpieFixture } from '../../runtime/test/kelpie-fixture.js'
import { createKelpieResumeHook } from '../src/kelpie.js'

const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
  .export({ type: 'pkcs8', format: 'pem' }).toString()

export const kelpieResumeFixture = async (t: TestContext, makeHook = createKelpieResumeHook) => {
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
  const enqueueWaiter = async (runId: string, taskId: string, messageId: string,
    actorContext: typeof f.input.resumeState.actorContext) => f.prisma.$transaction(async tx => {
    const source = { actorContext, agentId: f.agent.id, channelId: f.thread.channelId,
      threadId: f.thread.id, messageId, principalUserId: f.user.id }
    await seedAdmittedChat(tx, { ...source, runId })
    await enqueueRunExecution(tx, RunExecuteJobPayloadSchema.parse({
      ...source, runId, taskId, interactive: true,
    }), `kelpie-fixture:${runId}`)
  })
  await enqueueWaiter(f.run.id, task.id, message.id, f.input.resumeState.actorContext)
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
  const hook = makeHook(f.prisma, { settings, humanAuthority: admission })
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
    await f.prisma.runCheckpoint.create({ data: {
      sources: { version: 1, links: [], investigationReceipts: [] },
      organizationId: f.org.id, agentId: f.agent.id,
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
  return { ...f, task, proofId, job, scope, hook, complete, park, wake, createSuccessorProof, enqueueWaiter,
    withdraw: () => { activeMember = false }, setAvailable: (value: boolean) => { available = value } }
}
