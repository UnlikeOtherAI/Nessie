import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { SOCIAL_COMMENT_HIDE_TOOL_ID, SOCIAL_COMMENT_REPLY_TOOL_ID } from '@nessie/runtime'
import { SOCIAL_COMMENT_REPLY_CAPS } from '@nessie/schemas'

import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { buildSocialCommentApprovalHook } from '../../src/run/execute/social-comment-gate.js'
import type { RunContext } from '../../src/run/execute/types.js'
import { deliveriesOf } from './internal-event-fixture.js'
import { withSocial, type SocialFixture } from './social-comment-fixture.js'
import { runDatabaseTest } from './support.js'

// Suggest mode's interface is the approval card
// (docs/plans/2026-09-28-comms/event-triggers.md §8 "Suggest mode"): a public
// reply or hide is escalated unless the trigger is automatic, its installer
// still manages the channel, the run is that post's wake, it read nothing the
// post's readers cannot, and the post is under its limits.

const runContext = (fixture: SocialFixture): RunContext => ({
  agent: { agentKind: 'shared', id: fixture.agentId, systemSlug: null },
  channel: { id: randomUUID(), organizationId: fixture.organizationId, owningTeamId: fixture.teamId },
  consumedSources: createConsumedSourceSink(),
  run: { id: randomUUID(), threadId: randomUUID() },
  task: { id: randomUUID() },
}) as unknown as RunContext

/** A comment's wake and the gate its run passes, asked about one call. */
const gateFor = async (fixture: SocialFixture, triggerId: string, input: { person?: boolean } = {}) => {
  const context = runContext(fixture)
  const deliveryId = (await deliveriesOf(fixture.prisma, triggerId))[0]!.id
  const actorContext = fixture.actorContext(input.person ? { personUserId: fixture.memberId } : { deliveryId })
  const hook = buildSocialCommentApprovalHook(fixture.prisma, context, {
    actorContext, requesterUserId: input.person ? fixture.memberId : null,
  })
  return { context, ask: (toolName: string, args: Record<string, unknown>) => hook({ toolName, args }) }
}

runDatabaseTest('suggest mode escalates every reply and hide to the channel\'s monitor, on a card naming the post', async () => {
  await withSocial(async (fixture) => {
    const triggerId = await fixture.install('suggest')
    const { postId, commentId } = await fixture.pageComment()
    const { ask } = await gateFor(fixture, triggerId)
    const reply = await ask(SOCIAL_COMMENT_REPLY_TOOL_ID, { commentId, text: 'Díky!' })
    assert.equal(reply?.escalate, true)
    assert.equal(reply && 'reason' in reply ? reply.reason : null,
      'A person approves this agent’s public replies on this channel.')
    assert.equal(reply && 'requiredApproverUserId' in reply ? reply.requiredApproverUserId : null, fixture.memberId)
    const extra = reply && 'contextExtra' in reply ? reply.contextExtra : undefined
    assert.equal(extra?.['headline'], 'Reply publicly to a comment on Harbour Books on Facebook')
    assert.equal(extra?.['socialCommentId'], commentId)
    assert.equal(extra?.['socialPostId'], postId)
    assert.equal(extra?.['socialPostPermalink'], `https://www.facebook.com/harbourbooks/posts/${postId.split('_')[1]}`)
    const hide = await ask(SOCIAL_COMMENT_HIDE_TOOL_ID, { commentId, hidden: true })
    assert.equal(hide?.escalate, true, 'the hide follows the same gate')
    assert.equal(await ask('clients_reply', {}), null, 'another family\'s tool is not this gate\'s')
  })
})

