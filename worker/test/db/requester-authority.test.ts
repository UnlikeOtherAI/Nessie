import assert from 'node:assert/strict'
import test from 'node:test'

import { withOutreachAgent, type OutreachAgentFixture } from './outreach-agent-fixture.js'
import {
  assertOutboxSourcesShareable, runClientsMessagePrepareTool,
} from '../../src/run/pa-tools/clients-outbox-tool.js'

/*
 * Requester authority (docs/standards/disclosure-boundaries/requester-authority.md): the person
 * whose live turn a run serves may have it put into the Outbox whatever they
 * themselves can read right now. Who wrote it does not matter; what they cannot
 * read, and a run nobody is asking in, stays refused. Each release and refusal
 * is audited.
 */

const databaseTest = process.env.DATABASE_URL ? test : test.skip

/** A run of Scout's on this person's own live turn, or (`null`) one nobody is asking in. */
const turnOf = async (fixture: OutreachAgentFixture, userId: string | null) => {
  const context = await fixture.toolContext({ userId })
  if (userId) context.consumedSources!.openRequestedReads({
    userId, messageId: context.run.messageId, scopeKeys: new Set() })
  // No full run context: the request card is posted without one, as in the other Outbox proofs.
  return { ...context, runContext: undefined }
}

const audits = (fixture: OutreachAgentFixture) => fixture.prisma.auditLog.findMany({
  where: { organizationId: fixture.organizationId, action: 'disclosure.write_release' },
  orderBy: { createdAt: 'asc' }, select: { outcome: true, reason: true, actorId: true, metadata: true },
})

databaseTest('the live requester releases what they can read into the Outbox, and nothing else', async () => {
  assert.ok(process.env.DATABASE_URL, 'Postgres is required; this proof must not skip')
  await withOutreachAgent(async fixture => {
    const { prisma, organizationId, teamId, managerId, responderId } = fixture
    const project = (await prisma.channel.findUniqueOrThrow({ where: { id: fixture.roomId } })).projectId!
    // A protected room only Mia is in, and a private agent of Mia's whose documents she reads.
    const board = await prisma.channel.create({ data: { label: 'board', slug: `board-${organizationId}`,
      organizationId, projectId: project,
      teamId, visibility: 'protected', members: { create: { userId: managerId } } } })
    const researcher = await prisma.agent.create({ data: { agentKind: 'shared', name: 'Researcher',
      organizationId, ownerUserId: managerId, teamId, visibility: 'private' } })
    // Mia's direct conversation with Scout, where Rafa's words were also read.
    const direct = await prisma.channel.create({ data: { label: 'Mia and Scout', slug: `mia-scout-${organizationId}`,
      organizationId,
      projectId: project, teamId, visibility: 'private', members: { create: { userId: managerId } } } })
    const read = (context: Awaited<ReturnType<typeof turnOf>>) => {
      context.consumedSources!.add({ scopeType: 'channel', scopeId: board.id })
      context.consumedSources!.add({ scopeType: 'agent', scopeId: researcher.id })
      context.consumedSources!.add({ scopeType: 'channel', scopeId: direct.id })
      for (const author of [managerId, responderId]) context.consumedSources!.addPrivateConversationSource({
        sourceAuthorUserId: author, sourceChannelId: direct.id })
      return context
    }

    const mia = read(await turnOf(fixture, managerId))
    const prepared = await runClientsMessagePrepareTool(mia, { request: 'From the board notes', messages: [{
      body: 'Dobrý den, posíláme slíbené podklady.', reason: 'Mia asked for it.',
      to: { address: '+420777123456', name: 'Fixture person' } }] })
    assert.match(prepared.outputPreview, /1 message waits/u, 'everything read is Mia\'s to read')

    const rafa = read(await turnOf(fixture, responderId))
    await assert.rejects(assertOutboxSourcesShareable(rafa, 'clients_message_prepare'),
      /may not read it either/u, 'Rafa is not in the board room or the direct conversation')

    const scheduled = read(await turnOf(fixture, null))
    await assert.rejects(assertOutboxSourcesShareable(scheduled, 'clients_message_prepare'),
      /A person who may read that source can prepare/u, 'nobody is asking')

    await prisma.channelMember.deleteMany({ where: { channelId: board.id, userId: managerId } })
    await assert.rejects(assertOutboxSourcesShareable(read(await turnOf(fixture, managerId)),
      'clients_message_prepare'), /may not read it either/u, 'read again at the write: Mia left the room')

    const outsider = await prisma.user.create({ data: { displayName: 'Ota Outsider',
      email: `ota-${organizationId}@example.test` } })
    try {
      await prisma.organizationMember.create({ data: { organizationId, role: 'member', userId: outsider.id } })
      const team = (await turnOf(fixture, outsider.id))
      team.consumedSources!.add({ scopeType: 'user', scopeId: outsider.id })
      await assert.rejects(assertOutboxSourcesShareable(team, 'clients_message_prepare'),
        /not a member of the team/u, 'a person outside the team cannot release into its Outbox')
    } finally {
      await prisma.organizationMember.deleteMany({ where: { organizationId, userId: outsider.id } })
      await prisma.user.delete({ where: { id: outsider.id } })
    }

    assert.equal(await prisma.outboxItem.count({ where: { organizationId } }), 1)
    const recorded = await audits(fixture)
    assert.deepEqual(recorded.map(row => [row.outcome, row.reason]), [
      ['success', null], ['denied', 'requester_cannot_read'], ['denied', 'no_live_requester'],
      ['denied', 'requester_cannot_read'], ['denied', 'requester_outside_audience']])
    assert.equal((recorded[0]!.metadata as { requesterUserId: string }).requesterUserId, managerId)
  })
})
