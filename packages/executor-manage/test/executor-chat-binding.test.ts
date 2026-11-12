import assert from 'node:assert/strict'
import test from 'node:test'
import { bindChatExecutors, ensureExecutorLogicalTools, setExecutorAgentAccess } from '../src/index.js'
import { createRun, jobFor, localAppsDescriptor, postMessage } from './lease-fixture.js'
import { withChatMachines } from './chat-machine-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('ordinary private chat and its next message reach all three assigned machines without a lease', async () => {
  await withChatMachines(async (world, machines) => {
    for (const content of ['ukaz mi disky pls', 'now check free space again']) {
      const message = await postMessage(world, {})
      await world.prisma.message.update({ where: { id: message.id }, data: { content } })
      const run = await createRun(world, { triggerMessageId: message.id })
      const input = { runId: run.id, job: jobFor(world, { messageId: message.id, runId: run.id }) }
      assert.equal(await bindChatExecutors(world.prisma, input), true)
      const bindings = await world.prisma.executorBinding.findMany({ where: { runId: run.id } })
      assert.equal(bindings.length, 6)
      assert.deepEqual(new Set(bindings.map((binding) => binding.executorId)), new Set(machines))
      assert.ok(bindings.every((binding) => binding.leaseId === null))
      assert.equal(await bindChatExecutors(world.prisma, input), false, 'redelivery preserves existing bindings')
    }
  })
})

dbTest('chat uses current assignment and machine availability', async () => {
  await withChatMachines(async (world, machines) => {
    await world.prisma.executorAgentOperationGrant.updateMany({
      where: { executorId: machines[1], agentId: world.agentId }, data: { state: 'denied' },
    })
    await world.prisma.executor.update({ where: { id: machines[2] }, data: { status: 'offline' } })
    const message = await postMessage(world, {})
    const run = await createRun(world, { triggerMessageId: message.id })
    assert.equal(await bindChatExecutors(world.prisma, {
      runId: run.id, job: jobFor(world, { messageId: message.id, runId: run.id }),
    }), true)
    const bindings = await world.prisma.executorBinding.findMany({ where: { runId: run.id } })
    assert.deepEqual(new Set(bindings.map((binding) => binding.executorId)), new Set([machines[0]]))
  })
})

dbTest('unattended work, shared rooms and non-person messages do not gain chat machine access', async () => {
  await withChatMachines(async (world) => {
    const message = await postMessage(world, {})
    const run = await createRun(world, { triggerMessageId: message.id })
    const input = { runId: run.id, job: jobFor(world, { messageId: message.id, runId: run.id }) }
    assert.equal(await bindChatExecutors(world.prisma, {
      ...input, job: { ...input.job, interactive: false },
    }), false)
    await world.prisma.channel.update({ where: { id: world.channelId }, data: { type: 'standard' } })
    assert.equal(await bindChatExecutors(world.prisma, input), false)
    await world.prisma.channel.update({ where: { id: world.channelId }, data: { type: 'dm' } })
    await world.prisma.channelMember.create({ data: { channelId: world.channelId, userId: world.memberId } })
    assert.equal(await bindChatExecutors(world.prisma, input), false, 'another human makes this a shared room')
    await world.prisma.channelMember.deleteMany({
      where: { channelId: world.channelId, userId: world.memberId },
    })
    await world.prisma.message.update({ where: { id: message.id }, data: { metadata: {} } })
    assert.equal(await bindChatExecutors(world.prisma, input), false)
    assert.equal(await world.prisma.executorBinding.count({ where: { runId: run.id } }), 0)
  })
})

