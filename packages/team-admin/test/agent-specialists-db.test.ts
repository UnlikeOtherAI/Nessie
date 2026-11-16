import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { assertAgentSpecialistInvocation } from '../src/agent-specialist-access.js'
import { cancelAgentDelegations } from '../src/agent-delegation-cancel.js'
import { loadAgentSpecialistGraph, listAgentSpecialistCandidates } from '../src/agent-specialist-graph.js'
import { canReadTemporaryDelegationRun } from '../src/agent-specialist-jobs.js'
import { removeAgentSpecialist, upsertAgentSpecialist } from '../src/agent-specialists.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const seed = async (prisma: PrismaClient) => {
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `Specialists ${suffix}` } })
  const alice = await prisma.user.create({ data: { email: `specialist-alice-${suffix}@test.local`, displayName: 'Alice' } })
  const bob = await prisma.user.create({ data: { email: `specialist-bob-${suffix}@test.local`, displayName: 'Bob' } })
  await prisma.organizationMember.createMany({ data: [alice, bob].map(({ id: userId }) => ({
    organizationId: organization.id, userId, role: 'member' as const,
  })) })
  const project = await prisma.project.create({ data: { name: 'Explicit project', organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: 'Team', projectId: project.id } })
  const channel = await prisma.channel.create({ data: {
    organizationId: organization.id, projectId: project.id, teamId: team.id,
    slug: `specialists-${suffix}`, label: 'Work', visibility: 'public',
  } })
  const actor = (userId = alice.id) => AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: userId, roles: ['member'] },
    tenant: { organizationId: organization.id, teamId: team.id }, actionContext: { requestId: randomUUID() },
  })
  const agent = async (name: string, extra: { ownerUserId?: string; visibility?: 'private' | 'team'; parentAgentId?: string } = {}) =>
    prisma.agent.create({ data: { name, organizationId: organization.id, ownerUserId: alice.id, teamId: team.id, visibility: 'private', ...extra } })
  const cto = await agent('CTO')
  const librarian = await agent('Librarian')
  const manager = await agent('Project manager')
  const reviewer = await agent('Reviewer')
  return { organization, alice, bob, project, team, channel, actor, agent, cto, librarian, manager, reviewer }
}
type Fixture = Awaited<ReturnType<typeof seed>>
const withDb = async (run: (prisma: PrismaClient, fixture: Fixture) => Promise<void>) => {
  // This package runs files in one process; the UOA suite configures its own
  // deployment at import time. These local-identity fixtures restore that state.
  const uoa = { config: process.env.UOA_CONFIG_URL, domain: process.env.UOA_DOMAIN }
  delete process.env.UOA_CONFIG_URL
  delete process.env.UOA_DOMAIN
  const prisma = new PrismaClient()
  const fixture = await seed(prisma)
  try { await run(prisma, fixture) } finally {
    await prisma.organization.delete({ where: { id: fixture.organization.id } })
    await prisma.user.deleteMany({ where: { id: { in: [fixture.alice.id, fixture.bob.id] } } })
    await prisma.$disconnect()
    if (uoa.config !== undefined) process.env.UOA_CONFIG_URL = uoa.config
    if (uoa.domain !== undefined) process.env.UOA_DOMAIN = uoa.domain
  }
}
const configured = { purpose: 'Search the assigned documentation and return cited findings.', enabled: true }

