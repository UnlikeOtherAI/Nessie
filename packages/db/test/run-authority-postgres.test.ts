import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Prisma, PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { captureRunAuthorityOrigin, readRunAuthorityOrigin } from '../src/run-authority.js'
import { enqueueRunExecution } from '../src/queue.js'
import { seedLiveness } from './run-liveness-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const setup = async (t: test.TestContext) => {
  const prisma = new PrismaClient()
  const seed = await seedLiveness(prisma)
  t.after(async () => { await seed.cleanup(); await prisma.$disconnect() })
  const thread = await prisma.thread.findUniqueOrThrow({ where: { id: seed.threadId }, include: { channel: true } })
  assert.ok(thread.channel.teamId)
  const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: randomUUID(), roles: ['owner'] },
    tenant: { organizationId: seed.organizationId, teamId: thread.channel.teamId }, actionContext: {
      requestId: 'first-enqueue', uoaIdentity: { subject: randomUUID(), organizationId: 'external-org',
        teamId: 'external-team', tokenVersion: 2, assuranceCredentialId: randomUUID() },
    } })
  return { prisma, seed, actor }
}

databaseTest('the first queue admission freezes authority and survives queue retention', async t => {
  const { prisma, seed, actor } = await setup(t)
  const run = await prisma.run.create({ data: { agentId: seed.agentId, threadId: seed.threadId, status: 'pending' } })
  const payload = { actorContext: actor, agentId: seed.agentId, runId: run.id, threadId: seed.threadId }
  const key = `run-origin-test:${run.id}`
  assert.equal(await enqueueRunExecution(prisma, payload, key), true)
  assert.equal(await enqueueRunExecution(prisma, payload, key), false)
  const original = await readRunAuthorityOrigin(prisma, { runId: run.id, organizationId: seed.organizationId })
  assert.equal(original?.actionContext.uoaIdentity?.assuranceCredentialId,
    actor.actionContext.uoaIdentity?.assuranceCredentialId)
  assert.equal(original?.actor.roles, undefined)
  assert.equal(await readRunAuthorityOrigin(prisma, { runId: run.id, organizationId: randomUUID() }), null)
  await prisma.queueJob.deleteMany({ where: { idempotencyKey: key } })
  assert.deepEqual(await readRunAuthorityOrigin(prisma, {
    runId: run.id, organizationId: seed.organizationId,
  }), original)
})

databaseTest('a later login cannot replace a captured proof or enqueue the same run as another source', async t => {
  const { prisma, seed, actor } = await setup(t)
  const run = await prisma.run.create({ data: { agentId: seed.agentId, threadId: seed.threadId, status: 'pending' } })
  await captureRunAuthorityOrigin(prisma, run.id, actor)
  const replacement = structuredClone(actor)
  replacement.actionContext.uoaIdentity!.assuranceCredentialId = randomUUID()
  await assert.rejects(captureRunAuthorityOrigin(prisma, run.id, replacement), /RUN_ORIGINAL_AUTHORITY_MISMATCH/)
  await assert.rejects(prisma.$executeRaw(Prisma.sql`UPDATE runs SET authorization_origin = '{}'::jsonb
    WHERE id = ${run.id}::uuid`), /immutable/)
  await assert.rejects(prisma.$executeRaw(Prisma.sql`UPDATE runs SET authority_capture_pending = true
    WHERE id = ${run.id}::uuid`), /immutable/)
})

databaseTest('legacy bound null remains null and cannot adopt a fresh sign-in', async t => {
  const { prisma, seed, actor } = await setup(t)
  await prisma.organization.update({ where: { id: seed.organizationId }, data: { externalOrgId: randomUUID() } })
  const run = await prisma.run.create({ data: { agentId: seed.agentId, threadId: seed.threadId,
    status: 'pending', authorityCapturePending: false } })
  await assert.rejects(captureRunAuthorityOrigin(prisma, run.id, actor), /RUN_ORIGINAL_AUTHORITY_REQUIRED/)
  await assert.rejects(prisma.$executeRaw(Prisma.sql`UPDATE runs SET authorization_origin = '{}'::jsonb
    WHERE id = ${run.id}::uuid`), /immutable/)
  assert.equal(await readRunAuthorityOrigin(prisma, { runId: run.id, organizationId: seed.organizationId }), null)
})

databaseTest('unbound historical runs remain usable without inventing a new identity source', async t => {
  const { prisma, seed, actor } = await setup(t)
  const run = await prisma.run.create({ data: { agentId: seed.agentId, threadId: seed.threadId,
    status: 'pending', authorityCapturePending: false } })
  await captureRunAuthorityOrigin(prisma, run.id, actor)
  assert.equal(await readRunAuthorityOrigin(prisma, { runId: run.id, organizationId: seed.organizationId }), null)
})

databaseTest('a wrong organization cannot poison a pending first capture', async t => {
  const { prisma, seed, actor } = await setup(t)
  const run = await prisma.run.create({ data: { agentId: seed.agentId, threadId: seed.threadId, status: 'pending' } })
  const wrong = structuredClone(actor)
  wrong.tenant.organizationId = randomUUID()
  await assert.rejects(captureRunAuthorityOrigin(prisma, run.id, wrong), /RUN_ORIGINAL_AUTHORITY_MISSING/)
  const pending = await prisma.run.findUniqueOrThrow({ where: { id: run.id } })
  assert.equal(pending.authorizationOrigin, null)
  assert.equal(pending.authorityCapturePending, true)
  await captureRunAuthorityOrigin(prisma, run.id, actor)
})