dbTest('only the owner\'s Personal Assistant gets executor_imessage_send, and only on a Mac they paired', async () => {
  await withChatMachines(async (world) => {
    const { prisma } = world
    const sendTool = (await ensureExecutorLogicalTools(prisma, world.organizationId)).get('imessage.send')!
    const assistant = await prisma.agent.create({ data: { name: 'Personal Assistant',
      organizationId: world.organizationId, agentKind: 'personal_assistant', systemManaged: true,
      surfacePolicy: 'dm_only', delegationMode: 'act_as_requesting_user', toolPolicy: { [sendTool]: true } } })
    const scout = await prisma.agent.create({ data: { name: 'Scout', organizationId: world.organizationId } })
    // The ordinary agent holds the send tool and, below, a direct grant: neither is enough.
    const cto = await prisma.agent.findUniqueOrThrow({ where: { id: world.agentId } })
    await prisma.agent.update({ where: { id: world.agentId }, data: {
      toolPolicy: { ...(cto.toolPolicy as Record<string, boolean>), [sendTool]: true } } })
    const agents = [world.agentId, assistant.id, scout.id]
    const mac = (owner: string, people: Array<{ userId: string; role: 'admin' | 'use' }>, granted: string[]) => {
      const descriptor = { ...localAppsDescriptor(1, ['mcp.tools', 'mcp.call', 'imessage.send']),
        platform: { architecture: 'arm64' as const, os: 'macos' as const, osMajorVersion: 27 } }
      return prisma.executor.create({ data: {
        organizationId: world.organizationId, pairingOwnerUserId: owner,
        pairingTeamId: world.holderContext.tenant.teamId, label: 'Mac', scopeKind: 'private', status: 'online',
        lastSeenAt: new Date(), authorizationRevision: 1, profiles: ['workspace_sandbox'],
        platformFacts: { platform: descriptor.platform, sandboxBackend: 'none', supervisor: 'service' },
        privateAssignments: { create: [
          ...people.map((person) => ({ principalKind: 'user' as const, ...person })),
          ...agents.map((agentId) => ({ principalKind: 'agent' as const, agentId, role: 'use' as const })),
        ] },
        capabilityRevisions: { create: {
          revision: 1, descriptor, signature: 'test', localPolicyDigest: descriptor.localPolicyDigest,
          reviewStatus: 'active', reviewedByUserId: owner,
        } },
        operationGrants: { create: granted.map((agentId) => ({ agentId, operationKey: 'imessage.send',
          state: 'allowed' as const, updatedByUserId: owner, authorizationRevision: 1 })) },
      } })
    }
    const own = await mac(world.holderId, [{ userId: world.holderId, role: 'admin' }], [world.agentId])
    // Another person's Mac, which they let this person and the assistant use.
    const theirs = await mac(world.adminId, [{ userId: world.adminId, role: 'admin' },
      { userId: world.holderId, role: 'use' }], [assistant.id])
    try {
      await prisma.executorIMessage.create({ data: { executorId: own.id, organizationId: world.organizationId,
        teamId: world.holderContext.tenant.teamId, ownerUserId: world.holderId, enabled: true,
        enabledAt: new Date(), address: '+447700900500' } })
      // Assigning an agent grants everything the Mac offers but the send, which only the assistant receives.
      for (const agentId of [scout.id, assistant.id]) {
        await setExecutorAgentAccess(prisma, world.holderContext, { executorId: own.id, agentId, state: 'allowed' },
          async () => undefined)
      }
      const granted = async (agentId: string) => (await prisma.executorAgentOperationGrant.findMany({
        where: { executorId: own.id, agentId, state: 'allowed' }, select: { operationKey: true },
        orderBy: { operationKey: 'asc' } })).map((grant) => grant.operationKey)
      assert.deepEqual(await granted(scout.id), ['mcp.call', 'mcp.tools'])
      assert.deepEqual(await granted(assistant.id), ['imessage.send', 'mcp.call', 'mcp.tools'])

      const sendsOn = async (agentId: string) => {
        const message = await postMessage(world, {})
        const run = await prisma.run.create({ data: { agentId, status: 'running', threadId: world.threadId,
          triggerMessageId: message.id } })
        await bindChatExecutors(prisma, {
          runId: run.id, job: jobFor(world, { messageId: message.id, runId: run.id }),
        })
        return (await prisma.executorBinding.findMany({ where: { runId: run.id, operationKey: 'imessage.send' },
          select: { executorId: true } })).map((binding) => binding.executorId)
      }
      assert.deepEqual(await sendsOn(world.agentId), [], 'an ordinary agent, on the owner\'s own turn')
      assert.deepEqual(await sendsOn(assistant.id), [own.id], 'the owner\'s assistant, on the owner\'s Mac alone')
    } finally {
      await prisma.run.deleteMany({ where: { threadId: world.threadId } })
      await prisma.executor.deleteMany({ where: { id: { in: [own.id, theirs.id] } } })
      await prisma.agent.deleteMany({ where: { id: { in: [assistant.id, scout.id] } } })
    }
  })
})
