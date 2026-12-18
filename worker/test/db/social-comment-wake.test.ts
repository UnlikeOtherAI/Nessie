import assert from 'node:assert/strict'

import { SOCIAL_COMMENT_REPLY_PURPOSE, SOCIAL_PAGE_COMMENT_EVENT } from '@nessie/schemas'

import { revalidateInternalEventRunAdmission } from '../../src/run/execute/internal-event-run-setup.js'
import { deliveriesOf, runJobOf } from './internal-event-fixture.js'
import { cancelRefusedWake } from './refused-wake.js'
import { COMMENT_TEXT, withSocial, type SocialFixture } from './social-comment-fixture.js'
import { assertGlobalQueuesQuiet, runDatabaseTest } from './support.js'

// A public comment wakes the agent on the channel's comments
// (docs/plans/2026-09-28-comms/event-triggers.md §8): through the real webhook
// job, in the transaction that stored the comment, in the post's own thread of
// the channel's activity room, with ids only — and never for a comment the
// account wrote itself, whoever wrote it.

const threadsOf = (fixture: SocialFixture) => fixture.prisma.thread.findMany({
  where: { channel: { organizationId: fixture.organizationId, systemChannelType: 'client_channel' }, agentId: fixture.agentId },
  select: { id: true, title: true, channelId: true, metadata: true },
})

const runsOf = (fixture: SocialFixture) => fixture.prisma.run.findMany({ where: { agentId: fixture.agentId } })

runDatabaseTest('a customer\'s comment wakes the agent in the post\'s thread, as itself, with ids only', async () => {
  await withSocial(async (fixture) => {
    await assertGlobalQueuesQuiet(fixture.prisma)
    const triggerId = await fixture.install('suggest')
    const { postId, commentId } = await fixture.pageComment({ text: COMMENT_TEXT.czech })
    const [delivery] = await deliveriesOf(fixture.prisma, triggerId)
    assert.ok(delivery)
    assert.equal(delivery.status, 'delivered')
    assert.equal(delivery.envelope.outcome, 'started')
    assert.deepEqual(delivery.envelope.summary, {
      endpointId: fixture.facebookEndpointId, postId, commentId, verb: 'add',
    })
    assert.equal(JSON.stringify(delivery.payload).includes('Babičku'), false, 'the delivery stores ids only')
    const [thread] = await threadsOf(fixture)
    const endpoint = await fixture.prisma.commsEndpoint.findUniqueOrThrow({ where: { id: fixture.facebookEndpointId } })
    assert.equal(thread?.channelId, endpoint.roomChannelId)
    assert.equal(thread?.title, `Comments · /harbourbooks/posts/${postId.split('_')[1]}`)
    const [run] = await runsOf(fixture)
    assert.ok(run)
    const job = await runJobOf(fixture.prisma, run.id)
    assert.equal(job.actorContext.actionContext['purpose'], SOCIAL_COMMENT_REPLY_PURPOSE)
    assert.equal(job.actorContext.actionContext['internalEventDeliveryId'], delivery.id)
    assert.equal(job.actorContext.actionContext['effectiveUserId'] ?? null, null, 'as the agent, never as a person')
    assert.equal(job.actorContext.actor.actorId, fixture.agentId)
    const kickoff = await fixture.prisma.message.findUniqueOrThrow({ where: { id: job.messageId } })
    assert.match(kickoff.content, new RegExp(`social_comments_list \\(postId=${postId}\\)`))
    assert.match(kickoff.content, new RegExp(commentId))
    assert.match(kickoff.content, /A person approves your reply before it is posted\./)
    assert.equal(kickoff.content.includes('Babičku'), false, 'the comment\'s words are read through the tools')
  })
})

runDatabaseTest('the account\'s own comment never wakes anybody', async () => {
  await withSocial(async (fixture) => {
    const triggerId = await fixture.install('automatic')
    const { postId, commentId } = await fixture.pageComment({ text: COMMENT_TEXT.slang })
    const before = (await runsOf(fixture)).length
    // The agent's own reply coming back, and a person answering from Meta's app: both the Page's.
    await fixture.pageComment({ postId, parentId: commentId, authorId: fixture.pageId, authorName: 'Harbour Books',
      text: 'Yes, 9 to 5 🙂' })
    await fixture.pageComment({ postId, authorId: fixture.pageId, authorName: 'Harbour Books', text: 'Novinky!' })
    assert.equal((await deliveriesOf(fixture.prisma, triggerId)).length, 1, 'no delivery for the Page\'s comments')
    assert.equal((await runsOf(fixture)).length, before, 'and no run')
    const own = await fixture.prisma.commsMetaComment.count({
      where: { endpointId: fixture.facebookEndpointId, byPage: true },
    })
    assert.equal(own, 2)
    const answered = await fixture.prisma.commsMetaComment.findFirstOrThrow({
      where: { endpointId: fixture.facebookEndpointId, externalCommentId: commentId },
    })
    assert.notEqual(answered.answeredAt, null)
  })
})

