import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import {
  canUserReadDisclosureBasis,
  grantMessageDisclosure,
  resolveDisclosureViewer,
  WITHHELD_MESSAGE_PLACEHOLDER,
} from '@nessie/runtime'

import { createAgentMessage, runReplyRestriction } from '../../src/run/execute/agent-message.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { loadConversation } from '../../src/run/execute/prompt.js'
import type { RunContext } from '../../src/run/execute/types.js'
import { runDatabaseTest } from './support.js'

/**
 * A post shared into a room is the room's (disclosure-boundaries.md).
 *
 * Ondrej asks an agent to take something out of a private conversation and
 * share it with a public room; he shares the reply. From then on the room
 * reads that post for good, and an agent answering a teammate there builds on
 * it — the follow-up is shared into the room the same way — while the private
 * conversation behind it stays shut: reading it again restricts the reply.
 */
runDatabaseTest('a shared post stays shared, a follow-up on it is the room’s, the source stays locked', async () => {
  const prisma = new PrismaClient()
  const suffix = randomUUID().slice(0, 8)
  const organization = await prisma.organization.create({ data: { name: `room-share-${suffix}` } })
  const [sharer, teammate] = await Promise.all(['sharer', 'teammate'].map((role) =>
    prisma.user.create({ data: { displayName: role, email: `room-share-${role}-${suffix}@test.local` } })))
  try {
    await prisma.organizationMember.createMany({
      data: [sharer!, teammate!].map((person) => ({ organizationId: organization.id, userId: person.id })),
    })
    const project = await prisma.project.create({ data: { name: `p-${suffix}`, organizationId: organization.id } })
    const team = await prisma.team.create({ data: { name: `t-${suffix}`, projectId: project.id } })
    const room = await prisma.channel.create({ data: {
      label: `room-${suffix}`, organizationId: organization.id, projectId: project.id,
      slug: `room-${suffix}`, teamId: team.id, type: 'standard', visibility: 'public',
    } })
    // The private conversation the shared post was built from, with the CEO.
    const privateRoom = await prisma.channel.create({ data: {
      label: `ceo-${suffix}`, members: { create: { userId: sharer!.id } }, organizationId: organization.id,
      projectId: project.id, slug: `ceo-${suffix}`, teamId: team.id, type: 'standard', visibility: 'private',
    } })
    const agent = await prisma.agent.create({ data: {
      name: `a-${suffix}`, organizationId: organization.id, projectId: project.id, teamId: team.id,
    } })
    const thread = await prisma.thread.create({ data: { channelId: room.id, title: 'General' } })
    const shared = await prisma.message.create({ data: {
      agentId: agent.id, content: 'Q4 target: 40 new logos.', role: 'assistant', threadId: thread.id,
      basisScopes: { create: { organizationId: organization.id, scopeId: privateRoom.id, scopeType: 'channel' } },
      disclosureSources: { create: {
        organizationId: organization.id, sourceAuthorUserId: sharer!.id, sourceChannelId: privateRoom.id,
      } },
    } })
    const unshared = await prisma.message.create({ data: {
      agentId: agent.id, content: 'Q4 budget: 1.2M.', role: 'assistant', threadId: thread.id,
      basisScopes: { create: { organizationId: organization.id, scopeId: privateRoom.id, scopeType: 'channel' } },
      disclosureSources: { create: {
        organizationId: organization.id, sourceAuthorUserId: sharer!.id, sourceChannelId: privateRoom.id,
      } },
    } })

    // The share has no expiry: the room reads what was posted.
    await grantMessageDisclosure(prisma, {
      expectedContent: shared.content, messageId: shared.id, organizationId: organization.id, userId: sharer!.id,
    })
    const grant = await prisma.disclosureGrant.findFirstOrThrow({ where: { messageId: shared.id } })
    assert.equal(grant.expiresAt, null)

    // A teammate asks in the room. Their run reads the shared post as the room
    // does; the post nobody shared stays a placeholder.
    const run = await prisma.run.create({ data: { agentId: agent.id, threadId: thread.id } })
    const context = (sink = createConsumedSourceSink()) => ({
      boundAgentIds: [agent.id],
      channel: { id: room.id, organizationId: organization.id, projectId: project.id, teamId: team.id },
      consumedSources: sink,
      emailMailboxId: null,
      run: { id: run.id, principalUserId: teammate!.id },
      soleReaderScopes: [],
      soleReaderUserId: null,
    }) as unknown as RunContext
    const followUp = context()
    const window = await loadConversation(prisma, {
      consumedSources: followUp.consumedSources,
      organizationId: organization.id,
      threadId: thread.id,
      viewer: await resolveDisclosureViewer(prisma, organization.id, teammate!.id, { teamId: team.id }),
    })
    const contents = window.turns.map((turn) => turn.content)
    assert.ok(contents.includes('Q4 target: 40 new logos.'), 'the shared post reaches the teammate’s run')
    assert.ok(!contents.includes('Q4 budget: 1.2M.'), 'the post nobody shared stays withheld')
    assert.ok(contents.includes(WITHHELD_MESSAGE_PLACEHOLDER))
    assert.deepEqual(runReplyRestriction(followUp), [])

    // The follow-up is shared into the room in its own write, by the sharer,
    // and still carries its source everywhere else.
    const reply = await createAgentMessage(prisma, followUp, {
      agentId: agent.id, content: 'That is ten a month.', role: 'assistant', threadId: thread.id,
    })
    assert.deepEqual(reply.basis, [])
    const written = await prisma.message.findUniqueOrThrow({
      where: { id: reply.id },
      select: {
        basisScopes: { select: { scopeId: true, scopeType: true } },
        disclosureGrants: { select: { audienceId: true, expiresAt: true, grantedByUserId: true } },
        disclosureSources: { select: { sourceAuthorUserId: true, sourceChannelId: true } },
      },
    })
    assert.deepEqual(written.basisScopes, [{ scopeId: privateRoom.id, scopeType: 'channel' }])
    assert.deepEqual(written.disclosureGrants, [{ audienceId: room.id, expiresAt: null, grantedByUserId: sharer!.id }])
    assert.equal(await canUserReadDisclosureBasis(prisma, {
      agentId: agent.id, basis: written.basisScopes, channelId: room.id, disclosureSources: written.disclosureSources,
      messageId: reply.id, organizationId: organization.id, userId: teammate!.id,
    }), true)

    // Reading the private conversation itself is not reading what was shared.
    const reread = context()
    reread.consumedSources.addRoomSharedTurn({
      basisScopes: [{ scopeId: privateRoom.id, scopeType: 'channel' }],
      disclosureSources: [{ sourceAuthorUserId: sharer!.id, sourceChannelId: privateRoom.id }],
    }, sharer!.id)
    reread.consumedSources.addPrivateConversationSource({
      sourceAuthorUserId: sharer!.id, sourceChannelId: privateRoom.id,
    })
    assert.deepEqual(runReplyRestriction(reread), [{ scopeId: privateRoom.id, scopeType: 'channel' }])
    const restricted = await createAgentMessage(prisma, reread, {
      agentId: agent.id, content: 'The CEO also said…', role: 'assistant', threadId: thread.id,
    })
    assert.equal(restricted.basis.length, 1)
    assert.equal(await prisma.disclosureGrant.count({ where: { messageId: restricted.id } }), 0)
  } finally {
    await prisma.organization.deleteMany({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: { in: [sharer!.id, teammate!.id] } } })
    await prisma.$disconnect()
  }
})