dbTest('specialist structure persists nested/shared agents and its saved revision', async () => {
  await withDb(async (prisma, f) => {
    await upsertAgentSpecialist(prisma, f.actor(), f.cto.id, f.librarian.id, configured)
    await upsertAgentSpecialist(prisma, f.actor(), f.cto.id, f.manager.id, { ...configured, purpose: 'Structure the project.' })
    await upsertAgentSpecialist(prisma, f.actor(), f.manager.id, f.reviewer.id, { ...configured, purpose: 'Review the plan.' })
    const graph = await upsertAgentSpecialist(prisma, f.actor(), f.manager.id, f.librarian.id, configured)
    assert.equal(graph.nodes.length, 4)
    assert.equal(graph.edges.filter((edge) => edge.specialistAgentId === f.librarian.id).length, 2)
    const incoming = await loadAgentSpecialistGraph(prisma, f.actor(), f.librarian.id)
    assert.equal(incoming.nodes.length, 4, 'opening a specialist includes its coordinators')
    const ambientProject = await prisma.project.create({
      data: { name: 'Unrelated current project', organizationId: f.organization.id },
    })
    const anotherContext = f.actor()
    anotherContext.tenant.projectId = ambientProject.id as typeof anotherContext.tenant.projectId
    const acrossProjects = await loadAgentSpecialistGraph(prisma, anotherContext, f.cto.id)
    assert.equal(acrossProjects.nodes.length, 4, 'a session project is not a specialist entitlement filter')
    assert.equal((await prisma.agent.findUniqueOrThrow({ where: { id: f.librarian.id } })).parentAgentId, null)
    const saved = await loadAgentSpecialistGraph(prisma, f.actor(), f.manager.id)
    assert.equal(saved.revision, graph.revision)
    await prisma.agent.update({ where: { id: f.librarian.id }, data: { name: 'New name' } })
    const historical = await loadAgentSpecialistGraph(prisma, f.actor(), f.manager.id, { revision: graph.revision })
    assert.equal(historical.nodes.find((node) => node.agentId === f.librarian.id)?.name, 'Librarian')
    const current = await loadAgentSpecialistGraph(prisma, f.actor(), f.manager.id)
    assert.notEqual(current.revision, saved.revision)
    assert.equal(await prisma.auditLog.count({ where: { organizationId: f.organization.id, action: 'agent.specialist_configured' } }), 4)
  })
})

dbTest('concurrent loads of one unsaved graph share one revision', async () => {
  await withDb(async (prisma, f) => {
    await upsertAgentSpecialist(prisma, f.actor(), f.cto.id, f.librarian.id, configured)
    await upsertAgentSpecialist(prisma, f.actor(), f.cto.id, f.manager.id, configured)
    // A rename changes the content hash, so no caller finds a saved row first.
    await prisma.agent.update({ where: { id: f.librarian.id }, data: { name: 'Renamed librarian' } })
    const before = await prisma.agentSpecialistGraphRevision.findMany({ where: { rootAgentId: f.cto.id } })
    const graphs = await Promise.all(Array.from({ length: 16 }, () =>
      loadAgentSpecialistGraph(prisma, f.actor(), f.cto.id)))
    const revisions = new Set(graphs.map((graph) => graph.revision))
    assert.equal(revisions.size, 1, 'every concurrent caller gets the same revision')
    const added = await prisma.agentSpecialistGraphRevision.findMany({
      where: { rootAgentId: f.cto.id, id: { notIn: before.map((row) => row.id) } },
    })
    assert.deepEqual(added.map((row) => row.id), [...revisions], 'the race stores exactly one revision')
  })
})

dbTest('readability alone cannot enlist a specialist, including cross-organization and temporary rows', async () => {
  await withDb(async (prisma, f) => {
    const colleague = await f.agent('Bob’s colleague', { ownerUserId: f.bob.id, visibility: 'team' })
    await prisma.agentBinding.create({ data: { agentId: colleague.id, channelId: f.channel.id } })
    const candidates = await listAgentSpecialistCandidates(prisma, f.actor(), f.cto.id)
    assert.equal(candidates.agents.some((node) => node.agentId === colleague.id), false)
    await assert.rejects(upsertAgentSpecialist(prisma, f.actor(), f.cto.id, colleague.id, configured), { code: 'SPECIALIST_ENLISTMENT_DENIED' })
    const temporary = await f.agent('Temporary worker', { parentAgentId: f.cto.id })
    await assert.rejects(upsertAgentSpecialist(prisma, f.actor(), f.cto.id, temporary.id, configured), { code: 'AGENT_NOT_FOUND' })
    const other = await prisma.organization.create({ data: { name: 'Other organization' } })
    try {
      const target = await prisma.agent.create({ data: { name: 'Outside', organizationId: other.id } })
      await assert.rejects(upsertAgentSpecialist(prisma, f.actor(), f.cto.id, target.id, configured), { code: 'AGENT_NOT_FOUND' })
    } finally { await prisma.organization.delete({ where: { id: other.id } }) }
  })
})