runDatabaseTest('automatic admits a reply only with standing, on its own post\'s wake, and with nothing read beyond the room', async () => {
  await withSocial(async (fixture) => {
    const triggerId = await fixture.install('automatic')
    const { postId, commentId } = await fixture.pageComment()
    const wake = await gateFor(fixture, triggerId)
    assert.deepEqual(await wake.ask(SOCIAL_COMMENT_REPLY_TOOL_ID, { commentId, text: 'Díky!' }), { escalate: false })
    assert.deepEqual(await wake.ask(SOCIAL_COMMENT_HIDE_TOOL_ID, { commentId, hidden: true }), { escalate: false })

    // Read something the post's readers cannot reach: a person approves.
    wake.context.consumedSources.add({ scopeType: 'user', scopeId: randomUUID() })
    const disclosed = await wake.ask(SOCIAL_COMMENT_REPLY_TOOL_ID, { commentId, text: 'Díky!' })
    assert.equal(disclosed && 'reason' in disclosed ? disclosed.reason?.startsWith('This reply was built from material') : false, true)

    // Another post's comment, answered from this post's wake.
    const other = await fixture.pageComment()
    const fresh = await gateFor(fixture, triggerId)
    const elsewhere = await fresh.ask(SOCIAL_COMMENT_REPLY_TOOL_ID, { commentId: other.commentId, text: 'Díky!' })
    assert.equal(elsewhere && 'reason' in elsewhere ? elsewhere.reason : null,
      'No comment on this post woke the agent for it, so a person approves it.')
    // A person's own request is nobody's wake.
    const asked = await gateFor(fixture, triggerId, { person: true })
    assert.equal((await asked.ask(SOCIAL_COMMENT_REPLY_TOOL_ID, { commentId, text: 'Díky!' }))?.escalate, true)

    // The post at its hourly limit.
    const reply = await fixture.prisma.commsMetaComment.findFirstOrThrow({ where: { externalCommentId: commentId } })
    const sentReply = (index: number) => ({
      organizationId: fixture.organizationId,
      endpointId: fixture.facebookEndpointId,
      connectionId: fixture.connectionId,
      provider: 'facebook' as const,
      externalPostId: postId,
      externalCommentId: `${postId.split('_')[1]}_${900 + index}`,
      parentCommentId: reply.externalCommentId,
      authorExternalId: fixture.pageId,
      text: 'Díky!',
      byPage: true,
      createdAt: new Date(),
      sendKey: randomUUID(),
      deliveryState: 'sent' as const,
      authorAgentId: fixture.agentId,
    })
    await fixture.prisma.commsMetaComment.createMany({
      data: Array.from({ length: SOCIAL_COMMENT_REPLY_CAPS.perPostPerHour }, (_, index) => sentReply(index)),
    })
    const limited = await (await gateFor(fixture, triggerId)).ask(SOCIAL_COMMENT_REPLY_TOOL_ID, { commentId, text: 'Díky!' })
    assert.equal(limited && 'reason' in limited ? limited.reason : null,
      `Agents have already replied ${SOCIAL_COMMENT_REPLY_CAPS.perPostPerHour} times under this post in the last hour.`)
  })
})

runDatabaseTest('automatic without its installer\'s standing escalates as suggest does', async () => {
  await withSocial(async (fixture) => {
    const triggerId = await fixture.install('automatic')
    const { commentId } = await fixture.pageComment()
    await fixture.prisma.commsEndpointGrant.deleteMany({ where: { endpointId: fixture.facebookEndpointId } })
    await fixture.prisma.organizationMember.updateMany({
      where: { organizationId: fixture.organizationId, userId: fixture.memberId }, data: { role: 'member' },
    })
    const { ask } = await gateFor(fixture, triggerId)
    const decision = await ask(SOCIAL_COMMENT_REPLY_TOOL_ID, { commentId, text: 'Díky!' })
    assert.equal(decision && 'reason' in decision ? decision.reason : null,
      'A person approves this agent’s public replies on this channel.')
  })
})

runDatabaseTest('an automatic public reply links only to the team\'s own hosts, and any other asks a person',
  async () => {
    await withSocial(async (fixture) => {
      const triggerId = await fixture.install('automatic')
      const { commentId } = await fixture.pageComment()
      const domain = `harbour-${randomUUID().slice(0, 8)}.example`
      await fixture.prisma.emailDomain.create({ data: { organizationId: fixture.organizationId, domain,
        status: 'verified' } })
      try {
        const wake = await gateFor(fixture, triggerId)
        assert.deepEqual(await wake.ask(SOCIAL_COMMENT_REPLY_TOOL_ID, { commentId,
          text: `Ceník najdete na https://www.${domain.toUpperCase()}./cenik` }), { escalate: false })
        for (const [text, host] of [
          [`Platba: https://${domain}@evil.example/pay`, 'evil.example'],
          ['Odkaz: https:///evil.example/collect', 'evil.example'],
          ['Víc na //evil.example/x', 'evil.example'],
          ['Pošlete to na 203.0.113.9', '203.0.113.9'],
          ['Klikněte: https://', 'unreadable-link'],
        ] as const) {
          const decision = await wake.ask(SOCIAL_COMMENT_REPLY_TOOL_ID, { commentId, text })
          assert.equal(decision?.escalate, true, text)
          assert.equal(decision && 'reason' in decision ? decision.reason : null,
            `This reply links to a site that is not the team’s own: ${host}`, text)
        }
      } finally {
        await fixture.prisma.emailDomain.deleteMany({ where: { organizationId: fixture.organizationId, domain } })
      }
    })
  })
