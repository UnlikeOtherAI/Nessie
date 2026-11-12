import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient, type Prisma } from '@prisma/client'
import {
  bindChatExecutors, ensureExecutorLogicalTools, setExecutorAgentAccess, setExecutorAgentOperationGrant,
  setExecutorIMessage,
} from '@nessie/executor-manage'
import {
  AuthorizedActionContextSchema, ExecutorCapabilityDescriptorSchema, PERSON_MESSAGE_AUTHORSHIP,
  RunExecuteJobPayloadSchema,
} from '@nessie/schemas'

import { applyExecutorAccessChangeEffects } from '../src/executor-access-change-effects.js'
import { setIMessageAssistantAccessInTransaction } from '../src/imessage-assistant-access.js'
import { ensureIMessageClientsChannelInTransaction } from '../src/imessage-clients-channel.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

/**
 * iMessage's send belongs to the owner's own Personal Assistant
 * (docs/standards/imessage.md): switching iMessage on gives it the send on
 * that Mac with no Agents-tab step, switching off takes it back, and an
 * ordinary agent added to the same Mac never gets it, whoever asks.
 */
const MAC = { architecture: 'arm64', os: 'macos', osMajorVersion: 27 } as const

const createWorld = async (prisma: PrismaClient) => {
  const suffix = randomUUID()
  const owner = await prisma.user.create({ data: { email: `imessage-pa-${suffix}@example.test`, displayName: 'Ondrej' } })
  const org = await prisma.organization.create({ data: { name: `iMessage PA ${suffix}` } })
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: owner.id, role: 'member' } })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Work' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Everyone' } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: owner.id } })
  const channel = await prisma.channel.create({ data: { label: 'pa', slug: `pa-${suffix}`, type: 'dm',
    organizationId: org.id, projectId: project.id, teamId: team.id, members: { create: { userId: owner.id } } } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const assistant = await prisma.agent.create({ data: { name: 'Personal Assistant', organizationId: org.id,
    agentKind: 'personal_assistant', systemManaged: true, surfacePolicy: 'dm_only',
    delegationMode: 'act_as_requesting_user' } })
  const scout = await prisma.agent.create({ data: { name: 'Scout', organizationId: org.id, teamId: team.id,
    visibility: 'team' } })
  const descriptor = ExecutorCapabilityDescriptorSchema.parse({
    protocolVersion: 1, revision: 1, profiles: ['workspace_sandbox'],
    operationKeys: ['mcp.tools', 'mcp.call', 'imessage.send'], platform: MAC, supervisor: 'service',
    sandboxBackend: 'none', localPolicyDigest: `sha256:${'1'.repeat(64)}`,
    limits: { maxCommandRuntimeSeconds: 30, maxResultBytes: 1024, maxSessions: 2 },
  })
  const mac = await prisma.executor.create({ data: {
    organizationId: org.id, pairingOwnerUserId: owner.id, pairingTeamId: team.id, label: 'Studio Mac',
    scopeKind: 'private', status: 'online', lastSeenAt: new Date(), profiles: ['workspace_sandbox'],
    platformFacts: { platform: MAC, sandboxBackend: 'none', supervisor: 'service' },
    privateAssignments: { create: { principalKind: 'user', userId: owner.id, role: 'admin' } },
    capabilityRevisions: { create: { revision: 1, descriptor, signature: 'test',
      localPolicyDigest: descriptor.localPolicyDigest, reviewStatus: 'active', reviewedByUserId: owner.id } },
  } })
  const actor = () => AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: owner.id }, tenant: { organizationId: org.id, teamId: team.id },
    actionContext: { requestId: randomUUID() },
  })
  const cleanup = async () => {
    await prisma.run.deleteMany({ where: { threadId: thread.id } })
    await prisma.message.deleteMany({ where: { threadId: thread.id } })
    await prisma.executor.deleteMany({ where: { organizationId: org.id } })
    await prisma.commsConversation.deleteMany({ where: { organizationId: org.id } })
    await prisma.commsEndpoint.deleteMany({ where: { organizationId: org.id } })
    await prisma.thread.deleteMany({ where: { channelId: channel.id } })
    await prisma.channel.deleteMany({ where: { id: channel.id } })
    await prisma.agent.deleteMany({ where: { organizationId: org.id } })
    await prisma.toolRegistryEntry.deleteMany({ where: { organizationId: org.id } }).catch(() => undefined)
    await prisma.teamMember.deleteMany({ where: { teamId: team.id } })
    await prisma.team.delete({ where: { id: team.id } })
    await prisma.project.delete({ where: { id: project.id } })
    await prisma.organizationMember.deleteMany({ where: { organizationId: org.id } })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.delete({ where: { id: owner.id } })
  }
  return { owner, org, team, thread, assistant, scout, mac, actor, cleanup }
}

