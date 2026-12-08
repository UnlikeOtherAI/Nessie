import assert from 'node:assert/strict'
import test from 'node:test'

import { resolveRoomSharedMessages } from '@nessie/runtime'

import { withOutreachAgent } from './outreach-agent-fixture.js'
import { blocksPrivateConversationWrite } from '../../src/run/execute/private-conversation-write-gate.js'
import { gateRequesterReads, resolveWriteRelease } from '../../src/run/execute/requester-authority.js'
import type { RunContext } from '../../src/run/execute/types.js'
import { runSendMessageTool } from '../../src/run/pa-tools/message-delivery.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'

/*
 * Requester authority for messages and outsider sends
 * (docs/standards/disclosure-boundaries/requester-authority.md). A message
 * Scout sends into another room keeps its stamp; the person whose live turn
 * the run serves shares it there when they read that room and every source.
 * An email, customer reply or public comment reply opens at the private gate
 * for that same person and then meets its own approval.
 */

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('the live requester shares a message into a room they read, and opens an outsider send', async () => {
  assert.ok(process.env.DATABASE_URL, 'Postgres is required; this proof must not skip')
  await withOutreachAgent(async fixture => {
    const { prisma, organizationId, teamId, managerId, responderId } = fixture
    const project = (await prisma.channel.findUniqueOrThrow({ where: { id: fixture.roomId } })).projectId!
    const room = (slug: string, visibility: 'private' | 'protected', members: string[]) => prisma.channel.create({
      data: { label: slug, slug: `${slug}-${organizationId}`, organizationId, projectId: project, teamId, visibility,
        members: { create: members.map(userId => ({ userId })) } } })
    // Mia's and Rafa's own conversations with Scout, a board only Mia is in, and the leads room they share.
    const miaDirect = await room('mia-scout', 'private', [managerId])
    const rafaDirect = await room('rafa-scout', 'private', [responderId])
    const board = await room('board', 'protected', [managerId])
    const leads = await room('leads', 'private', [managerId, responderId])

    /** A run of Scout's for this person: their own live turn, or one nobody is asking in. */
    const turn = async (userId: string, asking = true) => {
      const context = await fixture.toolContext({ userId })
      if (asking) context.consumedSources!.openRequestedReads({
        userId, messageId: context.run.messageId, scopeKeys: new Set() })
      return context
    }
    const readDirect = (context: BuiltinToolRuntimeContext, channelId: string, authorId: string) => {
      context.consumedSources!.add({ scopeType: 'channel', scopeId: channelId })
      context.consumedSources!.addPrivateConversationSource({
        sourceAuthorUserId: authorId, sourceChannelId: channelId })
      return context
    }
    const sendToLeads = async (context: BuiltinToolRuntimeContext, content: string) => {
      await runSendMessageTool(context, { channelId: leads.id, content })
      return prisma.message.findFirstOrThrow({
        where: { content, thread: { channelId: leads.id } },
        select: { id: true, agentId: true,
          basisScopes: { select: { scopeId: true, scopeType: true } },
          disclosureSources: { select: { sourceAuthorUserId: true, sourceChannelId: true } },
          disclosureGrants: { select: { audienceId: true, audienceKind: true, grantedByUserId: true } } },
      })
    }

    // Mia, in her own turn, has Scout pass her words on to the leads room she is in.
    const shared = await sendToLeads(readDirect(await turn(managerId), miaDirect.id, managerId),
      'The Brno lead is warm.')
    assert.deepEqual(shared.basisScopes, [{ scopeId: miaDirect.id, scopeType: 'channel' }], 'the post keeps its stamp')
    assert.deepEqual(shared.disclosureGrants, [{ audienceId: leads.id, audienceKind: 'channel',
      grantedByUserId: managerId }])
    const roomShared = await resolveRoomSharedMessages(prisma, { channelId: leads.id, organizationId, messages: [{
      agentId: shared.agentId, basis: shared.basisScopes, disclosureSources: shared.disclosureSources,
      messageId: shared.id }] })
    assert.equal(roomShared.get(shared.id), managerId, 'the leads room reads it')

    // Rafa's run read the board, which he cannot read: the post stays stamped and nobody shares it.
    const rafa = await turn(responderId)
    rafa.consumedSources!.add({ scopeType: 'channel', scopeId: board.id })
    assert.deepEqual((await sendToLeads(rafa, 'From the board.')).disclosureGrants, [])

    // A run nobody is asking in posts Mia's words: stamped, and nobody shares it.
    const scheduled = readDirect(await turn(managerId, false), miaDirect.id, managerId)
    assert.deepEqual((await sendToLeads(scheduled, 'Reminder: the Brno lead.')).disclosureGrants, [])

    // Rafa's own words, into the board he is not in, and into the public room every member of the team reads.
    const rafaOwn = readDirect(await turn(responderId), rafaDirect.id, responderId)
    const release = (channelId: string) => resolveWriteRelease({
      prisma, actorContext: rafaOwn.actorContext, sources: rafaOwn.consumedSources!,
      destination: { organizationId, teamId, channelId }, releasesPrivateConversations: true,
    })
    const outside = await release(board.id)
    assert.equal(outside.kind === 'refused' && outside.reason, 'requester_outside_audience')
    assert.equal((await release(fixture.roomId)).kind, 'released')

    // An outsider send opens at the private gate for the person who reads every source, and only for them.
    const gate = async (context: BuiltinToolRuntimeContext) => {
      const run = { agent: { agentKind: 'shared' }, channel: { organizationId, owningTeamId: teamId },
        consumedSources: context.consumedSources } as unknown as RunContext
      return blocksPrivateConversationWrite({ context: run, isExternal: false, toolName: 'mailbox_send',
        requesterReadsEverySource: await gateRequesterReads(prisma, run, context.actorContext) })
    }
    assert.equal(await gate(readDirect(await turn(managerId), miaDirect.id, managerId)), false, 'Mia reads it all')
    assert.equal(await gate(readDirect(await turn(responderId), miaDirect.id, managerId)), true,
      'Rafa is not in Mia\'s conversation with Scout')
    assert.equal(await gate(readDirect(await turn(managerId, false), miaDirect.id, managerId)), true,
      'nobody is asking')

    const recorded = await prisma.auditLog.findMany({
      where: { organizationId, action: 'disclosure.write_release' },
      orderBy: { createdAt: 'asc' }, select: { outcome: true, reason: true, channelId: true },
    })
    assert.deepEqual(recorded.map(row => [row.outcome, row.reason, row.channelId]), [
      ['success', null, leads.id], ['denied', 'requester_cannot_read', leads.id],
      ['denied', 'no_live_requester', leads.id]])

    // Rafa passes Mia's words from the leads room they share on to the pipeline room. He reads that
    // conversation, so the pipeline room reads the post although Mia wrote it, until he leaves it.
    const pipeline = await room('pipeline', 'protected', [managerId, responderId])
    const relay = readDirect(await turn(responderId), leads.id, managerId)
    await runSendMessageTool(relay, { channelId: pipeline.id, content: 'Mia says the Brno lead is warm.' })
    const relayed = await prisma.message.findFirstOrThrow({
      where: { content: 'Mia says the Brno lead is warm.', thread: { channelId: pipeline.id } },
      select: { id: true, agentId: true, basisScopes: { select: { scopeId: true, scopeType: true } },
        disclosureSources: { select: { sourceAuthorUserId: true, sourceChannelId: true } } },
    })
    const sharedIntoPipeline = () => resolveRoomSharedMessages(prisma, { channelId: pipeline.id, organizationId,
      messages: [{ agentId: relayed.agentId, basis: relayed.basisScopes,
        disclosureSources: relayed.disclosureSources, messageId: relayed.id }] })
    assert.equal((await sharedIntoPipeline()).get(relayed.id), responderId, 'the pipeline room reads Mia\'s words')
    await prisma.channelMember.deleteMany({ where: { channelId: leads.id, userId: responderId } })
    assert.equal((await sharedIntoPipeline()).has(relayed.id), false, 'not once Rafa has left the leads room')
  })
})
