import assert from 'node:assert/strict'
import test from 'node:test'

import { createToolApprovalRequest } from '../../src/run/execute/tool-approval-requests.js'
import { createRunTransactionFixture } from '../helpers/run-transaction-fixture.js'

test('tool approvals are created under the original admitted worker transaction',
  { timeout: 600_000 }, async (t) => {
    const fixture = await createRunTransactionFixture()
    try {
      await t.test('mailbox approval stores counts and structural pointers, not message contents', async () => {
        const scenario = await fixture.createCase()
        const result = await scenario.runAsWorker(() => createToolApprovalRequest(fixture.worker.prisma, {
          actorContext: scenario.actorContext,
          args: { bcc: ['hidden@example.test'], cc: ['copy@example.test'], subject: 'A private subject',
            text: 'A private body that must not appear in approval context.', to: ['recipient@example.test'] },
          context: scenario.context, contextExtra: { mailboxConnectionId: 'mailbox-fixture', externalDisclosureSources: [] },
          interactive: true, messageId: scenario.seeded.message.id, requiredApproverUserId: fixture.userId,
          toolCallId: 'mailbox-call', toolName: 'mailbox_send',
        }))
        const approval = await fixture.worker.fixture.approvalRequest.findUniqueOrThrow({ where: { id: result.id } })
        assert.equal(approval.requiredApproverUserId, fixture.userId)
        assert.equal(approval.requesterId, scenario.seeded.agent.id)
        assert.equal(approval.reason, 'Approval is required before sending from a connected mailbox.')
        assert.deepEqual(approval.context, {
          audience: '3 recipients will receive it', externalDisclosureSources: [],
          headline: 'Send an email from a connected mailbox', mailboxConnectionId: 'mailbox-fixture',
        })
        assert.doesNotMatch(JSON.stringify(approval.context), /private subject|private body|hidden@example/)
      })

      await t.test('Gmail approval freezes the exact reviewed draft without exposing it in context', async () => {
        const scenario = await fixture.createCase()
        const reviewed = {
          bcc: ['hidden@example.test'], body: 'The exact private body', cc: ['copy@example.test'],
          subject: 'The exact private subject', to: ['recipient@example.test'],
        }
        const result = await scenario.runAsWorker(() => createToolApprovalRequest(fixture.worker.prisma, {
          actorContext: scenario.actorContext,
          args: { connectionId: 'mailbox-fixture', draftId: '99999999-9999-4999-8999-999999999999',
            expectedFingerprint: 'f'.repeat(64), reviewed },
          context: scenario.context, contextExtra: { externalDisclosureSources: ['user:source'] },
          interactive: true, messageId: scenario.seeded.message.id, toolCallId: 'gmail-call',
          toolName: 'gmail_draft_send',
        }))
        const approval = await fixture.worker.fixture.approvalRequest.findUniqueOrThrow({ where: { id: result.id } })
        assert.deepEqual(approval.resumeState, {
          actorContext: scenario.actorContext,
          args: { connectionId: 'mailbox-fixture', draftId: '99999999-9999-4999-8999-999999999999',
            expectedFingerprint: 'f'.repeat(64), reviewed },
          interactive: true, messageId: scenario.seeded.message.id,
        })
        assert.doesNotMatch(
          JSON.stringify(approval.context),
          /hidden@example|private body|private subject|inputSummary/,
        )
        assert.deepEqual((approval.context as { externalDisclosureSources: string[] }).externalDisclosureSources,
          ['user:source'])
        assert.match(approval.argsHash!, /^[a-f0-9]{64}$/)
      })
    } finally {
      await fixture.close()
    }
  })
