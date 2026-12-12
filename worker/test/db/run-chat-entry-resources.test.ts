import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { claimSteeringMessages, drainPendingThreadMessages } from '@nessie/db'
import { ensurePersonalAssistantHome } from '@nessie/team-admin'
import { createUoaHumanAdmission, type DecisionModelClient } from '@nessie/runtime'
import { requireVoiceOccurrence } from '../../../api/src/services/voice/voice-occurrence.js'
import { assertConversationVoiceAuthority } from '../../src/run/execute/conversation-voice-authority.js'
import { setupChatResources } from './run-chat-resource-fixture.js'
import { runDatabaseTest } from './support.js'

runDatabaseTest('authenticated conversation entries retain the speaker and the native document reader', async t => {
  const s = await setupChatResources(t)
  for (const arm of ['allow', 'deny'] as const) {
    if (s.exact && arm === 'deny') await s.revokePageGrant()
    await t.test(arm, sub => checkEntries(sub, s, arm))
  }
})

async function checkEntries(t: TestContext, s: Awaited<ReturnType<typeof setupChatResources>>, arm: 'allow' | 'deny') {
  const { prisma, scope, ordinary, personal } = s
  const { organizationId, channelId, teamId, userId } = scope
  const thread = () => prisma.thread.create({ data: { channelId } })
  const reply = async (label: string, message: string, recipient = ordinary) => {
    const run = await s.findRun(message, recipient.agentId)
    if (await s.observe(label, run.id, recipient, message, arm)) await s.finish(run.id)
  }
  if (!s.exact) {
    for (const label of ['text', 'mcp-text'] as const) await t.test(label, async () => {
      const room = await thread()
      const content = '„@PA“ je citát; mrkni pls na zmněny v doksu.'
      const message = label === 'mcp-text' ? await s.mcpSend(room.id, content)
        : (await s.post(`/api/v1/messaging/threads/${room.id}/messages`, { content })).message.id
      let calls = 0
      const decision: DecisionModelClient = { evaluate: async input => {
        calls++
        assert.equal(input.state.latest_message, content)
        assert.ok(input.questions.agent!.criteria[ordinary.agentId])
        return { engagement: { type: 'choice', choice: 'reply', probabilities: { reply: 1 } },
          agent: { type: 'choice', choice: ordinary.agentId, probabilities: { [ordinary.agentId]: 1 } } }
      } }
      await s.dispatch(message, [ordinary], decision)
      assert.equal(calls, 1)
      await reply(label, message)
    })
    if (arm === 'deny') await t.test('selected human and withdrawn sender are never sent to engagement', async () => {
      const room = await thread()
      const url = `/api/v1/messaging/threads/${room.id}/messages`
      let calls = 0
      const decision: DecisionModelClient = { evaluate: async () => { calls++; return {} } }
      const selected = await s.post(url, { content: '@Fixture PA member koukni pls.',
        channelMentionUserIds: [personal.principalUserId] })
      await s.dispatch(selected.message.id, [], decision)
      assert.equal(calls, 0)
      const { message } = await s.post(url, { content: 'zpráva s @textem' })
      const unavailable = createUoaHumanAdmission(prisma)
      unavailable.prepare = async () => ({ decision: { status: 'unavailable' } })
      await assert.rejects(s.dispatch(message.id, [], decision, unavailable), /is unavailable/)
      assert.equal(calls, 0)
      const membership = await prisma.teamMember.delete({ where: { teamId_userId: { teamId, userId } } })
      try {
        await assert.rejects(s.dispatch(message.id, [], decision), /authorize it again/)
      } finally {
        await prisma.teamMember.create({ data: membership })
      }
      assert.equal(calls, 0)
      assert.equal(await prisma.run.count({ where: { triggerMessageId: { in: [selected.message.id, message.id] } } }), 0)
    })
    await t.test('bound conversation creation', async () => {
      const result = await s.post(`/api/v1/agents/${ordinary.agentId}/conversations`, {
        channelId, message: 'Podívej se na stránky.', clientMessageId: randomUUID(),
      })
      await s.dispatch(result.message.id, [ordinary])
      await reply('bound', result.message.id)
    })
    await t.test('private assistant DM', async () => {
      const dm = await ensurePersonalAssistantHome(prisma, { organizationId, userId, teamId, agentId: personal.agentId })
      const recipient = { agentId: personal.agentId }
      const message = await s.send(dm.threadId, [recipient])
      await s.dispatch(message, [recipient])
      await reply('dm', message, recipient)
    })
    await t.test('reply in a room thread', async () => {
      const room = await thread()
      const root = await s.send(room.id, [])
      const message = await s.send(room.id, [ordinary], root)
      assert.equal((await prisma.message.findUniqueOrThrow({ where: { id: message } })).rootMessageId, root)
      await s.dispatch(message, [ordinary])
      await reply('thread', message)
    })
  }
  await t.test('two recipients of one message include a member’s personal assistant', async () => {
    const room = await thread()
    const recipients = [ordinary, personal]
    const message = await s.send(room.id, recipients)
    await s.dispatch(message, recipients)
    await s.dispatch(message, recipients)
    assert.equal(await prisma.run.count({ where: { triggerMessageId: message } }), 2)
    await reply('multiple-shared', message, ordinary)
    if (!s.exact) await reply('multiple-personal', message, personal)
  })
  if (!s.exact) {
    await t.test('shared personal assistant presence independently addressed', async () => {
      const room = await thread()
      const message = await s.send(room.id, [s.ownPersonal])
      await s.dispatch(message, [s.ownPersonal])
      await reply('presence', message, s.ownPersonal)
    })
    await t.test('another member’s PA keeps its own resource comparator', async () => {
      const room = await thread()
      const message = await s.send(room.id, [personal])
      await s.dispatch(message, [personal])
      await reply('other-presence', message, personal)
    })
  }
  await t.test('a busy recipient drains a follow-up and consumes a steer in its original exchange', async () => {
    const room = await thread()
    const slot = { agentId: ordinary.agentId, threadId: room.id }
    const first = await s.send(room.id, [ordinary])
    await s.dispatch(first, [ordinary])
    const busy = await s.findRun(first)
    const next = await s.send(room.id, [ordinary])
    await s.dispatch(next, [ordinary])
    assert.equal(await drainPendingThreadMessages(prisma, slot), null)
    await s.finish(busy.id)
    const drained = await drainPendingThreadMessages(prisma, slot)
    assert.ok(drained)
    if (s.exact) {
      const claim = await s.claimForSteer(drained)
      assert.equal(claim.claimed, true)
    } else await s.observe('pending', drained, ordinary, next, arm)
    const steer = await s.send(room.id, [ordinary])
    await s.dispatch(steer, [ordinary])
    const pending = await prisma.runThreadPendingMessage.findFirstOrThrow({ where: { messageId: steer } })
    const job = await s.queuedPayload(drained)
    const claimed = await prisma.$transaction(tx => claimSteeringMessages(tx, { ...slot, runId: drained,
      requesterUserId: userId, exchangeRootMessageId: null, taskId: job.taskId, seqs: [pending.seq] }))
    assert.deepEqual(claimed.map(row => row.messageId), [steer])
    await s.observe('steer', drained, ordinary, steer, arm)
    await s.finish(drained)
  })
  await t.test('an accepted voice handoff uses the original call and conversation', async () => {
    const room = await prisma.thread.create({ data: { channelId, agentId: ordinary.agentId, startedByUserId: userId } })
    const device = await prisma.voiceInstallation.create({ data: { organizationId, userId, platform: 'web' } })
    const call = await prisma.voiceSession.create({ data: { organizationId, userId, channelId, threadId: room.id,
      agentId: ordinary.agentId, installationId: device.id, ledgerSessionId: randomUUID(), model: 'fixture',
      maxToolCalls: 4, maxDurationMs: 60_000, credentialExpiresAt: new Date(Date.now() + 60_000) } })
    await requireVoiceOccurrence(prisma, s.owner, call, true)
    const { messageId } = await s.post(`/api/v1/messaging/voice/sessions/${call.id}/pa-send`, { text: 'Pošli obě stránky.' })
    await s.dispatch(messageId, [ordinary])
    const run = await s.findRun(messageId)
    const delivery = await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: run.triggerDeliveryId! } })
    assert.equal((delivery.payload as Record<string, unknown>).parentDeliveryId, call.id)
    await s.observe('voice', run.id, ordinary, messageId, arm)
    await prisma.voiceInstallation.update({ where: { id: device.id }, data: { revokedAt: new Date() } })
    await assert.rejects(assertConversationVoiceAuthority({ prisma }, run.id), /authorize it again/)
    await s.finish(run.id)
  })
}
