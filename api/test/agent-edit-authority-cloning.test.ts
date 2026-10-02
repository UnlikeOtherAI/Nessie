import assert from 'node:assert/strict'
import test from 'node:test'

import { createAgentRecord } from '@nessie/team-admin'
import { cloneAgentRecord, updateAgentRecord } from '../src/services/agent-management.js'
import { withAgentEditWorld } from './agent-edit-authority-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('cloning a private agent preserves privacy and provisions the clone home atomically', async () => {
  await withAgentEditWorld(async (world) => {
    const owner = world.prismaAs(world.stewardUserId)
    const source = await world.createPrivateAgent()
    await world.runAs(world.stewardUserId, () => updateAgentRecord(world.original.prisma, source.id,
      world.actor(world.stewardUserId), {
        organizationId: world.orgId,
        speakingStyle: 'Dry, candid, and concise.',
      }))

    // A private source is readable only by its live owner, so another member
    // cloning it would contradict the private-owner contract.
    const clone = await world.runAs(world.stewardUserId,
      () => cloneAgentRecord(world.original.prisma, source.id, world.orgId, world.stewardUserId))
    assert.ok(clone)
    assert.equal(clone.visibility, 'private')
    assert.equal(clone.ownerUserId, world.stewardUserId)
    assert.equal(clone.speakingStyle, 'Dry, candid, and concise.')

    const peerClone = await world.runAs(world.otherMemberUserId, () => cloneAgentRecord(
      world.original.prisma, source.id, world.orgId, world.otherMemberUserId,
    ))
    assert.equal(peerClone, null, 'A peer cannot clone a private source they cannot read.')

    const home = await owner.agentBinding.findFirst({
      where: { agentId: clone.id },
      select: { channel: { select: { members: { select: { userId: true } }, visibility: true } } },
    })
    assert.equal(home?.channel.visibility, 'private')
    assert.deepEqual(home?.channel.members.map((member) => member.userId), [world.stewardUserId])
  })
})

dbTest('a clone never inherits a personal AI connection, even for the connection owner', async () => {
  await withAgentEditWorld(async (world) => {
    const owner = world.prismaAs(world.stewardUserId)
    const subscription = await owner.modelSubscription.create({ data: {
      organizationId: world.orgId, userId: world.stewardUserId,
      provider: 'kimi', providerAccountId: 'clone-funding-fixture',
    } })
    const source = await world.runAs(world.stewardUserId, () => createAgentRecord(world.original.prisma, {
      organizationId: world.orgId,
      ownerUserId: world.stewardUserId,
      name: 'Personally funded',
      provider: 'subscription/kimi',
      model: 'kimi-for-coding',
      modelSubscriptionId: subscription.id,
      role: 'assistant',
    }))
    assert.equal(await owner.modelSubscriptionAgentGrant.count({ where: { agentId: source.id } }), 1)

    for (const userId of [world.stewardUserId, world.otherMemberUserId]) {
      const actorPrisma = world.prismaAs(userId)
      const clone = await world.runAs(userId, () => cloneAgentRecord(
        world.original.prisma, source.id, world.orgId, userId))
      assert.ok(clone)
      assert.equal(clone.modelSubscriptionId, undefined)
      assert.equal(clone.provider, undefined)
      assert.equal(await actorPrisma.modelSubscriptionAgentGrant.count({ where: { agentId: clone.id } }), 0)
    }
  })
})
