import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Prisma, PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, type RunExecuteJobPayload, parseProjectId, parseTeamId } from '@nessie/schemas'
import { captureRunAuthorityOrigin, readRunAuthorityOrigin, validateRunExecutionOrigin } from '../src/run-authority.js'
import { recordRunAdmission } from '../src/independent-run-admission.js'
import { enqueueRunExecution } from '../src/queue.js'
import { resolveChannelOwningTeamId } from '../src/team-scope.js'
import { seedExplicitStartDelivery } from './explicit-start-fixture.js'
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
  await recordRunAdmission(prisma, run.id, true)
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
  const uncaptured = await prisma.run.create({ data: { agentId: seed.agentId, threadId: seed.threadId, status: 'pending' } })
  await assert.rejects(validateRunExecutionOrigin(prisma, uncaptured.id, actor), /RUN_ORIGINAL_AUTHORITY_REQUIRED/)
  const unchanged = await prisma.run.findUniqueOrThrow({ where: { id: uncaptured.id } })
  assert.equal(unchanged.authorizationOrigin, null, 'readmission cannot capture missing historical human proof')
  assert.equal(unchanged.authorityCapturePending, true)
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

databaseTest('execution and billing follow the conversation project while original authority stays pinned', async t => {
  const { prisma, seed, actor } = await setup(t)
  const thread = await prisma.thread.findUniqueOrThrow({ where: { id: seed.threadId }, include: { channel: true } })
  const teamId = thread.channel.teamId!
  const identity = actor.actionContext.uoaIdentity!
  identity.organizationId = randomUUID()
  await prisma.organization.update({ where: { id: seed.organizationId }, data: { externalOrgId: identity.organizationId } })
  const user = await prisma.user.create({ data: {
    id: actor.actor.actorId, email: `${actor.actor.actorId}@example.test`, displayName: 'Scope owner', uoaSub: identity.subject,
  } })
  t.after(async () => {
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })
  const start = (kind: string, subjectId: string) => seedExplicitStartDelivery(prisma, {
    agentId: seed.agentId, userId: user.id, organizationId: seed.organizationId, teamId,
    uoaSubject: identity.subject, kind, subjectId,
  })
  await prisma.team.update({ where: { id: teamId }, data: {
    externalOrgId: actor.actionContext.uoaIdentity!.organizationId,
    externalTeamId: actor.actionContext.uoaIdentity!.teamId,
  } })
  const projects = await Promise.all(['Session', 'Agent'].map(name => prisma.project.create({
    data: { name, organizationId: seed.organizationId },
  })))
  await prisma.agent.update({ where: { id: seed.agentId }, data: { projectId: projects[1]!.id } })
  const source = { ...actor, tenant: { ...actor.tenant, projectId: parseProjectId(projects[0]!.id) } }
  const originalAuthority = await captureRunAuthorityOrigin(prisma,
    (await prisma.run.create({ data: { agentId: seed.agentId, threadId: seed.threadId, status: 'failed' } })).id, source)
  assert.equal(originalAuthority.tenant.projectId, thread.channel.projectId)
  assert.equal(source.tenant.projectId, projects[0]!.id, 'the source actor is never mutated')

  for (const projectId of [thread.channel.projectId, null]) {
    await prisma.channel.update({ where: { id: thread.channel.id }, data: {
      projectId, systemChannelType: projectId === null ? 'client_channel' : null,
    } })
    const failed = await prisma.run.create({ data: {
      agentId: seed.agentId, threadId: seed.threadId, status: 'failed',
      ...await start('fixture_start', seed.threadId),
    } })
    await recordRunAdmission(prisma, failed.id, true)
    await enqueueRunExecution(prisma, { actorContext: source, agentId: seed.agentId,
      runId: failed.id, threadId: seed.threadId }, `run-project-scope:${failed.id}`)
    const root = await prisma.runBillingOrigin.findUniqueOrThrow({ where: { runId: failed.id } })
    for (const capped of [false, true]) {
      const run = await prisma.run.create({ data: {
        agentId: seed.agentId, threadId: seed.threadId, restartOfRunId: failed.id, status: 'pending',
        ...await start('run_restart', failed.id),
      } })
      const key = `run-project-scope:${run.id}`
      const payload: RunExecuteJobPayload = { actorContext: source, agentId: seed.agentId,
        runId: run.id, threadId: seed.threadId,
        ...(capped ? { creditBudgetIntent: { limitCredits: '1' }, creditBudgetAuthorizerContext: source } : {}) }
      assert.equal(await enqueueRunExecution(prisma, payload, key), true)
      const job = await prisma.queueJob.findUniqueOrThrow({ where: { idempotencyKey: key } })
      const queued = job.payload as unknown as RunExecuteJobPayload
      const origin = await prisma.runBillingOrigin.findUniqueOrThrow({ where: { runId: run.id } })
      assert.equal(queued.actorContext.tenant.projectId ?? null, projectId)
      assert.equal(origin.projectId, projectId)
      assert.equal(origin.budgetRunId, root.runId, 'a restart retains its original budget root')
      assert.equal(root.projectId, projectId)
      assert.equal(root.ownerSubject, origin.ownerSubject)
      assert.deepEqual(await prisma.runBillingOrigin.findUniqueOrThrow({ where: { runId: failed.id } }), root)
      assert.equal(origin.ownerSubject, source.actionContext.uoaIdentity!.subject)
      assert.deepEqual(queued.actorContext.actor, source.actor)
      assert.deepEqual(queued.actorContext.actionContext, source.actionContext)
      assert.equal(queued.actorContext.tenant.teamId, source.tenant.teamId)
      assert.equal(source.tenant.projectId, projects[0]!.id)
      assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: failed.id } })).status, 'failed')
      // A cap is advice: the run is claimable at once and nothing prepares it.
      assert.equal(job.status, 'pending')
      assert.equal(queued.creditBudgetIntent?.limitCredits, capped ? '1' : undefined)
      assert.equal(await prisma.queueJob.count({
        where: { idempotencyKey: `run-credit-budget:${run.id}` },
      }), 0)
    }
  }
})


