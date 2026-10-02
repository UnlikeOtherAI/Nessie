import assert from 'node:assert/strict'
import test from 'node:test'

import { RUN_COMPLETION_FOLLOWUP_TOPIC } from '@nessie/schemas'
import { createRunTransactionFixture } from '../helpers/run-transaction-fixture.js'

test('run completion keeps original Team authority through its real answer transaction',
  { timeout: 600_000 }, async (t) => {
    const fixture = await createRunTransactionFixture()
    try {
      await t.test('reply placement, materialized root and follow-up commit together', async () => {
        const scenario = await fixture.createCase({ replyRoot: true })
        await scenario.complete('A durable answer.')
        const reply = await fixture.worker.fixture.message.findFirstOrThrow({ where: {
          organizationId: fixture.organizationId, teamId: fixture.teamId, threadId: scenario.seeded.thread.id,
          agentId: scenario.seeded.agent.id, role: 'assistant',
        } })
        assert.equal(reply.rootMessageId, scenario.seeded.root!.id)
        const root = await fixture.worker.fixture.message.findUniqueOrThrow({ where: { id: scenario.seeded.root!.id } })
        assert.equal(root.replyCount, 1)
        assert.ok(root.lastReplyAt instanceof Date)
        assert.deepEqual(root.replyParticipantIds, [scenario.seeded.agent.id])
        const followup = await fixture.worker.fixture.queueJob.findUniqueOrThrow({
          where: { organizationId_teamId_topic_idempotencyKey: {
            organizationId: fixture.organizationId, teamId: fixture.teamId,
            topic: RUN_COMPLETION_FOLLOWUP_TOPIC, idempotencyKey: `run-completion-followup:${scenario.seeded.run.id}`,
          } },
        })
        assert.equal((followup.payload as { delivery: { messageId: string } }).delivery.messageId, reply.id)
      })

      await t.test('a top-level answer stays unthreaded and queues its own message intent', async () => {
        const scenario = await fixture.createCase()
        await scenario.complete('Top-level answer.')
        const reply = await fixture.worker.fixture.message.findFirstOrThrow({ where: {
          organizationId: fixture.organizationId, teamId: fixture.teamId, threadId: scenario.seeded.thread.id,
          agentId: scenario.seeded.agent.id, role: 'assistant',
        } })
        assert.equal(reply.rootMessageId, null)
        const followup = await fixture.worker.fixture.queueJob.findUniqueOrThrow({
          where: { organizationId_teamId_topic_idempotencyKey: {
            organizationId: fixture.organizationId, teamId: fixture.teamId,
            topic: RUN_COMPLETION_FOLLOWUP_TOPIC, idempotencyKey: `run-completion-followup:${scenario.seeded.run.id}`,
          } },
        })
        assert.equal((followup.payload as { delivery: { kind: string } }).delivery.kind, 'message')
        assert.equal((followup.payload as { delivery: { messageId: string } }).delivery.messageId, reply.id)
      })

      await t.test('the active run todo is linked by id on the persisted answer', async () => {
        const scenario = await fixture.createCase({ agentKind: 'personal_assistant', withActiveTodo: true })
        await scenario.complete('The task is done.')
        const reply = await fixture.worker.fixture.message.findFirstOrThrow({ where: {
          organizationId: fixture.organizationId, teamId: fixture.teamId, threadId: scenario.seeded.thread.id,
          agentId: scenario.seeded.agent.id, role: 'assistant',
        } })
        assert.deepEqual(reply.metadata, { todoRef: { todoId: scenario.seeded.todo!.id } })
      })

      await t.test('a wordless but non-empty answer is still posted', async () => {
        const scenario = await fixture.createCase()
        await scenario.complete('👍')
        const reply = await fixture.worker.fixture.message.findFirstOrThrow({ where: {
          organizationId: fixture.organizationId, teamId: fixture.teamId, threadId: scenario.seeded.thread.id,
          agentId: scenario.seeded.agent.id, role: 'assistant',
        } })
        assert.equal(reply.content, '👍')
      })

      await t.test('a linked answer carries the actual earlier message reference', async () => {
        const scenario = await fixture.createCase({ linkEarlierMessage: true })
        await scenario.complete('Twelfth of October, as you said.')
        const reply = await fixture.worker.fixture.message.findFirstOrThrow({ where: {
          organizationId: fixture.organizationId, teamId: fixture.teamId, threadId: scenario.seeded.thread.id,
          agentId: scenario.seeded.agent.id, role: 'assistant',
        } })
        assert.deepEqual(reply.metadata, { messageRef: { messageId: scenario.seeded.earlier!.id } })
        assert.equal(reply.rootMessageId, null)
      })

      await t.test('a delegated Personal Assistant answer remains authored by its owner', async () => {
        const scenario = await fixture.createCase({ agentKind: 'personal_assistant' })
        await scenario.complete('Booked for Thursday.')
        const reply = await fixture.worker.fixture.message.findFirstOrThrow({ where: {
          organizationId: fixture.organizationId, teamId: fixture.teamId, threadId: scenario.seeded.thread.id,
          userId: fixture.userId, role: 'user', content: 'Booked for Thursday.',
        } })
        assert.equal(reply.content, 'Booked for Thursday.')
        assert.deepEqual(reply.metadata, {
          delegatedByAgentId: scenario.seeded.agent.id,
          delegatedFromRunId: scenario.seeded.run.id,
        })
        const followup = await fixture.worker.fixture.queueJob.findUniqueOrThrow({
          where: { organizationId_teamId_topic_idempotencyKey: {
            organizationId: fixture.organizationId, teamId: fixture.teamId,
            topic: RUN_COMPLETION_FOLLOWUP_TOPIC, idempotencyKey: `run-completion-followup:${scenario.seeded.run.id}`,
          } },
        })
        assert.equal((followup.payload as { delivery: { authoredByOwner: boolean } }).delivery.authoredByOwner, true)
      })
    } finally {
      await fixture.close()
    }
  })
