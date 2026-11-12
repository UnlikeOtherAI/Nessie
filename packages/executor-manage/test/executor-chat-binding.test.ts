import assert from 'node:assert/strict'
import test from 'node:test'
import { bindChatExecutors, ensureExecutorLogicalTools } from '../src/index.js'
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

dbTest('iMessage is bound only on a Mac this person paired, never on someone else\'s', async () => {
  await withChatMachines(async (world) => {
    const mac = (owner: string, people: Array<{ userId: string; role: 'admin' | 'use' }>) => {
      const descriptor = { ...localAppsDescriptor(1, ['imessage.send']),
        platform: { architecture: 'arm64' as const, os: 'macos' as const, osMajorVersion: 27 } }
      return world.prisma.executor.create({ data: {
        organizationId: world.organizationId, pairingOwnerUserId: owner,
        pairingTeamId: world.holderContext.tenant.teamId, label: 'Mac', scopeKind: 'private', status: 'online',
        lastSeenAt: new Date(), authorizationRevision: 1, profiles: ['workspace_sandbox'],
        privateAssignments: { create: [
          ...people.map((person) => ({ principalKind: 'user' as const, ...person })),
          { principalKind: 'agent', agentId: world.agentId, role: 'use' },
        ] },
        capabilityRevisions: { create: {
          revision: 1, descriptor, signature: 'test', localPolicyDigest: descriptor.localPolicyDigest,
          reviewStatus: 'active', reviewedByUserId: owner,
        } },
        operationGrants: { create: { agentId: world.agentId, operationKey: 'imessage.send', state: 'allowed',
          updatedByUserId: owner, authorizationRevision: 1 } },
      } })
    }
    // Assigning an agent to a Mac grants the send tool with the rest of the suite.
    const tools = await ensureExecutorLogicalTools(world.prisma, world.organizationId)
    const agent = await world.prisma.agent.findUniqueOrThrow({ where: { id: world.agentId } })
    await world.prisma.agent.update({ where: { id: world.agentId }, data: { toolPolicy: {
      ...(agent.toolPolicy as Record<string, boolean>), [tools.get('imessage.send')!]: true } } })
    const own = await mac(world.holderId, [{ userId: world.holderId, role: 'admin' }])
    // Another person's Mac, which they let this person and their agent use.
    const theirs = await mac(world.adminId, [{ userId: world.adminId, role: 'admin' },
      { userId: world.holderId, role: 'use' }])
    try {
      await world.prisma.executorIMessage.create({ data: { executorId: own.id, organizationId: world.organizationId,
        teamId: world.holderContext.tenant.teamId, ownerUserId: world.holderId, enabled: true,
        enabledAt: new Date(), address: '+447700900500' } })
      const message = await postMessage(world, {})
      const run = await createRun(world, { triggerMessageId: message.id })
      await bindChatExecutors(world.prisma, {
        runId: run.id, job: jobFor(world, { messageId: message.id, runId: run.id }),
      })
      const bound = await world.prisma.executorBinding.findMany({ where: { runId: run.id, operationKey: 'imessage.send' },
        select: { executorId: true } })
      assert.deepEqual(bound.map((binding) => binding.executorId), [own.id])
    } finally {
      await world.prisma.run.deleteMany({ where: { threadId: world.threadId } })
      await world.prisma.executor.deleteMany({ where: { id: { in: [own.id, theirs.id] } } })
    }
  })
})