databaseTest('a first admission cannot capture another team, agent or thread as its execution scope', async t => {
  const { prisma, seed, actor } = await setup(t)
  for (const mismatch of ['organization', 'team', 'conflicting-team', 'agent', 'thread'] as const) {
    const run = await prisma.run.create({ data: { agentId: seed.agentId, threadId: seed.threadId, status: 'pending' } })
    const source = structuredClone(actor)
    if (mismatch === 'organization') source.tenant.organizationId = randomUUID()
    if (mismatch === 'team') source.tenant.teamId = randomUUID()
    if (mismatch === 'conflicting-team') source.actionContext.teamId = randomUUID()
    await recordRunAdmission(prisma, run.id, true)
    const key = `refused-run-scope:${run.id}`
    await assert.rejects(enqueueRunExecution(prisma, {
      actorContext: source, runId: run.id,
      agentId: mismatch === 'agent' ? randomUUID() : seed.agentId,
      threadId: mismatch === 'thread' ? randomUUID() : seed.threadId,
    }, key), mismatch === 'agent' || mismatch === 'thread'
      ? /INDEPENDENT_RUN_ADMISSION_REQUIRED/ : /RUN_(ORIGINAL_AUTHORITY_MISSING|EXECUTION_SCOPE_MISMATCH)/)
    const retained = await prisma.run.findUniqueOrThrow({ where: { id: run.id } })
    assert.equal(retained.authorizationOrigin, null, mismatch)
    assert.equal(retained.authorityCapturePending, true, mismatch)
    assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: key } }), 0, mismatch)
    assert.equal(await prisma.runBillingOrigin.count({ where: { runId: run.id } }), 0, mismatch)
    assert.equal(await enqueueRunExecution(prisma, {
      actorContext: actor, runId: run.id, agentId: seed.agentId, threadId: seed.threadId,
    }, key), true, 'a rejected first admission cannot poison later legitimate work')
  }
})