dbTest('a saved graph never leaks a newly hidden or private specialist through labels or ids', async () => {
  await withDb(async (prisma, f) => {
    const shared = await f.agent('Shared coordinator', { visibility: 'team' })
    await prisma.agentBinding.create({ data: { agentId: shared.id, channelId: f.channel.id } })
    const leaf = await f.agent('Shared leaf', { visibility: 'team' })
    await prisma.agentBinding.create({ data: { agentId: leaf.id, channelId: f.channel.id } })
    await upsertAgentSpecialist(prisma, f.actor(), f.librarian.id, leaf.id, configured)
    const saved = await upsertAgentSpecialist(prisma, f.actor(), shared.id, f.librarian.id, configured)
    const seenByBob = await loadAgentSpecialistGraph(prisma, f.actor(f.bob.id), shared.id, { revision: saved.revision })
    assert.deepEqual(seenByBob.nodes.map((node) => node.agentId), [shared.id])
    assert.equal(JSON.stringify(seenByBob).includes(f.librarian.id), false)
    assert.equal(JSON.stringify(seenByBob).includes('Librarian'), false)
    await prisma.agent.update({ where: { id: f.librarian.id }, data: { deletedAt: new Date() } })
    const afterDelete = await loadAgentSpecialistGraph(prisma, f.actor(), shared.id, { revision: saved.revision })
    assert.equal(afterDelete.nodes.length, 1)
    assert.equal(afterDelete.edges.length, 0)
  })
})

dbTest('concurrent opposite edges cannot create a cycle', async () => {
  await withDb(async (prisma, f) => {
    const results = await Promise.allSettled([
      upsertAgentSpecialist(prisma, f.actor(), f.cto.id, f.manager.id, configured),
      upsertAgentSpecialist(prisma, f.actor(), f.manager.id, f.cto.id, configured),
    ])
    assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1)
    assert.equal(results.filter((result) => result.status === 'rejected').length, 1)
    assert.equal(await prisma.agentSpecialist.count({ where: { organizationId: f.organization.id } }), 1)
  })
})

dbTest('dispatch rechecks revocation, ownership and the enlisting person’s live membership', async () => {
  await withDb(async (prisma, f) => {
    await upsertAgentSpecialist(prisma, f.actor(), f.cto.id, f.librarian.id, configured)
    const input = {
      actorContext: f.actor(), coordinatorAgentId: f.cto.id, specialistAgentId: f.librarian.id,
    }
    assert.equal((await assertAgentSpecialistInvocation(prisma, input)).target.id, f.librarian.id)
    await upsertAgentSpecialist(prisma, f.actor(), f.cto.id, f.librarian.id, { ...configured, enabled: false })
    await assert.rejects(assertAgentSpecialistInvocation(prisma, input), { code: 'SPECIALIST_UNAVAILABLE' })
    await upsertAgentSpecialist(prisma, f.actor(), f.cto.id, f.librarian.id, configured)
    await prisma.organizationMember.update({
      where: { organizationId_userId: { organizationId: f.organization.id, userId: f.alice.id } },
      data: { deactivatedAt: new Date() },
    })
    await assert.rejects(assertAgentSpecialistInvocation(prisma, input), { code: 'SPECIALIST_ACCESS_DENIED' })
    assert.equal(await canReadTemporaryDelegationRun(prisma, f.actor(), f.librarian.id, randomUUID()), false)
  })
})

