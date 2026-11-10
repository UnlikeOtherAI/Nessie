import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { ensureExecutorLogicalTools } from '@nessie/executor-manage'
import {
  AuthorizedActionContextSchema,
  ExecutorCapabilityDescriptorSchema,
  RunExecuteJobPayloadSchema,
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
const LOCAL_APPS = ['mcp.tools', 'mcp.call'] as const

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
  const tools = await ensureExecutorLogicalTools(prisma, organizationId)
  const agent = await prisma.agent.findUniqueOrThrow({ where: { id: home.agentId }, select: { toolPolicy: true } })
  await prisma.agent.update({ where: { id: home.agentId }, data: { toolPolicy: {
    ...(agent.toolPolicy as Record<string, boolean> | null ?? {}),
    ...Object.fromEntries(LOCAL_APPS.map((key) => [tools.get(key)!, true])),
  } } })
  await prisma.executor.create({ data: {
    id: executorId, organizationId, pairingOwnerUserId: ownerId, pairingTeamId: team.id, label: 'Mac',
    scopeKind: 'private', status: 'online', lastSeenAt: new Date(), profiles: ['workspace_sandbox'],
    privateAssignments: { create: [
      { principalKind: 'user', role: 'admin', userId: ownerId },
      { agentId: home.agentId, principalKind: 'agent', role: 'use' },
    ] },
  } })
  const descriptor = ExecutorCapabilityDescriptorSchema.parse({
    protocolVersion: 1, revision: 1, profiles: ['workspace_sandbox'], operationKeys: [...LOCAL_APPS],
    platform: { architecture: 'arm64', os: 'macos', osMajorVersion: 26 },
    supervisor: 'service', sandboxBackend: 'none', localPolicyDigest: `sha256:${'5'.repeat(64)}`,
    limits: { maxCommandRuntimeSeconds: 30, maxResultBytes: 1024, maxSessions: 2 },
    mcpServers: ['coding-sessions'],
    codingSessions: {
      agents: ['codex'], allowedToolCount: 0, configDigest: `sha256:${'c'.repeat(64)}`, environmentNames: [],
      permissionMode: { codex: 'workspace-write' }, rootNames: ['nessie'], serverName: 'coding-sessions',
    },
  })
  await prisma.executorCapabilityRevision.create({ data: {
    executorId, revision: 1, descriptor, signature: 'reviewed', localPolicyDigest: descriptor.localPolicyDigest,
    reviewStatus: 'active', reviewedByUserId: ownerId,
  } })
  await prisma.executorAgentOperationGrant.createMany({ data: LOCAL_APPS.map((operationKey) => ({
    agentId: home.agentId, authorizationRevision: 1, executorId, operationKey, state: 'allowed' as const,
    updatedByUserId: ownerId,
  })) })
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
