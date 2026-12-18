import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { PrismaClient } from '@prisma/client'
import {
  AuthorizedActionContextSchema,
  COMMS_ATTENTION_ALERT_TOPIC,
  NESSIE_SUPPORT_AGENT_SLUG,
  NESSIE_SUPPORT_NAME,
  NessieSupportCardRequestSchema,
} from '@nessie/schemas'
import {
  ensureNessieSupportHomeInTransaction,
  findEntitledAgent,
  readNessieSupportReporter,
  resetUoaFeatureFlagCache,
  sendCommsNessieSupportReply,
} from '@nessie/team-admin'

import { relayNessieSupportMessage } from '../../src/control/nessie-support-relay.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { runNessieReportOfferTool } from '../../src/run/pa-tools/nessie-report-offer.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { admitLocalActor, runDatabaseTest } from './support.js'

/*
 * The Nessie Support loop end to end below the HTTP layer
 * (docs/standards/nessie-support.md): an agent offers a report to the person
 * talking to it, the report lands in their own Nessie Support direct message,
 * the relay files it on the support team's channel in another organisation,
 * and a support person's answer comes back into that direct message as
 * Nessie Support. The card press itself is the API's (nessie-support-card.ts);
 * here the direct message is written the way that press writes it.
 */

const REPORT = 'The invoice I saved twice disappeared from Finance. I expected to see it under Drafts.'

const seedOrganization = async (prisma: PrismaClient, name: string) => {
  const organization = await prisma.organization.create({ data: { name } })
  const person = await prisma.user.create({
    data: { email: `nessie-support-${randomUUID()}@example.test`, displayName: `${name} person` },
  })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: `${name} team` } })
  await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: person.id } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: person.id } })
  return { organization, person, project, team }
}

const withSupportTeam = (t: TestContext, teamId: string) => {
  const previous = process.env.NESSIE_SUPPORT_TEAM_ID
  const previousApp = process.env.UOA_APP_IDENTIFIER
  process.env.NESSIE_SUPPORT_TEAM_ID = teamId
  // No UOA App: the flag reads as on, as on an install without UOA.
  delete process.env.UOA_APP_IDENTIFIER
  resetUoaFeatureFlagCache()
  t.after(() => {
    if (previous === undefined) delete process.env.NESSIE_SUPPORT_TEAM_ID
    else process.env.NESSIE_SUPPORT_TEAM_ID = previous
    if (previousApp !== undefined) process.env.UOA_APP_IDENTIFIER = previousApp
    resetUoaFeatureFlagCache()
  })
}

