import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { Prisma, PrismaClient } from '@prisma/client'
import { createUoaHumanAdmission } from '@nessie/runtime'
import { AuthorizedActionContextSchema, emptyNewsletterDocument, NEWSLETTER_SEND_TOPIC } from '@nessie/schemas'

import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { actorContextInTeam } from '../../src/run/pa-tools/access.js'
import { executeBuiltinTool } from '../../src/run/tools.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { withClients } from './clients-fixture.js'
import { COMMENT_SCOPES, withSocial } from './social-comment-fixture.js'
import { seedNewsletter } from './newsletter-follow-up-fixture.js'
import { admitLocalActor, runDatabaseTest } from './support.js'

const inTeam = (context: BuiltinToolRuntimeContext, teamId: string): BuiltinToolRuntimeContext => ({
  ...context,
  actorContext: actorContextInTeam(context.actorContext, teamId),
  channel: { ...context.channel, owningTeamId: teamId },
  consumedSources: createConsumedSourceSink(),
})

const siblingTeam = async (prisma: PrismaClient, organizationId: string, userId: string) => {
  const project = await prisma.project.create({ data: { organizationId, name: 'Sibling project' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Sibling team' } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId } })
  return team.id
}

const conversation = async (prisma: PrismaClient, organizationId: string, endpointId: string,
  label: string, state: 'needs_reply' | 'resolved' = 'needs_reply') => {
  const now = new Date()
  const stream = await prisma.commsStream.create({ data: {
    endpointId, externalStreamId: randomUUID(), customerAddress: label, customerDisplayName: label,
  } })
  const row = await prisma.commsConversation.create({ data: {
    organizationId, topic: label, state, latestMessageAt: now, oldestNeedsReplyAt: now,
    streams: { create: { streamId: stream.id } },
  } })
  await prisma.commsMessage.create({ data: {
    conversationId: row.id, streamId: stream.id, kind: 'inbound', body: label, occurredAt: now,
  } })
  return row.id
}

runDatabaseTest('Clients dispatch preserves endpoint/state/limit filters and refuses stale selected-team reads', async () => {
  await withClients(async (fixture) => {
    const { prisma, organizationId } = fixture
    await fixture.grant('on_request')
    await fixture.grant('on_request', fixture.instagramEndpointId)
    const endpoint = await prisma.commsEndpoint.findUniqueOrThrow({ where: { id: fixture.facebookEndpointId } })
    const otherTeamId = await siblingTeam(prisma, organizationId, fixture.memberId)
    const first = await conversation(prisma, organizationId, fixture.facebookEndpointId, 'Facebook pending')
    const anotherPending = await conversation(prisma, organizationId, fixture.facebookEndpointId, 'Facebook pending two')
    const resolved = await conversation(prisma, organizationId, fixture.facebookEndpointId, 'Facebook resolved', 'resolved')
    const second = await conversation(prisma, organizationId, fixture.instagramEndpointId, 'Instagram pending')
    const context = inTeam(fixture.toolContext({ wake: false }), endpoint.teamId)
    const before = await prisma.commsConversation.findMany({ where: { organizationId }, orderBy: { id: 'asc' } })

    const filtered = await executeBuiltinTool('clients_list', {
      endpointId: fixture.facebookEndpointId, state: 'needs_reply', limit: 1,
    }, context)
    assert.equal(filtered.success, true, filtered.output)
    assert.equal([first, anotherPending].filter(id => filtered.output.includes(id)).length, 1)
    assert.ok(!filtered.output.includes(second))
    assert.ok(!filtered.output.includes(resolved))
    const unfiltered = await executeBuiltinTool('clients_list', {}, context)
    assert.equal(unfiltered.success, true, unfiltered.output)
    for (const id of [first, anotherPending, second, resolved]) assert.ok(unfiltered.output.includes(id), id)

    // The same agent and grants remain valid in their home team. Changing the
    // selected team must not let that old agent context bring its data along.
    const stale = inTeam(context, otherTeamId)
    for (const [tool, args] of [
      ['clients_list', {}], ['clients_list', { endpointId: fixture.facebookEndpointId }],
      ['clients_read', { conversationId: first }],
      ['clients_handover', { conversationId: first, reason: 'Unrequested handover' }],
    ] as const) {
      const denied = await executeBuiltinTool(tool, args, stale)
      assert.equal(denied.success, false, `${tool}: ${denied.output}`)
      assert.ok(!denied.output.includes('Facebook pending'))
      assert.deepEqual(stale.consumedSources?.list(), [], 'foreign data was not stamped or returned')
    }
    assert.deepEqual(await prisma.commsConversation.findMany({ where: { organizationId }, orderBy: { id: 'asc' } }), before)
    assert.equal(await prisma.commsMessage.count({ where: { conversation: { organizationId }, kind: 'outbound' } }), 0)
    assert.equal(fixture.meta.callsTo('sendText').length + fixture.meta.callsTo('sendAttachment').length, 0)
  })
})

runDatabaseTest('social dispatch preserves explicit filters and excludes another managed team', async () => {
  await withSocial(async (fixture) => {
    const { prisma, organizationId, memberId } = fixture
    const own = await prisma.commsEndpoint.findUniqueOrThrow({ where: { id: fixture.facebookEndpointId } })
    const otherTeamId = await siblingTeam(prisma, organizationId, memberId)
    const connection = await prisma.commsMetaPageConnection.create({ data: {
      organizationId, teamId: otherTeamId, pageId: randomUUID(), pageName: 'Sibling page',
      connectedByUserId: memberId, grantedScopes: COMMENT_SCOPES, pageTasks: ['MESSAGING'], subscribedAt: new Date(),
    } })
    const foreign = await prisma.commsEndpoint.create({ data: {
      organizationId, teamId: otherTeamId, provider: 'facebook', externalAccountId: connection.pageId,
      label: 'Sibling page', address: 'facebook.example/sibling', status: 'active', metaPageConnectionId: connection.id,
      grants: { create: { userId: memberId, role: 'manager', grantedByUserId: memberId } },
    } })
    const now = new Date('2026-10-28T09:00:00.000Z')
    const comment = (endpointId: string, connectionId: string, postId: string, text: string,
      overrides: { answeredAt?: Date; createdAt?: Date } = {}) => prisma.commsMetaComment.create({ data: {
      organizationId, endpointId, connectionId, provider: 'facebook', externalPostId: postId,
      externalCommentId: randomUUID(), authorExternalId: randomUUID(), text, createdAt: now, ...overrides,
    } })
    const pending = await comment(own.id, own.metaPageConnectionId!, 'chosen-post', 'Chosen pending')
    const answered = await comment(own.id, own.metaPageConnectionId!, 'chosen-post', 'Chosen answered', { answeredAt: now })
    await comment(own.id, own.metaPageConnectionId!, 'other-post', 'Other post')
    await comment(own.id, own.metaPageConnectionId!, 'chosen-post', 'Too old', { createdAt: new Date('2026-10-20') })
    const sibling = await comment(foreign.id, connection.id, 'chosen-post', 'Sibling secret comment')
    const context = inTeam(fixture.toolContext({ personUserId: memberId }), own.teamId)
    const before = await prisma.commsMetaComment.findMany({ where: { organizationId }, orderBy: { id: 'asc' } })

    const filter = { endpointId: own.id, postId: 'chosen-post', since: '2026-10-27T00:00:00.000Z', limit: 10 }
    const filtered = await executeBuiltinTool('social_comments_list', { ...filter, unanswered: true }, context)
    assert.equal(filtered.success, true, filtered.output)
    assert.ok(filtered.output.includes('Chosen pending'))
    for (const text of ['Chosen answered', 'Other post', 'Too old', 'Sibling secret comment']) {
      assert.ok(!filtered.output.includes(text), text)
    }
    const allStates = await executeBuiltinTool('social_comments_list', { ...filter, unanswered: false }, context)
    assert.equal(allStates.success, true, allStates.output)
    assert.ok(allStates.output.includes('Chosen answered'), 'false must not turn into the unanswered-only filter')
    const one = await executeBuiltinTool('social_comments_list', { ...filter, unanswered: false, limit: 1 }, context)
    assert.equal(one.success, true, one.output)
    assert.equal([pending.text, answered.text].filter(text => one.output.includes(text)).length, 1)
    const unfiltered = await executeBuiltinTool('social_comments_list', {}, context)
    assert.equal(unfiltered.success, true, unfiltered.output)
    for (const text of ['Chosen pending', 'Chosen answered', 'Other post', 'Too old']) assert.ok(unfiltered.output.includes(text))
    assert.ok(!unfiltered.output.includes('Sibling secret comment'))

    const refusedContext = inTeam(context, own.teamId)
    const wrongEndpoint = await executeBuiltinTool('social_comments_list', { endpointId: foreign.id }, refusedContext)
    assert.equal(wrongEndpoint.success, false, wrongEndpoint.output)
    assert.deepEqual(refusedContext.consumedSources?.list(), [])
    for (const [tool, args] of [
      ['social_comment_reply', { commentId: sibling.externalCommentId!, text: 'Unrequested reply' }],
      ['social_comment_hide', { commentId: sibling.externalCommentId!, hidden: true }],
    ] as const) {
      const refused = await executeBuiltinTool(tool, args, refusedContext)
      assert.equal(refused.success, false, refused.output)
      assert.deepEqual(refusedContext.consumedSources?.list(), [])
    }
    assert.deepEqual(await prisma.commsMetaComment.findMany({ where: { organizationId }, orderBy: { id: 'asc' } }), before)
    assert.equal(fixture.meta.callsTo('replyToComment').length + fixture.meta.callsTo('setCommentHidden').length, 0)
  })
})

runDatabaseTest('newsletter dispatch keeps optional draft filtering and rejects another team without effects', async (t) => {
  const prisma = new PrismaClient()
  const seed = await seedNewsletter(prisma)
  t.after(async () => { await seed.cleanup(); await prisma.$disconnect() })
  await prisma.teamMember.create({ data: { teamId: seed.teamId, userId: seed.ownerId } })
  const otherTeamId = await siblingTeam(prisma, seed.organizationId, seed.ownerId)
  const campaign = (teamId: string, name: string, status: 'draft' | 'sent') => prisma.newsletterCampaign.create({ data: {
    organizationId: seed.organizationId, teamId, name, status,
    content: emptyNewsletterDocument() as unknown as Prisma.InputJsonValue,
  } })
  const first = await campaign(seed.teamId, 'Draft one', 'draft')
  const second = await campaign(seed.teamId, 'Draft two', 'draft')
  const sent = await campaign(seed.teamId, 'Already sent', 'sent')
  const foreign = await campaign(otherTeamId, 'Sibling secret campaign', 'draft')
  const actorContext = await admitLocalActor(prisma, AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: seed.ownerId, roles: ['owner'] },
    actionContext: { requestId: randomUUID() }, tenant: { organizationId: seed.organizationId, teamId: seed.teamId },
  }))
  const context = {
    actorContext, humanAuthorityAdmission: createUoaHumanAdmission(prisma, { uoaConfigured: false }),
    agentId: randomUUID(), agentKind: 'personal_assistant',
    channel: { id: randomUUID(), organizationId: seed.organizationId, owningTeamId: seed.teamId },
    consumedSources: createConsumedSourceSink(), prisma, ledgerIdentity: null,
    realtimeTransport: { publishWs: async () => undefined },
    run: { id: randomUUID(), interactive: true, messageId: randomUUID(), threadId: randomUUID() },
    runContext: {}, toolCallId: randomUUID(),
  } as unknown as BuiltinToolRuntimeContext
  const where = { organizationId: seed.organizationId }
  const before = await prisma.newsletterCampaign.findMany({ where, orderBy: { id: 'asc' } })

  const filtered = await executeBuiltinTool('newsletter_campaign_list', { status: 'draft', limit: 1 }, context)
  assert.equal(filtered.success, true, filtered.output)
  assert.equal([first.id, second.id].filter(id => filtered.output.includes(id)).length, 1)
  assert.ok(!filtered.output.includes(sent.id))
  assert.ok(!filtered.output.includes(foreign.id))
  const unfiltered = await executeBuiltinTool('newsletter_campaign_list', {}, context)
  assert.equal(unfiltered.success, true, unfiltered.output)
  for (const id of [first.id, second.id, sent.id]) assert.ok(unfiltered.output.includes(id), id)
  assert.ok(!unfiltered.output.includes(foreign.id))

  for (const [tool, args] of [
    ['newsletter_campaign_read', { campaignId: foreign.id }],
    ['newsletter_recipients_read', { campaignId: foreign.id }],
    ['newsletter_campaign_update', { campaignId: foreign.id, name: 'Unrequested change' }],
  ] as const) {
    const refused = await executeBuiltinTool(tool, args, context)
    assert.equal(refused.success, false, refused.output)
    assert.ok(!refused.output.includes('Sibling secret campaign'))
  }
  assert.deepEqual(await prisma.newsletterCampaign.findMany({ where, orderBy: { id: 'asc' } }), before)
  assert.equal(await prisma.newsletterRecipient.count({ where }), 0)
  assert.equal(await prisma.queueJob.count({ where: { topic: NEWSLETTER_SEND_TOPIC,
    OR: [first, second, sent, foreign].map(({ id }) => ({ payload: { path: ['campaignId'], equals: id } })),
  } }), 0)
})
