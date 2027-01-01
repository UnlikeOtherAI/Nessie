import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { prepareRunExecutorBindingAuthority } from '@nessie/executor-manage'
import { originalCodingFixture } from '../../packages/executor-manage/test/original-coding-fixture.js'
import { mintPrivateAssignmentProof } from '../../packages/executor-manage/test/private-assignment-fixture.js'
import { seedSessionStartComputer } from './fixtures/session-start-computer.js'
import {
  AuthorizedActionContextSchema,
  RunExecuteJobPayloadSchema,
  withDelegatedSystemDmIdentity,
  type AuthorizedActionContext,
  type ExecutorSessionStartBody,
} from '@nessie/schemas'

import { ensurePersonalAssistantBootstrap } from '../src/services/personal-assistant.js'
import { readExecutorSessionStart, startExecutorSession } from '../src/services/executor-session-starts.js'

/**
 * Dev's New session against real rows (docs/standards/dev-section.md →
 * "Starting a session"): the pairing owner's start writes one message of
 * theirs into their own Personal Assistant conversation and queues one run
 * that carries the exact start call; the same request again repeats it; and
 * nobody else, no other team, no unreported folder and no unavailable
 * computer gets a message at all. Every cleanup is scoped to this seed.
 */
const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip
const KEY = 'session-start-test-only'

type World = {
  agentId: string
  cleanup: () => Promise<void>
  contextFor: (userId: string, teamId?: string) => AuthorizedActionContext
  executorId: string
  otherTeamId: string
  ownerId: string
  readerId: string
  threadId: string
}

const seed = async (prisma: PrismaClient): Promise<World> => {
  const organizationId = randomUUID()
  const [ownerId, readerId] = [randomUUID(), randomUUID()]
  const executorId = randomUUID()
  await prisma.organization.create({ data: { id: organizationId, name: `session start ${organizationId}` } })
  await prisma.user.createMany({ data: [
    { id: ownerId, email: `${ownerId}@example.test`, displayName: 'Owner' },
    { id: readerId, email: `${readerId}@example.test`, displayName: 'Reader' },
  ] })
  await prisma.organizationMember.createMany({ data: [
    { organizationId, userId: ownerId, role: 'member' }, { organizationId, userId: readerId, role: 'owner' },
  ] })
  const project = await prisma.project.create({ data: { name: 'p', organizationId } })
  const team = await prisma.team.create({ data: { name: 't', projectId: project.id } })
  const otherProject = await prisma.project.create({ data: { name: 'q', organizationId } })
  const otherTeam = await prisma.team.create({ data: { name: 'u', projectId: otherProject.id } })
  const home = await ensurePersonalAssistantBootstrap(prisma, { organizationId, teamId: team.id, userId: ownerId })
  await seedSessionStartComputer(prisma, {
    agentId: home.agentId, executorId, organizationId, ownerId, teamId: team.id,
  })
  const contextFor = (userId: string, teamId = team.id) => AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: userId }, tenant: { organizationId, teamId },
    actionContext: { requestId: randomUUID() },
  })
  const cleanup = async () => {
    const messages = await prisma.message.findMany({ where: { threadId: home.threadId }, select: { id: true } })
    await prisma.queueJob.deleteMany({ where: {
      idempotencyKey: { in: messages.map((message) => `run:${message.id}:${home.agentId}`) } } })
    await prisma.task.deleteMany({ where: { organizationId } })
    await prisma.run.deleteMany({ where: { threadId: home.threadId } })
    await prisma.executorConversationLease.deleteMany({ where: { organizationId } })
    await prisma.executorAvailabilityCandidate.deleteMany({ where: { executorId } })
    await prisma.executor.deleteMany({ where: { id: executorId } })
    await prisma.auditLog.deleteMany({ where: { organizationId } })
    await prisma.message.deleteMany({ where: { thread: { channel: { organizationId } } } })
    await prisma.thread.deleteMany({ where: { channel: { organizationId } } })
    await prisma.channel.deleteMany({ where: { organizationId } })
    await prisma.agent.deleteMany({ where: { organizationId } })
    // The assistant's system project is owned by the team, and every team by a project.
    await prisma.project.updateMany({ where: { organizationId }, data: { teamId: null } })
    await prisma.team.deleteMany({ where: { project: { organizationId } } })
    await prisma.project.deleteMany({ where: { organizationId } })
    await prisma.organizationMember.deleteMany({ where: { organizationId } })
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: [ownerId, readerId] } } })
  }
  return { agentId: home.agentId, cleanup, contextFor, executorId, otherTeamId: otherTeam.id, ownerId, readerId,
    threadId: home.threadId }
}