dbTest('removing a relationship cancels its active specialist and nested temporary worker only', async () => {
  await withDb(async (prisma, f) => {
    await upsertAgentSpecialist(prisma, f.actor(), f.cto.id, f.librarian.id, configured)
    const relationship = await prisma.agentSpecialist.findUniqueOrThrow({
      where: {
        coordinatorAgentId_specialistAgentId: { coordinatorAgentId: f.cto.id, specialistAgentId: f.librarian.id },
      },
    })
    const thread = await prisma.thread.create({ data: { channelId: f.channel.id } })
    const root = await prisma.run.create({
      data: { agentId: f.cto.id, threadId: thread.id, status: 'completed' },
    })
    const child = await prisma.run.create({
      data: { agentId: f.librarian.id, threadId: thread.id, status: 'running' },
    })
    const ordinary = await prisma.run.create({
      data: { agentId: f.reviewer.id, threadId: thread.id, status: 'running' },
    })
    const temporary = await f.agent('Temporary researcher', { parentAgentId: f.librarian.id })
    const leaf = await prisma.run.create({ data: { agentId: temporary.id, threadId: thread.id, status: 'pending' } })
    const assignment = await prisma.agentDelegation.create({ data: {
      organizationId: f.organization.id, rootRunId: root.id, parentRunId: root.id,
      coordinatorAgentId: f.cto.id, targetAgentId: f.librarian.id, targetRunId: child.id,
      requestingUserId: f.alice.id, relationshipId: relationship.id, kind: 'specialist', status: 'working',
      correlationKey: randomUUID(), depth: 1, brief: 'Investigate', actorContext: f.actor(), returnThreadId: thread.id,
    } })
    await prisma.run.update({
      where: { id: child.id }, data: { delegationRootRunId: root.id, delegationInvocationId: assignment.id },
    })
    const branch = await prisma.agentDelegation.create({ data: {
      organizationId: f.organization.id, rootRunId: root.id, parentRunId: child.id,
      coordinatorAgentId: f.librarian.id, targetAgentId: temporary.id, targetRunId: leaf.id,
      requestingUserId: f.alice.id, kind: 'temporary', status: 'queued',
      correlationKey: randomUUID(), depth: 2, brief: 'Read architecture', actorContext: f.actor(), returnThreadId: thread.id,
    } })
    await prisma.run.update({
      where: { id: leaf.id }, data: { delegationRootRunId: root.id, delegationInvocationId: branch.id },
    })
    const defaultGraph = await loadAgentSpecialistGraph(prisma, f.actor(), f.cto.id)
    assert.equal(defaultGraph.nodes.some((node) => node.temporary), false)
    const jobGraph = await loadAgentSpecialistGraph(prisma, f.actor(), f.cto.id, { rootRunId: root.id })
    assert.equal(jobGraph.nodes.find((node) => node.agentId === temporary.id)?.temporary, true)
    assert.equal(jobGraph.edges.find((edge) => edge.specialistAgentId === temporary.id)?.temporary, true)
    assert.equal(await canReadTemporaryDelegationRun(prisma, f.actor(), temporary.id, leaf.id), true)
    assert.equal(await canReadTemporaryDelegationRun(prisma, f.actor(f.bob.id), temporary.id, leaf.id), false)
    assert.equal(await canReadTemporaryDelegationRun(prisma, f.actor(), temporary.id, ordinary.id), false)
    await prisma.runBasisScope.create({ data: {
      runId: child.id, organizationId: f.organization.id, scopeType: 'user', scopeId: f.bob.id,
    } })
    assert.equal(await canReadTemporaryDelegationRun(prisma, f.actor(), temporary.id, leaf.id), false,
      'the parent brief remains a disclosure boundary for temporary-run details')
    await prisma.runBasisScope.deleteMany({ where: { runId: child.id } })
    await removeAgentSpecialist(prisma, f.actor(), f.cto.id, f.librarian.id)
    assert.equal((await prisma.agentDelegation.findUniqueOrThrow({ where: { id: assignment.id } })).status, 'cancelled')
    assert.equal((await prisma.agentDelegation.findUniqueOrThrow({ where: { id: branch.id } })).status, 'cancelled')
    assert.ok((await prisma.run.findUniqueOrThrow({ where: { id: child.id } })).cancelRequestedAt)
    assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: leaf.id } })).status, 'cancelled')
    assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: ordinary.id } })).cancelRequestedAt, null)
    const stopped = await prisma.$transaction((tx) => cancelAgentDelegations(tx, {
      organizationId: f.organization.id, runId: root.id, cancelledByUserId: f.alice.id,
    }))
    assert.ok(stopped.runIds.includes(root.id), 'a completed coordinator still cancels its job')
    assert.ok((await prisma.run.findUniqueOrThrow({ where: { id: root.id } })).cancelRequestedAt)
  })
})

dbTest('a target ownership change revokes enlistment and its new owner can remove the incoming edge', async () => {
  await withDb(async (prisma, f) => {
    const target = await f.agent('Shared researcher', { visibility: 'team' })
    await prisma.agentBinding.create({ data: { agentId: target.id, channelId: f.channel.id } })
    await upsertAgentSpecialist(prisma, f.actor(), f.cto.id, target.id, configured)
    await prisma.agent.update({ where: { id: target.id }, data: { ownerUserId: f.bob.id } })
    await assert.rejects(assertAgentSpecialistInvocation(prisma, {
      actorContext: f.actor(), coordinatorAgentId: f.cto.id, specialistAgentId: target.id,
    }), { code: 'SPECIALIST_ENLISTMENT_REVOKED' })
    const graph = await removeAgentSpecialist(prisma, f.actor(f.bob.id), f.cto.id, target.id)
    assert.equal(graph.rootAgentId, target.id, 'the new owner need not learn the inaccessible coordinator')
    assert.equal(JSON.stringify(graph).includes(f.cto.id), false)
    await assert.rejects(upsertAgentSpecialist(prisma, f.actor(), f.cto.id, target.id, configured), {
      code: 'SPECIALIST_ENLISTMENT_DENIED',
    })
  })
})

