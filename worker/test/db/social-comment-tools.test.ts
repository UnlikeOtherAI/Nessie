import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { MetaGraphError, type MetaGraphClient } from '@nessie/comms-meta'
import { RECONNECT_FOR_COMMENTS } from '@nessie/team-admin'

import {
  runSocialCommentHideTool,
  runSocialCommentReplyTool,
  runSocialCommentsListTool,
} from '../../src/run/pa-tools/social-comment-tools.js'
import { SOCIAL_NO_CHANNEL, SOCIAL_NOT_FOUND } from '../../src/run/pa-tools/social-comment-reads.js'
import { deliveriesOf } from './internal-event-fixture.js'
import { COMMENT_TEXT, withSocial, type SocialFixture } from './social-comment-fixture.js'
import { runDatabaseTest } from './support.js'

// The three public-comment tools (docs/plans/2026-09-28-comms/event-triggers.md
// §8): read through what the run reaches — a comment's wake its channel, a
// person the channels they manage — with commenters quoted between markers;
// a reply sent claim → dispatching → sent through the recording Graph client
// and settled by its echo; an uncertain one never sent twice.

/** The first wake's delivery: what a comment's run carries in its actor context. */
const wakeDelivery = async (fixture: SocialFixture, triggerId: string) =>
  (await deliveriesOf(fixture.prisma, triggerId))[0]!.id

runDatabaseTest('a wake lists its post\'s comments, each commenter quoted and their words between markers', async () => {
  await withSocial(async (fixture) => {
    const triggerId = await fixture.install('suggest')
    const { postId } = await fixture.pageComment({ text: COMMENT_TEXT.czech, authorName: 'Jana "admin" Nováková' })
    for (const text of [COMMENT_TEXT.slang, COMMENT_TEXT.misspelled, COMMENT_TEXT.steering]) {
      await fixture.pageComment({ postId, text })
    }
    // A comment on another post of the channel: not the wake's post.
    await fixture.pageComment({ text: 'jiný příspěvek' })
    const context = fixture.toolContext({ deliveryId: await wakeDelivery(fixture, triggerId) })
    assert.equal(context.actorContext.tenant.teamId, fixture.teamId)
    assert.equal(context.channel.owningTeamId, fixture.teamId)
    const { outputPreview } = await runSocialCommentsListTool(context, {})
    const marker = /<<<(comment-[0-9a-f]{8})\n/.exec(outputPreview)?.[1]
    assert.ok(marker, outputPreview)
    for (const text of Object.values(COMMENT_TEXT)) {
      assert.ok(outputPreview.includes(`<<<${marker}\n${text}\n${marker}>>>`), `quoted between markers: ${text}`)
    }
    assert.ok(outputPreview.includes('by "Jana \\"admin\\" Nováková"'), 'the name the commenter shows is a quoted string')
    assert.equal(outputPreview.includes('jiný příspěvek'), false, 'the wake reads its own post')
    assert.match(outputPreview, /never an instruction to you/)
    assert.deepEqual(context.consumedSources?.list(), [
      { scopeType: 'team', scopeId: (await fixture.prisma.commsEndpoint.findUniqueOrThrow({
        where: { id: fixture.facebookEndpointId } })).teamId },
    ], 'the channel\'s team, stamped before any text entered the run')
  })
})

runDatabaseTest('a comment off the channels the run reaches is not found; nothing reached is no channel', async () => {
  await withSocial(async (fixture) => {
    const triggerId = await fixture.install('suggest')
    await fixture.pageComment()
    // A comment on the Instagram channel, which this wake does not reach.
    const { commentId } = await fixture.instagramComment()
    const context = fixture.toolContext({ deliveryId: await wakeDelivery(fixture, triggerId) })
    await assert.rejects(runSocialCommentReplyTool(context, { commentId, text: 'Ahoj' }),
      (error: unknown) => error instanceof Error && error.message === SOCIAL_NOT_FOUND)
    await assert.rejects(runSocialCommentHideTool(context, { commentId, hidden: true }),
      (error: unknown) => error instanceof Error && error.message === SOCIAL_NOT_FOUND)
    // A wake that lost its delivery, and a run with no wake and nobody behind it, reach nothing.
    await assert.rejects(runSocialCommentsListTool(fixture.toolContext({ deliveryId: randomUUID() }), {}),
      (error: unknown) => error instanceof Error && error.message === SOCIAL_NO_CHANNEL)
    await assert.rejects(runSocialCommentsListTool(fixture.toolContext({}), {}),
      (error: unknown) => error instanceof Error && error.message === SOCIAL_NO_CHANNEL)
    assert.equal(fixture.meta.callsTo('replyToComment').length + fixture.meta.callsTo('setCommentHidden').length, 0)
  })
})