const body = (extra: Partial<ExecutorSessionStartBody> = {}): ExecutorSessionStartBody => ({
  id: randomUUID(), root: 'nessie', path: 'apps/web', prompt: 'Fix the failing pricing test.',
  message: 'Start a Codex session on Mac in nessie/apps/web.\n\nFix the failing pricing test.', ...extra,
})

const counts = async (prisma: PrismaClient, world: World) => ({
  messages: await prisma.message.count({ where: { threadId: world.threadId } }),
  runs: await prisma.run.count({ where: { threadId: world.threadId } }),
})

runDatabaseTest('the owner’s start is one message and one run with the exact call; a retry repeats it', async () => {
  const prisma = new PrismaClient()
  const world = await seed(prisma)
  const deps = { encryption: KEY, prisma }
  try {
    const request = body()
    const first = await startExecutorSession(deps, world.contextFor(world.ownerId), world.executorId, request)
    assert.equal(first.status.state, 'starting')
    assert.ok(first.launched, 'a new start is announced')
    const message = await prisma.message.findUniqueOrThrow({ where: { id: request.id } })
    assert.equal(message.userId, world.ownerId)
    assert.equal(message.threadId, world.threadId, 'in the person’s own assistant conversation')
    assert.equal(message.content, request.message)
    const run = await prisma.run.findFirstOrThrow({ where: { triggerMessageId: request.id } })
    assert.equal(run.agentId, world.agentId)
    const bindings = await prisma.executorBinding.findMany({ where: { runId: run.id } })
    assert.deepEqual(new Set(bindings.map((binding) => binding.executorId)), new Set([world.executorId]),
      'bound to exactly this computer')
    const job = await prisma.queueJob.findUniqueOrThrow({
      where: { idempotencyKey: `run:${request.id}:${world.agentId}` },
    })
    const payload = RunExecuteJobPayloadSchema.parse(job.payload)
    assert.equal(payload.actorContext.actionContext.effectiveUserId, world.ownerId)
    for (const binding of bindings) {
      const original = AuthorizedActionContextSchema.parse(binding.humanAuthority)
      assert.equal(original.actor.actorId, world.ownerId)
      assert.equal(original.actionContext.effectiveUserId, undefined, 'only the assistant job delegates the owner')
    }
    assert.deepEqual(payload.preparedToolCalls, [{
      arguments: { agent: 'codex', path: 'apps/web', root: 'nessie', task: 'Fix the failing pricing test.' },
      toolCallId: `dev-start:${request.id}`, toolName: 'coding_session_start',
    }])
    assert.equal(payload.interactive, true)

    const before = await counts(prisma, world)
    const again = await startExecutorSession(deps, world.contextFor(world.ownerId), world.executorId, request)
    assert.equal(again.launched, null, 'a retry announces nothing')
    assert.equal(again.status.state, 'starting')
    assert.deepEqual(await counts(prisma, world), before, 'and writes nothing')
    await assert.rejects(startExecutorSession(deps, world.contextFor(world.ownerId), world.executorId,
      { ...request, prompt: 'Something else' }), { code: 'EXECUTOR_STATE_TRANSITION_INVALID' })
    assert.equal((await readExecutorSessionStart(deps, world.contextFor(world.ownerId), world.executorId, request.id))
      .state, 'starting')
    await assert.rejects(readExecutorSessionStart(deps, world.contextFor(world.readerId), world.executorId, request.id),
      { code: 'EXECUTOR_NOT_FOUND' }, 'nobody else reads where it stands')
  } finally {
    await world.cleanup()
    await prisma.$disconnect()
  }
})