type World = Awaited<ReturnType<typeof createWorld>>

const switchIMessage = (prisma: PrismaClient, world: World, enabled: boolean) =>
  setExecutorIMessage(prisma, world.actor(), { executorId: world.mac.id, enabled }, {
    ensureChannel: ensureIMessageClientsChannelInTransaction,
    setAssistantAccess: setIMessageAssistantAccessInTransaction,
  })

/** What the owner's own live turn with `agentId` binds for sending iMessages. */
const sendsOn = async (prisma: PrismaClient, world: World, agentId: string): Promise<string[]> => {
  const message = await prisma.message.create({ data: { threadId: world.thread.id, userId: world.owner.id,
    role: 'user', content: 'Napiš Janě, že dorazím v sedm 🙂',
    metadata: { authorship: PERSON_MESSAGE_AUTHORSHIP } as Prisma.InputJsonValue } })
  const run = await prisma.run.create({ data: { agentId, status: 'running', threadId: world.thread.id,
    triggerMessageId: message.id } })
  await bindChatExecutors(prisma, { runId: run.id, job: RunExecuteJobPayloadSchema.parse({
    actorContext: world.actor(), agentId, interactive: true, messageId: message.id, runId: run.id,
    taskId: randomUUID(), threadId: world.thread.id,
  }) })
  return (await prisma.executorBinding.findMany({ where: { runId: run.id, operationKey: 'imessage.send' },
    select: { executorId: true } })).map((binding) => binding.executorId)
}

const sendGrant = (prisma: PrismaClient, world: World, agentId: string) =>
  prisma.executorAgentOperationGrant.findUnique({ where: { executorId_agentId_operationKey: {
    executorId: world.mac.id, agentId, operationKey: 'imessage.send' } }, select: { state: true } })

databaseTest('switching iMessage on lets the owner\'s assistant send at once; no other agent ever can', async () => {
  const prisma = new PrismaClient()
  const world = await createWorld(prisma)
  try {
    const sendTool = (await ensureExecutorLogicalTools(prisma, world.org.id)).get('imessage.send')!
    // An ordinary agent added on the Mac's Agents tab, by its own writer, before and after.
    await setExecutorAgentAccess(prisma, world.actor(), { executorId: world.mac.id, agentId: world.scout.id,
      state: 'allowed' }, (tx) => applyExecutorAccessChangeEffects(tx, { actorContext: world.actor(),
      change: { kind: 'agent_executor_access', agentId: world.scout.id, state: 'allowed' },
      executorId: world.mac.id, ledgerSigningConfigured: false }))
    assert.deepEqual(await sendsOn(prisma, world, world.assistant.id), [], 'nothing before the switch')

    await switchIMessage(prisma, world, true)
    // No Agents-tab step: the switch alone gave the assistant the send, its tool and its place on the Mac.
    assert.deepEqual(await sendGrant(prisma, world, world.assistant.id), { state: 'allowed' })
    const assistant = await prisma.agent.findUniqueOrThrow({ where: { id: world.assistant.id } })
    assert.equal((assistant.toolPolicy as Record<string, boolean>)[sendTool], true)
    assert.deepEqual(await sendsOn(prisma, world, world.assistant.id), [world.mac.id])

    // The ordinary agent has the rest of the Mac, never the send — not even when asked for directly.
    assert.equal(await sendGrant(prisma, world, world.scout.id), null)
    const scout = await prisma.agent.findUniqueOrThrow({ where: { id: world.scout.id } })
    assert.notEqual((scout.toolPolicy as Record<string, boolean>)[sendTool], true)
    await assert.rejects(setExecutorAgentOperationGrant(prisma, world.actor(), { executorId: world.mac.id,
      agentId: world.scout.id, operationKey: 'imessage.send', state: 'allowed' }),
    /Only the owner's Personal Assistant can send iMessages/u)
    assert.deepEqual(await sendsOn(prisma, world, world.scout.id), [], 'an ordinary agent, on the owner\'s own turn')

    // Off takes it back: the grant, the tool and the place the switch made.
    await switchIMessage(prisma, world, false)
    assert.notEqual((await sendGrant(prisma, world, world.assistant.id))?.state, 'allowed')
    const after = await prisma.agent.findUniqueOrThrow({ where: { id: world.assistant.id } })
    assert.notEqual((after.toolPolicy as Record<string, boolean>)[sendTool], true)
    assert.equal(await prisma.executorPrivateAssignment.count({ where: { executorId: world.mac.id,
      agentId: world.assistant.id } }), 0)
    assert.deepEqual(await sendsOn(prisma, world, world.assistant.id), [])
  } finally {
    await world.cleanup()
    await prisma.$disconnect()
  }
})