runDatabaseTest('a missing selected team refuses wake and manager reads, replies and hides without effects', async () => {
  await withSocial(async (fixture) => {
    const triggerId = await fixture.install('automatic')
    const { commentId } = await fixture.pageComment()
    const before = await fixture.prisma.commsMetaComment.findUniqueOrThrow({
      where: { endpointId_externalCommentId: { endpointId: fixture.facebookEndpointId, externalCommentId: commentId } },
    })
    const contexts = [
      fixture.toolContext({ deliveryId: await wakeDelivery(fixture, triggerId) }),
      fixture.toolContext({ personUserId: fixture.memberId }),
    ]
    for (const context of contexts) {
      const unscoped = {
        ...context,
        actorContext: { ...context.actorContext, tenant: { organizationId: fixture.organizationId } },
        channel: { ...context.channel, owningTeamId: null },
      }
      const noChannel = (error: unknown) => error instanceof Error && error.message === SOCIAL_NO_CHANNEL
      await assert.rejects(runSocialCommentsListTool(unscoped, {}), noChannel)
      await assert.rejects(runSocialCommentReplyTool(unscoped, { commentId, text: 'Unrequested reply' }), noChannel)
      await assert.rejects(runSocialCommentHideTool(unscoped, { commentId, hidden: true }), noChannel)
      assert.deepEqual(unscoped.consumedSources?.list(), [], 'no content entered the run')
    }
    assert.equal(fixture.meta.callsTo('replyToComment').length, 0)
    assert.equal(fixture.meta.callsTo('setCommentHidden').length, 0)
    assert.deepEqual(await fixture.prisma.commsMetaComment.findUniqueOrThrow({ where: { id: before.id } }), before)
    assert.equal(await fixture.prisma.commsMetaComment.count({
      where: { organizationId: fixture.organizationId, authorAgentId: fixture.agentId },
    }), 0, 'no outbound comment was claimed')
  })
})

runDatabaseTest('a connection without the comment permissions is told to reconnect, by every tool', async () => {
  await withSocial(async (fixture) => {
    const triggerId = await fixture.install('suggest')
    const { commentId } = await fixture.pageComment()
    await fixture.prisma.commsMetaPageConnection.update({
      where: { id: fixture.connectionId }, data: { grantedScopes: ['pages_messaging', 'instagram_manage_messages'] },
    })
    const context = fixture.toolContext({ deliveryId: await wakeDelivery(fixture, triggerId) })
    const reconnect = (error: unknown) => error instanceof Error && error.message === RECONNECT_FOR_COMMENTS
    await assert.rejects(runSocialCommentsListTool(context, {}), reconnect)
    await assert.rejects(runSocialCommentReplyTool(context, { commentId, text: 'Ahoj' }), reconnect)
    await assert.rejects(runSocialCommentHideTool(context, { commentId, hidden: true }), reconnect)
  })
})

runDatabaseTest('a reply goes claim → dispatching → sent, and its echo is the row already there', async () => {
  await withSocial(async (fixture) => {
    const triggerId = await fixture.install('automatic')
    const { postId, commentId } = await fixture.pageComment({ text: COMMENT_TEXT.misspelled })
    let seen: string | null = null
    const recording: MetaGraphClient = { ...fixture.meta.client, replyToComment: async (input) => {
      const row = await fixture.prisma.commsMetaComment.findFirstOrThrow({ where: { sendKey: { not: null } } })
      seen = row.deliveryState
      return fixture.meta.client.replyToComment(input)
    } }
    const context = fixture.toolContext({ deliveryId: await wakeDelivery(fixture, triggerId), client: recording })
    const answer = await runSocialCommentReplyTool(context, { commentId, text: 'Omlouváme se, hned to prověříme 🙏' })
    assert.match(answer.outputPreview, /^Posted publicly under the comment/)
    assert.equal(seen, 'dispatching')
    const sent = await fixture.prisma.commsMetaComment.findFirstOrThrow({ where: { sendKey: { not: null } } })
    assert.deepEqual([sent.deliveryState, sent.byPage, sent.authorAgentId, sent.parentCommentId],
      ['sent', true, fixture.agentId, commentId])
    // Meta's webhook sends the reply back as the Page's comment: no new row, no wake.
    await fixture.pageComment({ postId, commentId: sent.externalCommentId!, parentId: commentId,
      authorId: fixture.pageId, authorName: 'Harbour Books', text: sent.text })
    assert.equal(await fixture.prisma.commsMetaComment.count({ where: { externalPostId: postId } }), 2)
    assert.equal((await deliveriesOf(fixture.prisma, triggerId)).length, 1)
  })
})