for (const shape of ['explicit owner', 'legacy anchor', 'legacy anchor tie'] as const) {
  databaseTest(`home admission uses the canonical ${shape}, refusing hidden placement and sibling teams`, async t => {
    const { prisma, seed, actor } = await setup(t)
    const channel = await prisma.channel.findFirstOrThrow({ where: { threads: { some: { id: seed.threadId } } } })
    const teamId = actor.tenant.teamId!
    const home = await prisma.project.create({ data: {
      name: 'Channel root', channelRoot: true, organizationId: seed.organizationId,
      ...(shape === 'explicit owner' ? { teamId } : {}),
    } })
    const hidden = await prisma.team.create({ data: {
      name: 'Hidden home placement', projectId: home.id, systemManaged: true,
      createdAt: new Date('1999-01-01T00:00:00Z'),
    } })
    const sibling = await prisma.team.create({ data: {
      name: 'Another team', projectId: home.id,
      createdAt: new Date(shape === 'explicit owner' ? '2000-01-01T00:00:00Z'
        : shape === 'legacy anchor tie' ? '2001-01-01T00:00:00Z' : '2002-01-01T00:00:00Z'),
    } })
    try {
      await prisma.team.update({ where: { id: teamId }, data: {
        projectId: home.id, createdAt: new Date('2001-01-01T00:00:00Z'),
      } })
      await prisma.channel.update({ where: { id: channel.id }, data: {
        projectId: home.id, teamId: hidden.id, systemChannelType: 'system_agent',
      } })
      const owningTeamId = await resolveChannelOwningTeamId(prisma, {
        channelId: channel.id, organizationId: seed.organizationId,
      })
      assert.equal(owningTeamId, shape === 'legacy anchor tie' ? [teamId, sibling.id].sort()[0] : teamId)
      const run = await prisma.run.create({ data: {
        agentId: seed.agentId, threadId: seed.threadId, status: 'pending',
      } })
      await recordRunAdmission(prisma, run.id, true)
      const key = `home-team-scope:${run.id}`
      for (const refusedTeam of [hidden.id, owningTeamId === teamId ? sibling.id : teamId]) {
        await assert.rejects(enqueueRunExecution(prisma, {
          actorContext: { ...actor, tenant: { ...actor.tenant, teamId: parseTeamId(refusedTeam) } },
          agentId: seed.agentId, threadId: seed.threadId, runId: run.id,
        }, key), /RUN_EXECUTION_SCOPE_MISMATCH/)
        const retained = await prisma.run.findUniqueOrThrow({ where: { id: run.id } })
        assert.equal(retained.authorizationOrigin, null)
        assert.equal(retained.authorityCapturePending, true)
        assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: key } }), 0)
        assert.equal(await prisma.runBillingOrigin.count({ where: { runId: run.id } }), 0)
      }
      assert.ok(owningTeamId)
      const selected = { ...actor, tenant: { ...actor.tenant, teamId: parseTeamId(owningTeamId) } }
      assert.equal(await enqueueRunExecution(prisma, {
        actorContext: selected, agentId: seed.agentId, threadId: seed.threadId, runId: run.id,
      }, key), true)
      const queued = (await prisma.queueJob.findUniqueOrThrow({ where: { idempotencyKey: key } }))
        .payload as unknown as RunExecuteJobPayload
      assert.equal(queued.actorContext.tenant.teamId, owningTeamId)
      assert.equal(queued.actorContext.tenant.projectId, home.id)
      assert.deepEqual(queued.actorContext.actor, actor.actor)
      assert.deepEqual(queued.actorContext.actionContext, actor.actionContext)
    } finally {
      await prisma.channel.update({ where: { id: channel.id }, data: {
        projectId: channel.projectId, teamId: channel.teamId, systemChannelType: channel.systemChannelType,
      } })
      await prisma.team.update({ where: { id: teamId }, data: { projectId: channel.projectId! } })
      await prisma.project.delete({ where: { id: home.id } })
    }
  })
}