runDatabaseTest('a report travels from an agent’s card to Nessie Support and the answer comes back as Nessie Support',
  async (t) => {
    const prisma = new PrismaClient()
    const customer = await seedOrganization(prisma, 'Harbour Books')
    const support = await seedOrganization(prisma, 'UnlikeOtherAI')
    t.after(async () => {
      const endpoints = await prisma.commsEndpoint.findMany({
        where: { organizationId: support.organization.id }, select: { id: true },
      })
      for (const { id } of endpoints) await prisma.queueJob.deleteMany({ where: { idempotencyKey: { contains: id } } })
      await prisma.queueJob.deleteMany({ where: { idempotencyKey: { startsWith: 'nessie-support' } } })
      await prisma.queueJob.deleteMany({ where: { idempotencyKey: { startsWith: 'clients-attention:nessie-support' } } })
      for (const { organization } of [customer, support]) {
        await prisma.organization.delete({ where: { id: organization.id } })
      }
      await prisma.user.deleteMany({ where: { id: { in: [customer.person.id, support.person.id] } } })
      await prisma.$disconnect()
    })
    withSupportTeam(t, support.team.id)

    // The offer: a shared agent answering the person in a team channel.
    const agent = await prisma.agent.create({ data: {
      organizationId: customer.organization.id, name: 'Scout', teamId: customer.team.id, projectId: customer.project.id,
    } })
    const room = await prisma.channel.create({ data: {
      organizationId: customer.organization.id, teamId: customer.team.id, projectId: customer.project.id,
      label: 'Finance help', type: 'dm',
    } })
    const thread = await prisma.thread.create({ data: { channelId: room.id, title: 'Finance help' } })
    const complaint = await prisma.message.create({ data: {
      content: 'my invoice vanished AGAIN after saving, this is the second time', userId: customer.person.id,
      role: 'user', threadId: thread.id, metadata: { authorship: 'person' },
    } })
    const run = await prisma.run.create({ data: {
      agentId: agent.id, threadId: thread.id, status: 'running', triggerMessageId: complaint.id,
    } })
    const origin = AuthorizedActionContextSchema.parse({
      actionContext: { requestId: 'nessie-support-loop' },
      actor: { actorId: customer.person.id, actorType: 'user', roles: ['member'] },
      tenant: { organizationId: customer.organization.id, teamId: customer.team.id, projectId: customer.project.id },
    })
    const context = {
      prisma, actorContext: await admitLocalActor(prisma, origin), channel: { ...room, owningTeamId: customer.team.id },
      run, agentId: agent.id, agentKind: 'shared', realtimeTransport: { publishWs: async () => {} },
      runContext: { agent, run, channel: room, boundAgentIds: [agent.id], consumedSources: createConsumedSourceSink() },
    } as unknown as BuiltinToolRuntimeContext
    const offered = await runNessieReportOfferTool(context, { report: REPORT })
    assert.equal(offered.deliveredToConversation, true)
    const card = await prisma.agentCard.findFirstOrThrow({ where: { runId: run.id } })
    assert.deepEqual(card.respondentUserIds, [customer.person.id])
    const request = NessieSupportCardRequestSchema.parse(card.supportReport)
    assert.equal(request.teamId, customer.team.id)
    assert.equal(request.agentName, 'Scout')
    assert.equal(request.draft, REPORT)
    // The draft is bound server-side only: the card's own spec and message carry none of it.
    assert.ok(!JSON.stringify(card.spec).includes('disappeared'))
    const cardMessage = await prisma.message.findUniqueOrThrow({ where: { id: card.messageId } })
    assert.ok(!cardMessage.content.includes('disappeared'))

    // Send, as the API's press writes it: the person's own message in their direct message.
    const home = await prisma.$transaction((tx) => ensureNessieSupportHomeInTransaction(tx, {
      organizationId: customer.organization.id, teamId: customer.team.id, userId: customer.person.id,
    }))
    const dm = await prisma.channel.findUniqueOrThrow({
      where: { id: home.channelId }, select: { visibility: true, systemChannelType: true, members: true },
    })
    assert.equal(dm.systemChannelType, 'nessie_support')
    assert.equal(dm.visibility, 'private')
    assert.deepEqual(dm.members.map((member) => member.userId), [customer.person.id])
    // The author signs our replies but is no agent of the reporter's to list or open.
    const author = await prisma.agent.findUniqueOrThrow({ where: { id: home.agentId }, select: { systemSlug: true } })
    assert.equal(author.systemSlug, NESSIE_SUPPORT_AGENT_SLUG)
    assert.equal(await findEntitledAgent(prisma, home.agentId, {
      includeSystemManaged: true, includeUnbound: true, organizationId: customer.organization.id,
      teamId: customer.team.id, userId: customer.person.id,
    }), null)
    const sent = await prisma.message.create({ data: {
      threadId: home.threadId, userId: customer.person.id, role: 'user', content: REPORT,
      metadata: { authorship: 'person', nessieSupport: { cardId: card.id } },
    } })
    await prisma.feedback.create({ data: {
      organizationId: customer.organization.id, userId: customer.person.id, title: 'Invoice disappeared',
      body: REPORT, source: 'agent', teamId: customer.team.id, cardId: card.id, supportChannelId: home.channelId,
    } })

    const provenance = { agentName: 'Scout', appVersion: 'abc123def456', device: 'Mozilla/5.0 (test)' }
    const filed = await relayNessieSupportMessage({ prisma }, {
      messageId: sent.id, provenance,
    })
    assert.equal(filed.outcome, 'stored')
    assert.ok('conversationId' in filed)
    const endpoint = await prisma.commsEndpoint.findUniqueOrThrow({ where: { id: filed.endpointId } })
    assert.equal(endpoint.provider, 'nessie')
    assert.equal(endpoint.organizationId, support.organization.id)
    assert.equal(endpoint.teamId, support.team.id)
    assert.equal(endpoint.audience, 'team')
    const conversation = await prisma.commsConversation.findUniqueOrThrow({ where: { id: filed.conversationId } })
    assert.equal(conversation.state, 'needs_reply')
    const link = await prisma.commsNessieSupportLink.findUniqueOrThrow({ where: { id: filed.linkId } })
    assert.equal(link.sourceUserId, customer.person.id)
    assert.equal(link.sourceTeamId, customer.team.id)
    assert.deepEqual(await readNessieSupportReporter(prisma, support.team.id, link), {
      name: customer.person.displayName, email: customer.person.email,
      teamName: 'Harbour Books team', organizationName: 'Harbour Books',
    })
    assert.deepEqual(await readNessieSupportReporter(prisma, customer.team.id, link), {
      name: null, email: null, teamName: null, organizationName: null,
    })
    assert.deepEqual(link.provenance, provenance)
    const stream = await prisma.commsStream.findFirstOrThrow({
      where: { endpointId: filed.endpointId }, select: { customerAddress: true, customerDisplayName: true,
        identity: { select: { handle: true, senderLabel: true } } },
    })
    assert.equal(stream.customerAddress, `nessie:${customer.person.id}`)
    assert.equal(stream.customerDisplayName, null)
    assert.deepEqual(stream.identity, { handle: null, senderLabel: null })
    // A report rings whoever answers the channel; nobody has answered, so there is no CRM identity to write as.
    const alerts = await prisma.queueJob.findMany({ where: { topic: COMMS_ATTENTION_ALERT_TOPIC,
      idempotencyKey: `clients-attention:nessie-support-report:${filed.messageId}` } })
    assert.equal(alerts.length, 1)
    assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: { startsWith: `nessie-support-crm-capture:${link.id}` } } }), 0)

    // Replaying the relay files nothing twice.
    const replay = await relayNessieSupportMessage({ prisma }, { messageId: sent.id })
    assert.equal(replay.outcome, 'replayed')
    assert.equal(await prisma.commsMessage.count({ where: { conversationId: filed.conversationId } }), 1)

    // A later message joins the same conversation and rings nobody.
    const later = await prisma.message.create({ data: {
      threadId: home.threadId, userId: customer.person.id, role: 'user', content: 'it happened again just now',
      metadata: { authorship: 'person' },
    } })
    const followUp = await relayNessieSupportMessage({ prisma }, { messageId: later.id })
    assert.equal(followUp.outcome, 'stored')
    assert.ok('conversationId' in followUp)
    assert.equal(followUp.conversationId, filed.conversationId)
    assert.equal(await prisma.queueJob.count({ where: {
      idempotencyKey: `clients-attention:nessie-support-report:${followUp.messageId}` } }), 0)

    // The answer, by a person on the support team, lands in the reporter's direct message as Nessie Support.
    const current = await prisma.commsConversation.findUniqueOrThrow({ where: { id: filed.conversationId } })
    const answer = 'Thank you, Jana. We found the cause and a fix ships tomorrow.'
    const replied = await sendCommsNessieSupportReply(prisma, {
      organizationId: support.organization.id, conversationId: filed.conversationId, streamId: link.streamId,
      expectedRevision: current.revision, expectedSendFenceRevision: current.sendFenceRevision,
      idempotencyKey: randomUUID(), body: answer, inReplyToMessageId: followUp.messageId,
      author: { kind: 'person', userId: support.person.id },
      authorize: async () => true,
    })
    assert.equal(replied.deliveryState, 'sent')
    assert.ok(replied.delivery)
    assert.deepEqual(replied.delivery.answeredCardIds, [card.id])
    const delivered = await prisma.message.findUniqueOrThrow({
      where: { id: replied.delivery.messageId }, include: { agent: { select: { name: true, organizationId: true } } },
    })
    assert.equal(delivered.threadId, home.threadId)
    assert.equal(delivered.role, 'assistant')
    assert.equal(delivered.content, answer)
    assert.equal(delivered.agent?.name, NESSIE_SUPPORT_NAME)
    assert.equal(delivered.agent?.organizationId, customer.organization.id)
    const feedback = await prisma.feedback.findUniqueOrThrow({ where: { cardId: card.id } })
    assert.ok(feedback.repliedAt)
    const push = await prisma.queueJob.findFirstOrThrow({ where: { idempotencyKey: `push:${delivered.id}` } })
    assert.deepEqual((push.payload as { recipientUserIds: string[] }).recipientUserIds, [customer.person.id])
  })