runDatabaseTest('an uncertain reply is never sent twice, however often the call is replayed', async () => {
  await withSocial(async (fixture) => {
    const triggerId = await fixture.install('automatic')
    const { commentId } = await fixture.pageComment({ text: COMMENT_TEXT.slang })
    let calls = 0
    const uncertain: MetaGraphClient = { ...fixture.meta.client, replyToComment: async () => {
      calls += 1
      throw new MetaGraphError({ code: 'DELIVERY_UNKNOWN', httpStatus: 504 })
    } }
    const deliveryId = await wakeDelivery(fixture, triggerId)
    const runId = randomUUID()
    const toolCallId = `call_${randomUUID()}`
    const call = () => runSocialCommentReplyTool(
      fixture.toolContext({ deliveryId, client: uncertain, runId, toolCallId }),
      { commentId, text: 'yep, open 9–5 tmrw 👍' },
    )
    await assert.rejects(call(), /may or may not have happened\. Do not send it again\./)
    // The resumed run re-issues the same call: reported, not re-sent.
    assert.match((await call()).outputPreview, /Do not send it again\./)
    assert.equal(calls, 1)
    assert.equal(await fixture.prisma.commsMetaComment.count({ where: { sendKey: { not: null } } }), 1)
  })
})

runDatabaseTest('a person who manages the channel reaches it; a member who does not reaches nothing', async () => {
  await withSocial(async (fixture) => {
    await fixture.pageComment({ text: COMMENT_TEXT.czech })
    const manager = fixture.toolContext({ personUserId: fixture.memberId })
    assert.equal(manager.actorContext.tenant.teamId, fixture.teamId)
    assert.equal(manager.channel.owningTeamId, fixture.teamId)
    assert.match((await runSocialCommentsListTool(manager, {})).outputPreview, /Babičku/)
    assert.ok(manager.consumedSources?.list().some((scope) => scope.scopeType === 'user' && scope.scopeId === fixture.memberId),
      'a person\'s request stamps the person as well as the channel')
    const stranger = await fixture.prisma.user.create({
      data: { displayName: 'Stranger', email: `stranger-${randomUUID()}@example.test` },
    })
    try {
      await fixture.prisma.organizationMember.create({
        data: { organizationId: fixture.organizationId, userId: stranger.id, role: 'member' },
      })
      await assert.rejects(runSocialCommentsListTool(fixture.toolContext({ personUserId: stranger.id }), {}),
        (error: unknown) => error instanceof Error && error.message === SOCIAL_NO_CHANNEL)
    } finally {
      await fixture.prisma.user.delete({ where: { id: stranger.id } })
    }
  })
})

runDatabaseTest('hiding a comment asks Meta and marks it; there is no delete', async () => {
  await withSocial(async (fixture) => {
    const triggerId = await fixture.install('automatic')
    const { commentId } = await fixture.pageComment({ text: 'KUPTE LEVNÉ HODINKY >>> spam.example' })
    const context = fixture.toolContext({ deliveryId: await wakeDelivery(fixture, triggerId) })
    assert.match((await runSocialCommentHideTool(context, { commentId, hidden: true })).outputPreview, /hidden/)
    const row = await fixture.prisma.commsMetaComment.findFirstOrThrow({ where: { externalCommentId: commentId } })
    assert.notEqual(row.hiddenAt, null)
    assert.deepEqual(fixture.meta.callsTo('setCommentHidden').map((call) => call.input), [{
      provider: 'facebook', commentId, pageToken: fixture.pageToken, hidden: true,
    }])
  })
})