runDatabaseTest('managed start status requires the same sign-in and waits for the Computer report', async () => {
  const f = await originalCodingFixture({ devStart: true })
  try {
    const binding = await f.bind()
    const { triggerMessageId: id } = await f.raw.run.findUniqueOrThrow({ where: { id: binding.runId } })
    assert.ok(id)
    // The PA job carries a delegated identity. The worker re-admits the Computer's original binding.
    const home = await f.raw.channel.findUniqueOrThrow({ where: { id: f.channelId } })
    const queued = withDelegatedSystemDmIdentity(f.owner, home)
    assert.equal(queued.actionContext.effectiveUserId, f.ownerId)
    const authority = await prepareRunExecutorBindingAuthority(f.prisma, {
      runId: binding.runId, actorContext: queued,
    }, f.admission)
    assert.equal(authority.status, 'allowed')
    assert.equal(authority.actorContext.actionContext.effectiveUserId, undefined)
    const commandId = await f.command(binding, authority.actorContext)
    assert.equal((await f.poll())?.commandId, commandId)
    const sessionId = randomUUID()
    await f.result(commandId, sessionId)
    const read = (actor: AuthorizedActionContext) => readExecutorSessionStart(f, actor, f.executorId, id)
    const common = { channelId: f.channelId, id }
    assert.deepEqual(await read(await f.actorFor(f.ownerId)), { ...common, state: 'starting' })
    await f.report([{ sessionId, ownerKey: f.ownerKey, title: 'New session', agent: 'claude',
      root: 'nessie', status: 'working', updatedAt: new Date().toISOString() }])
    assert.deepEqual(await read(await f.actorFor(f.ownerId)), { ...common, state: 'started', sessionId })
    await assert.rejects(read(await f.actorFor(f.adminId)), { code: 'EXECUTOR_NOT_FOUND' })
    const phone = await mintPrivateAssignmentProof(f, f.ownerId, { sameFamily: false })
    assert.deepEqual(await read(phone), { ...common, state: 'refused', code: 'outcome_unknown' })
  } finally { await f.cleanup() }
})

runDatabaseTest('nobody but the owner, no other team, no unreported folder and no unavailable computer', async () => {
  const prisma = new PrismaClient()
  const world = await seed(prisma)
  const deps = { encryption: KEY, prisma }
  const start = (actor: AuthorizedActionContext, request = body()) =>
    startExecutorSession(deps, actor, world.executorId, request)
  try {
    await assert.rejects(start(world.contextFor(world.readerId)), { code: 'EXECUTOR_NOT_FOUND' },
      'an organisation owner who did not pair the computer')
    await assert.rejects(start(world.contextFor(world.ownerId, world.otherTeamId)), { code: 'EXECUTOR_NOT_FOUND' },
      'the owner standing in another team')
    await assert.rejects(start(world.contextFor(world.ownerId), body({ root: 'secrets' })),
      { code: 'EXECUTOR_COMMAND_PAYLOAD_INVALID' }, 'a folder the computer did not report')
    await prisma.executor.update({ where: { id: world.executorId }, data: { ownerPausedAt: new Date() } })
    assert.deepEqual((await start(world.contextFor(world.ownerId))).status.state, 'unavailable')
    await prisma.executor.update({ where: { id: world.executorId }, data: { ownerPausedAt: null, status: 'offline' } })
    const offline = await start(world.contextFor(world.ownerId))
    assert.equal(offline.status.state === 'unavailable' && offline.status.reason, 'computer_offline')
    await prisma.executor.update({ where: { id: world.executorId }, data: { status: 'online' } })
    await prisma.executorAgentOperationGrant.updateMany({ where: { executorId: world.executorId },
      data: { state: 'denied' } })
    const noAccess = await start(world.contextFor(world.ownerId))
    assert.equal(noAccess.status.state === 'unavailable' && noAccess.status.reason, 'assistant_no_access',
      'an assistant the owner did not give this computer is told so; nothing is granted')
    assert.deepEqual(await counts(prisma, world), { messages: 0, runs: 0 })
  } finally {
    await world.cleanup()
    await prisma.$disconnect()
  }
})
