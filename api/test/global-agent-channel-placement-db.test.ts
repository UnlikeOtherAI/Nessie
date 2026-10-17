import assert from 'node:assert/strict'
import test from 'node:test'

import {
  AGENT_BINDING_ERROR_CODES,
  AGENT_DESIGNER_BLUEPRINT,
  AgentBindingError,
  bindAgentToChannel,
  checkPolicy,
  ensureGlobalAgentBootstrap,
  getChannelIfMember,
  unbindAgentFromChannel,
} from '@nessie/team-admin'

import { seedDefaultPolicies } from '../src/services/policy-seed.js'
import {
  globalAgentActorContext,
  ordinaryGlobalAgentChannel,
  seedGlobalAgentBootstrap,
  teardownGlobalAgentBootstrap,
} from './global-agent-bootstrap-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

/** Placement gates for global agents against real storage constraints. */
dbTest('a global agent binds to an ordinary channel through the route gates', async () => {
  const context = await seedGlobalAgentBootstrap('global-agent-bind')
  const { organizationId, prisma, userId } = context

  try {
    const bootstrap = await ensureGlobalAgentBootstrap(prisma, {
      blueprint: AGENT_DESIGNER_BLUEPRINT,
      organizationId,
      teamId: context.teamId,
      userId,
    })
    const channelId = await ordinaryGlobalAgentChannel(context, 'design-room')
    await seedDefaultPolicies(prisma, organizationId, userId)

    const channel = await getChannelIfMember(
      prisma,
      userId,
      organizationId,
      channelId,
      context.teamId,
    )
    assert.ok(channel, 'the owner is a member of the channel')
    assert.equal(channel.systemChannelType, null)

    const decision = await checkPolicy(
      prisma,
      globalAgentActorContext(context, 'owner'),
      'agent',
      'bind',
      { agentId: bootstrap.agentId, channelId },
    )
    assert.equal(decision.allowed, true)
    const memberDecision = await checkPolicy(
      prisma,
      globalAgentActorContext(context, 'member'),
      'agent',
      'bind',
      { agentId: bootstrap.agentId, channelId },
    )
    assert.equal(memberDecision.allowed, false, 'a plain member is still refused by the bind policy')

    const bound = await bindAgentToChannel(prisma, {
      agentId: bootstrap.agentId,
      channelId,
      organizationId,
      userId,
    })
    assert.ok(bound, 'the Agent Designer is no longer refused by the chokepoint')
    assert.equal(bound.systemManaged, true)
    assert.ok(bound.channelIds.includes(channelId))

    const channelAgents = await prisma.agentBinding.findMany({
      where: { channelId },
      select: { agentId: true },
    })
    assert.deepEqual(channelAgents.map((row) => row.agentId), [bootstrap.agentId])

    await unbindAgentFromChannel(prisma, {
      agentId: bootstrap.agentId,
      channelId,
      organizationId,
    })
    assert.equal(await prisma.agentBinding.count({ where: { channelId } }), 0)
    assert.equal(
      await prisma.agentBinding.count({
        where: { agentId: bootstrap.agentId, channelId: bootstrap.channelId },
      }),
      1,
    )
  } finally {
    await teardownGlobalAgentBootstrap(context)
  }
})

dbTest('the Personal Assistant is never placed by this path', async () => {
  const context = await seedGlobalAgentBootstrap('global-agent-bind-pa')
  const { organizationId, prisma, userId } = context

  try {
    const channelId = await ordinaryGlobalAgentChannel(context, 'pa-room')
    const pa = await prisma.agent.create({
      data: {
        agentKind: 'personal_assistant',
        delegationMode: 'act_as_requesting_user',
        name: 'Personal Assistant',
        organizationId,
        surfacePolicy: 'dm_only',
        systemManaged: true,
      },
      select: { id: true },
    })

    assert.equal(
      await bindAgentToChannel(prisma, {
        agentId: pa.id,
        channelId,
        organizationId,
        userId,
      }),
      null,
    )
    assert.equal(await prisma.agentBinding.count({ where: { channelId } }), 0)
  } finally {
    await teardownGlobalAgentBootstrap(context)
  }
})

dbTest('a private agent is refused when placed on an ordinary channel', async () => {
  const context = await seedGlobalAgentBootstrap('global-agent-bind-private')
  const { organizationId, prisma, userId } = context

  try {
    const channelId = await ordinaryGlobalAgentChannel(context, 'private-room')
    const priv = await prisma.agent.create({
      data: {
        name: 'Private agent',
        organizationId,
        ownerUserId: userId,
        visibility: 'private',
      },
      select: { id: true },
    })

    await assert.rejects(
      bindAgentToChannel(prisma, {
        agentId: priv.id,
        channelId,
        organizationId,
        userId,
      }),
      (error: unknown) =>
        error instanceof AgentBindingError
        && error.code === AGENT_BINDING_ERROR_CODES.PRIVATE_VISIBILITY,
    )
    assert.equal(await prisma.agentBinding.count({ where: { channelId } }), 0)
  } finally {
    await teardownGlobalAgentBootstrap(context)
  }
})
