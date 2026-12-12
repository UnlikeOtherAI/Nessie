import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import {
  CommsEndpointAgentError,
  listAgentCommsChannels,
  listCommsEndpointAgents,
  normalizeCommsAgentInstructions,
  setCommsEndpointAgentAccess,
} from '../src/comms-endpoint-agents.js'
import { importCommsMetaEvents } from '../src/comms-meta-intake.js'
import { graphId, metaEvent, withMetaChannel, type MetaChannelFixture } from './comms-meta-support.js'

/*
 * A channel's instructions for one agent
 * (docs/plans/2026-11-16-sales-agent-in-app.md, part 4): stored on the access
 * row by its one writer, kept when a save leaves them out, moving the send
 * fence when they change, and listed on the agent's page only inside the
 * selected team.
 */

const databaseTest = process.env.DATABASE_URL ? test : test.skip

const CZECH = 'Odpovídejte stručně. Ceny pro skupiny posílejte jen po domluvě s Janou.'

const withAgent = (run: (fixture: MetaChannelFixture, agentId: string) => Promise<void>) =>
  withMetaChannel(async (fixture) => {
    const { prisma } = fixture
    const agent = await prisma.agent.create({ data: { name: 'Juno', organizationId: fixture.organizationId,
      ownerUserId: fixture.memberId, teamId: fixture.teamId, visibility: 'team' }, select: { id: true } })
    try {
      await run(fixture, agent.id)
    } finally {
      const conversations = await prisma.commsConversation.findMany({
        where: { organizationId: fixture.organizationId }, select: { id: true },
      })
      for (const { id } of conversations) {
        await prisma.queueJob.deleteMany({ where: { idempotencyKey: { contains: id } } })
      }
      await prisma.commsEndpointAgentAccess.deleteMany({ where: { organizationId: fixture.organizationId } })
      await prisma.agentBinding.deleteMany({ where: { agentId: agent.id } })
      await prisma.agent.delete({ where: { id: agent.id } })
    }
  })

const save = (fixture: MetaChannelFixture, agentId: string, instructions?: string | null) =>
  setCommsEndpointAgentAccess(fixture.prisma, {
    organizationId: fixture.organizationId, endpointId: fixture.facebookEndpointId, agentId, mode: 'auto',
    actorUserId: fixture.memberId, ...(instructions !== undefined ? { instructions } : {}),
  })

const stored = async (fixture: MetaChannelFixture, agentId: string) =>
  (await fixture.prisma.commsEndpointAgentAccess.findUniqueOrThrow({
    where: { endpointId_agentId: { endpointId: fixture.facebookEndpointId, agentId } },
    select: { instructions: true },
  })).instructions

databaseTest('instructions are stored, kept when a save leaves them out, and cleared by a blank', async () => {
  await withAgent(async (fixture, agentId) => {
    await save(fixture, agentId, `  ${CZECH}\n`)
    assert.equal(await stored(fixture, agentId), CZECH, 'trimmed')
    await save(fixture, agentId)
    assert.equal(await stored(fixture, agentId), CZECH, 'a role save without instructions keeps them')
    const listed = await listCommsEndpointAgents(fixture.prisma, {
      organizationId: fixture.organizationId, endpointId: fixture.facebookEndpointId,
    })
    assert.equal(listed.agents[0]?.instructions, CZECH)
    await save(fixture, agentId, '   ')
    assert.equal(await stored(fixture, agentId), null)
    await save(fixture, agentId, 'x')
    await save(fixture, agentId, null)
    assert.equal(await stored(fixture, agentId), null)
    await assert.rejects(save(fixture, agentId, 'a'.repeat(4001)), (error: unknown) =>
      error instanceof CommsEndpointAgentError && error.code === 'INSTRUCTIONS_TOO_LONG')
    assert.equal(normalizeCommsAgentInstructions(` ${'a'.repeat(4000)} `)?.length, 4000)
  })
})

databaseTest('changing the instructions advances the send fence of the channel\'s conversations', async () => {
  await withAgent(async (fixture, agentId) => {
    const { prisma } = fixture
    const customerId = graphId()
    await importCommsMetaEvents(prisma, { endpointId: fixture.facebookEndpointId, mode: 'live',
      events: [metaEvent(fixture, { customerId, text: 'kolik stojí vstupenky pro 12 lidí?' })] })
    const stream = await prisma.commsStream.findUniqueOrThrow({
      where: { endpointId_externalStreamId: { endpointId: fixture.facebookEndpointId, externalStreamId: customerId } },
      select: { conversations: { select: { conversationId: true } } },
    })
    const conversationId = stream.conversations[0]!.conversationId
    const fence = async () => (await prisma.commsConversation.findUniqueOrThrow({
      where: { id: conversationId }, select: { sendFenceRevision: true },
    })).sendFenceRevision
    await save(fixture, agentId)
    const before = await fence()
    await save(fixture, agentId, CZECH)
    assert.equal(await fence(), before + 1, 'a reply prepared under the old instructions is not sent')
  })
})

databaseTest('an agent\'s channels are listed only inside the team that owns them', async () => {
  await withAgent(async (fixture, agentId) => {
    await save(fixture, agentId, CZECH)
    const here = await listAgentCommsChannels(fixture.prisma, {
      organizationId: fixture.organizationId, teamId: fixture.teamId, agentId,
    })
    assert.deepEqual(here.map((row) => [row.endpointId, row.provider, row.mode, row.hasInstructions]),
      [[fixture.facebookEndpointId, 'facebook', 'auto', true]])
    assert.deepEqual(await listAgentCommsChannels(fixture.prisma, {
      organizationId: fixture.organizationId, teamId: randomUUID(), agentId,
    }), [], 'another team sees none of this team\'s channels')
    assert.deepEqual(await listAgentCommsChannels(fixture.prisma, {
      organizationId: randomUUID(), teamId: fixture.teamId, agentId,
    }), [], 'another organisation sees none either')
  })
})
