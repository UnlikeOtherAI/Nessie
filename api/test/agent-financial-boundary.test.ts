import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import Fastify from 'fastify'
import { Prisma, PrismaClient } from '@prisma/client'
import { isAgentAccessibleToActor } from '@nessie/runtime'
import {
  parseOrganizationId,
  parseProjectId,
  parseTeamId,
  type AuthorizedActionContext,
} from '@nessie/schemas'

import { registerAgentRoutes } from '../src/routes/agents.js'
import { resumeSuspendedRun } from '../src/services/run-resume-core.js'
import { restartRun } from '../src/services/runs.js'

/**
 * Making an agent drafts only, and the doors that must not undo it
 * (docs/standards/financial-boundary.md → "Who writes it"), against a real
 * database through the real routes: `PUT /api/agents/:agentId/financial-
 * boundary` turns it on, idempotently, for whoever may edit the agent; asking
 * it for `none` is `409 FINANCIAL_BOUNDARY_PERMANENT`; the generic agent update
 * refuses the key outright; and the API's two run creators that resume or
 * replay a run — a continuation and a restart — keep the run's boundary.
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip

type Seed = {
  channelId: string
  memberId: string
  organizationId: string
  ownerId: string
  privateAgentId: string
  projectId: string
  systemAgentId: string
  teamAgentId: string
  teamId: string
  threadId: string
  strangerId: string
}

const seed = async (prisma: PrismaClient, t: { after: (fn: () => Promise<void>) => void }): Promise<Seed> => {
  const suffix = randomUUID()
  const users = await Promise.all(['Owner', 'Member', 'Stranger'].map((name) => prisma.user.create({
    data: { displayName: name, email: `financial-boundary-api-${name}-${suffix}@example.test` },
  })))
  const [owner, member, stranger] = users as [typeof users[0], typeof users[0], typeof users[0]]
  const organization = await prisma.organization.create({ data: { name: `financial-boundary-api-${suffix}` } })
  t.after(async () => {
    await prisma.$executeRaw(Prisma.sql`
      DELETE FROM queue_jobs WHERE payload->'actorContext'->'tenant'->>'organizationId' = ${organization.id}`)
    await prisma.agent.deleteMany({ where: { organizationId: organization.id } })
    await prisma.organization.deleteMany({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: { in: users.map((user) => user.id) } } })
  })
  await prisma.organizationMember.createMany({ data: [
    { organizationId: organization.id, role: 'owner', userId: owner.id },
    { organizationId: organization.id, role: 'member', userId: member.id },
    { organizationId: organization.id, role: 'member', userId: stranger.id },
  ] })
  const project = await prisma.project.create({ data: { name: `p-${suffix}`, organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: `t-${suffix}`, projectId: project.id } })
  await prisma.teamMember.createMany({ data: users.map((user) => ({ teamId: team.id, userId: user.id })) })
  const channel = await prisma.channel.create({ data: {
    label: 'finance', organizationId: organization.id, projectId: project.id, slug: `finance-${suffix}`,
    teamId: team.id, visibility: 'public',
  } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const teamAgent = await prisma.agent.create({ data: {
    name: 'Payables', organizationId: organization.id, ownerUserId: owner.id, teamId: team.id,
  } })
  await prisma.agentBinding.create({ data: { agentId: teamAgent.id, channelId: channel.id } })
  const privateAgent = await prisma.agent.create({ data: {
    name: 'Stranger\'s own', organizationId: organization.id, ownerUserId: stranger.id, teamId: team.id,
    visibility: 'private',
  } })
  const systemAgent = await prisma.agent.create({ data: {
    name: 'Built in', organizationId: organization.id, systemManaged: true,
  } })
  return {
    channelId: channel.id, memberId: member.id, organizationId: organization.id, ownerId: owner.id,
    privateAgentId: privateAgent.id, projectId: project.id, strangerId: stranger.id, systemAgentId: systemAgent.id,
    teamAgentId: teamAgent.id, teamId: team.id, threadId: thread.id,
  }
}

const actorFor = (s: Seed, userId: string, role: string): AuthorizedActionContext => ({
  actor: { actorId: userId, actorType: 'user', roles: [role] },
  actionContext: { requestId: `req-${randomUUID()}`, teamId: parseTeamId(s.teamId) },
  tenant: {
    organizationId: parseOrganizationId(s.organizationId),
    projectId: parseProjectId(s.projectId),
    teamId: parseTeamId(s.teamId),
  },
})

const appFor = (prisma: PrismaClient, s: Seed) => {
  let actor = actorFor(s, s.ownerId, 'owner')
  const published: unknown[] = []
  const app = Fastify({ logger: false })
  registerAgentRoutes(app, {
    createAgentVisibilityScope: () => ({}),
    // A built-in agent is reachable by an admin opening its read-only page;
    // reaching it is not editing it, which is what this suite proves.
    isAgentAccessibleToActor: async (context: AuthorizedActionContext, agentId: string) =>
      agentId === s.systemAgentId || isAgentAccessibleToActor(prisma, context, agentId),
    prisma,
    realtimeHub: { publishWs: async (_scopes: unknown, event: unknown) => { published.push(event) } },
    requireActorContext: () => actor,
    requireOrgAdmin: () => true,
    requireUserActor: () => true,
  } as unknown as Parameters<typeof registerAgentRoutes>[1])
  return {
    app,
    as: (userId: string, role: string) => { actor = actorFor(s, userId, role) },
    put: (agentId: string, payload: unknown) => app.inject({
      method: 'PUT', payload: payload as Record<string, unknown>, url: `/api/agents/${agentId}/financial-boundary`,
    }),
    published,
  }
}

const boundaryOf = async (prisma: PrismaClient, agentId: string) =>
  (await prisma.agent.findUniqueOrThrow({ where: { id: agentId } })).financialBoundary

const audits = (prisma: PrismaClient, agentId: string) => prisma.auditLog.findMany({
  where: { action: 'agent.financial_boundary.set', resourceId: agentId }, orderBy: { createdAt: 'asc' },
})

dbTest('an editor turns the boundary on once; nothing turns it off', async (t) => {
  const prisma = new PrismaClient()
  t.after(() => prisma.$disconnect())
  const s = await seed(prisma, t)
  const { app, put, published } = appFor(prisma, s)
  t.after(() => app.close())

  const on = await put(s.teamAgentId, { boundary: 'drafts_only' })
  assert.equal(on.statusCode, 200, on.body)
  assert.equal(on.json().data.financialBoundary, 'drafts_only', 'the record answers with the boundary')
  assert.equal(await boundaryOf(prisma, s.teamAgentId), 'drafts_only')
  assert.equal(published.length, 1, 'agent.updated, so open screens re-read the agent')
  assert.deepEqual((await audits(prisma, s.teamAgentId)).map((row) => row.outcome), ['success'])

  const again = await put(s.teamAgentId, { boundary: 'drafts_only' })
  assert.equal(again.statusCode, 200, 'idempotent')
  assert.equal(published.length, 1, 'nothing changed, so nothing is announced')
  assert.equal((await audits(prisma, s.teamAgentId)).length, 1)

  const off = await put(s.teamAgentId, { boundary: 'none' })
  assert.equal(off.statusCode, 409)
  assert.equal(off.json().error.code, 'FINANCIAL_BOUNDARY_PERMANENT')
  assert.equal(await boundaryOf(prisma, s.teamAgentId), 'drafts_only')
  assert.deepEqual((await audits(prisma, s.teamAgentId)).map((row) => [row.outcome, row.reason]),
    [['success', null], ['denied', 'FINANCIAL_BOUNDARY_PERMANENT']], 'the refused attempt is on the record')

  for (const body of [{ boundary: 'off' }, { boundary: 'drafts_only', agentId: s.teamAgentId }, {}]) {
    assert.equal((await put(s.teamAgentId, body)).statusCode, 400, JSON.stringify(body))
  }

  const listed = await app.inject({ method: 'GET', url: '/api/agents?scope=all' })
  assert.equal(listed.statusCode, 200, listed.body)
  const record = (listed.json().data as Array<{ id: string; financialBoundary?: string }>)
    .find((agent) => agent.id === s.teamAgentId)
  assert.equal(record?.financialBoundary, 'drafts_only', 'the ordinary agent read carries it')
})

dbTest('the generic agent update refuses the key, whoever asks', async (t) => {
  const prisma = new PrismaClient()
  t.after(() => prisma.$disconnect())
  const s = await seed(prisma, t)
  const { app, put } = appFor(prisma, s)
  t.after(() => app.close())
  assert.equal((await put(s.teamAgentId, { boundary: 'drafts_only' })).statusCode, 200)

  for (const payload of [{ financialBoundary: 'none' }, { financialBoundary: 'none', name: 'Payables' }]) {
    const update = await app.inject({ method: 'PUT', payload, url: `/api/agents/${s.teamAgentId}` })
    assert.equal(update.statusCode, 400, update.body)
  }
  assert.equal(await boundaryOf(prisma, s.teamAgentId), 'drafts_only')
})

dbTest('who may turn it on is exactly who may edit the agent', async (t) => {
  const prisma = new PrismaClient()
  t.after(() => prisma.$disconnect())
  const s = await seed(prisma, t)
  const { app, as, put } = appFor(prisma, s)
  t.after(() => app.close())

  as(s.memberId, 'member')
  const notOwner = await put(s.teamAgentId, { boundary: 'drafts_only' })
  assert.equal(notOwner.statusCode, 403)
  assert.equal(notOwner.json().error.code, 'AGENT_EDIT_OWNER_ONLY')
  assert.equal((await put(s.privateAgentId, { boundary: 'drafts_only' })).statusCode, 404,
    'another person\'s private agent cannot even be found')

  as(s.ownerId, 'owner')
  const builtIn = await put(s.systemAgentId, { boundary: 'drafts_only' })
  assert.equal(builtIn.statusCode, 403)
  assert.equal(builtIn.json().error.code, 'SYSTEM_AGENT_IMMUTABLE')
  for (const agentId of [s.teamAgentId, s.privateAgentId, s.systemAgentId]) {
    assert.equal(await boundaryOf(prisma, agentId), 'none', agentId)
  }
})

dbTest('a continuation and a restart keep the run\'s boundary', async (t) => {
  const prisma = new PrismaClient()
  t.after(() => prisma.$disconnect())
  const s = await seed(prisma, t)
  const runOf = async (status: 'failed' | 'waiting_approval') => {
    const message = await prisma.message.create({
      data: { content: 'Reconcile the bank feed.', role: 'user', threadId: s.threadId, userId: s.ownerId },
    })
    // The agent is unconfined: the run carries the boundary of the drafts-only run that started it.
    const run = await prisma.run.create({ data: {
      agentId: s.teamAgentId, financialBoundary: 'drafts_only', status, threadId: s.threadId,
      triggerMessageId: message.id,
    } })
    await prisma.task.create({
      data: { agentId: s.teamAgentId, organizationId: s.organizationId, runId: run.id, status: 'inbox' },
    })
    return { message, run }
  }

  const parked = await runOf('waiting_approval')
  await prisma.runCheckpoint.create({ data: {
    agentId: s.teamAgentId, note: 'Waiting on an approval.', organizationId: s.organizationId,
    reason: 'approval_required', runId: parked.run.id, threadId: s.threadId,
  } })
  const resumed = await prisma.$transaction((tx) => resumeSuspendedRun(tx, {
    interactive: true, organizationId: s.organizationId, queueKeyPrefix: 'run:boundary-test',
    resumeActorContext: actorFor(s, s.ownerId, 'owner'), resumedByUserId: s.ownerId, runId: parked.run.id,
    suspendedStatus: 'waiting_approval', triggerMessageId: parked.message.id,
  }))
  const continuation = await prisma.run.findUniqueOrThrow({ where: { id: resumed.runId } })
  assert.equal(continuation.financialBoundary, 'drafts_only')
  await prisma.run.update({ where: { id: resumed.runId }, data: { status: 'failed' } })

  const failed = await runOf('failed')
  const restarted = await restartRun(prisma, actorFor(s, s.ownerId, 'owner'), {
    organizationId: s.organizationId, runId: failed.run.id,
  })
  assert.equal(restarted.kind, 'restarted')
  assert.ok(restarted.kind === 'restarted')
  assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: restarted.runId } })).financialBoundary,
    'drafts_only', 'a restart replays the same input, so it keeps the same boundary')
})