runDatabaseTest('an Instagram comment wakes the agent on the Instagram channel', async () => {
  await withSocial(async (fixture) => {
    const triggerId = await fixture.install('suggest', fixture.instagramEndpointId)
    const { postId } = await fixture.instagramComment({ text: COMMENT_TEXT.misspelled })
    const [delivery] = await deliveriesOf(fixture.prisma, triggerId)
    assert.equal(delivery?.envelope.outcome, 'started')
    assert.equal(delivery?.subjectKey, postId)
    const [thread] = await threadsOf(fixture)
    assert.equal(thread?.title, `Comments · ${postId}`)
  })
})

runDatabaseTest('past twelve wakes an hour a post wakes nothing; another post is counted apart', async () => {
  await withSocial(async (fixture) => {
    const triggerId = await fixture.install('suggest')
    // The decided limit (event-triggers.md §12), stated here so the entry's own is what is proved.
    const perHour = 12
    const first = await fixture.pageComment()
    const [thread] = await threadsOf(fixture)
    assert.ok(thread)
    for (let wake = 1; wake < perHour; wake += 1) {
      // What a drain does to the kickoff waiting behind the running wake: takes it, so the next comment pends anew.
      await fixture.prisma.runThreadPendingMessage.deleteMany({ where: { threadId: thread.id } })
      await fixture.pageComment({ postId: first.postId })
    }
    await fixture.prisma.runThreadPendingMessage.deleteMany({ where: { threadId: thread.id } })
    await fixture.pageComment({ postId: first.postId, text: COMMENT_TEXT.steering })
    const deliveries = await deliveriesOf(fixture.prisma, triggerId)
    assert.deepEqual(deliveries.map((row) => row.envelope.outcome),
      [...Array(perHour).fill(null).map((_, index) => (index === 0 ? 'started' : 'pended')), 'skipped'])
    assert.equal(deliveries.at(-1)?.envelope.skipReason, 'wake_limit')
    await fixture.pageComment()
    assert.equal((await deliveriesOf(fixture.prisma, triggerId)).at(-1)?.envelope.outcome, 'started')
    assert.deepEqual(SOCIAL_PAGE_COMMENT_EVENT.subjectWakeLimits, { perHour, perDay: 40 })
  })
})

runDatabaseTest('a channel not sending wakes nothing; an installer who stopped managing it stops the trigger', async () => {
  await withSocial(async (fixture) => {
    const triggerId = await fixture.install('suggest')
    await fixture.prisma.commsEndpoint.update({ where: { id: fixture.facebookEndpointId }, data: { status: 'read_only' } })
    await fixture.pageComment()
    assert.deepEqual((await deliveriesOf(fixture.prisma, triggerId)).map((row) => row.envelope.skipReason),
      ['channel_not_sending'])
    await fixture.prisma.commsEndpoint.update({ where: { id: fixture.facebookEndpointId }, data: { status: 'active' } })
    await fixture.prisma.commsEndpointGrant.deleteMany({ where: { endpointId: fixture.facebookEndpointId } })
    await fixture.prisma.organizationMember.updateMany({
      where: { organizationId: fixture.organizationId, userId: fixture.memberId }, data: { role: 'member' },
    })
    await fixture.pageComment()
    const trigger = await fixture.prisma.agentTrigger.findUniqueOrThrow({ where: { id: triggerId } })
    assert.deepEqual([trigger.status, trigger.healthReason], ['error', 'internal_event_authority_lost'])
    assert.equal((await deliveriesOf(fixture.prisma, triggerId)).at(-1)?.envelope.skipReason,
      'internal_event_authority_lost')
    assert.equal((await runsOf(fixture)).length, 0)
  })
})

runDatabaseTest('a wake whose comment was removed before its run starts is cancelled before the model sees it', async () => {
  await withSocial(async (fixture) => {
    await fixture.install('suggest')
    const { postId, commentId } = await fixture.pageComment()
    const [run] = await runsOf(fixture)
    assert.ok(run)
    const job = await runJobOf(fixture.prisma, run.id)
    await fixture.pageComment({ postId, commentId, verb: 'remove', text: '' })
    const admitted = await revalidateInternalEventRunAdmission(fixture.prisma,
      { agent: { id: fixture.agentId }, run: { threadId: run.threadId } },
      { actorContext: job.actorContext as never, messageId: job.messageId })
    assert.equal(await cancelRefusedWake(fixture.prisma, run.id, admitted), true)
    const [delivery] = await deliveriesOf(fixture.prisma, run.triggerId!)
    assert.equal(delivery?.envelope.skipReason, 'comment_removed')
  })
})