dbTest('job assignments retain repeated calls and queued work, with final coordinator continuation still active', async () => {
  await withDb(async (prisma, f) => {
    await upsertAgentSpecialist(prisma, f.actor(), f.cto.id, f.librarian.id, configured)
    const thread = await prisma.thread.create({ data: { channelId: f.channel.id } })
    const root = await prisma.run.create({ data: { agentId: f.cto.id, threadId: thread.id, status: 'completed' } })
    const calls: Array<{ invocationId: string; runId: string | null }> = []
    for (const status of ['completed', 'completed', 'queued']) {
      const run = status === 'queued' ? null : await prisma.run.create({
        data: { agentId: f.librarian.id, threadId: thread.id, status: 'completed', delegationRootRunId: root.id },
      })
      const invocation = await prisma.agentDelegation.create({ data: {
        organizationId: f.organization.id, rootRunId: root.id, parentRunId: root.id,
        coordinatorAgentId: f.cto.id, targetAgentId: f.librarian.id, targetRunId: run?.id,
        requestingUserId: f.alice.id, kind: 'specialist', status, correlationKey: randomUUID(), depth: 1,
        brief: 'A separate assignment', actorContext: f.actor(), returnThreadId: thread.id,
      } })
      calls.push({ invocationId: invocation.id, runId: run?.id ?? null })
    }
    let statusReads = 0
    const counted = prisma.$extends({ query: {
      run: { findFirst: ({ args, query }) => {
        if (args.select?.status && Object.keys(args.select).length === 1) statusReads++
        return query(args)
      } },
      agentDelegation: { findFirst: ({ args, query }) => {
        if (typeof args.where?.rootRunId === 'string' && args.where.status && args.select?.id) statusReads++
        return query(args)
      } },
    } }) as unknown as PrismaClient
    const graph = await loadAgentSpecialistGraph(counted, f.actor(), f.cto.id, { rootRunId: root.id })
    assert.equal(statusReads, 0, 'job statuses are batched rather than queried per job')
    assert.equal(graph.nodes.filter((node) => node.agentId === f.librarian.id).length, 1)
    assert.deepEqual(graph.assignments.map(({ invocationId, runId }) => ({ invocationId, runId })), calls)
    await prisma.agentDelegation.updateMany({ where: { rootRunId: root.id }, data: { status: 'completed' } })
    const continuation = await prisma.run.create({ data: {
      agentId: f.cto.id, threadId: thread.id, status: 'pending', delegationRootRunId: root.id,
    } })
    const synthesizing = await loadAgentSpecialistGraph(prisma, f.actor(), f.cto.id)
    assert.equal(synthesizing.jobs.find((job) => job.rootRunId === root.id)?.status, 'pending')
    await prisma.$transaction((tx) => cancelAgentDelegations(tx, {
      organizationId: f.organization.id, runId: root.id, cancelledByUserId: f.alice.id,
    }))
    assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: continuation.id } })).status, 'cancelled')
    const stopped = await loadAgentSpecialistGraph(prisma, f.actor(), f.cto.id)
    assert.equal(stopped.jobs.find((job) => job.rootRunId === root.id)?.status, 'cancelled')
    await removeAgentSpecialist(prisma, f.actor(), f.cto.id, f.librarian.id)
    const historical = await loadAgentSpecialistGraph(prisma, f.actor(), f.librarian.id, { rootRunId: root.id })
    assert.equal(historical.nodes.some((node) => node.agentId === f.cto.id), true)
    assert.deepEqual(historical.assignments.map(({ invocationId, runId }) => ({ invocationId, runId })), calls)
  })
})

dbTest('a singleton specialist graph reads only connected IDs even in a large team', async () => {
  await withDb(async (prisma, f) => {
    await prisma.agent.createMany({ data: Array.from({ length: 300 }, (_, index) => ({
      name: `Unrelated ${index}`, organizationId: f.organization.id, teamId: f.team.id,
      ownerUserId: f.alice.id, visibility: 'private' as const,
    })) })
    const reads: unknown[] = []
    const counted = prisma.$extends({ query: { agent: { findMany: ({ args, query }) => {
      reads.push(args); return query(args)
    } } } }) as unknown as PrismaClient
    const graph = await loadAgentSpecialistGraph(counted, f.actor(), f.cto.id)
    assert.deepEqual(graph.nodes.map(node => node.agentId), [f.cto.id])
    assert.equal(reads.length, 2, 'two bounded node reads, independent of team size')
    for (const read of reads) {
      const input = read as { where?: { id?: { in?: string[] } } }
      assert.deepEqual(input.where?.id?.in, [f.cto.id], 'no full-team agent catalogue')
    }
  })
})
