import assert from 'node:assert/strict'
import test from 'node:test'

import { evaluateMailboxSendGate } from '../../src/run/execute/mailbox-send-gate.js'
import { createToolApprovalRequest } from '../../src/run/execute/tool-approval-requests.js'
import { createRunTransactionFixture } from '../helpers/run-transaction-fixture.js'

test('tool approvals are created under the original admitted worker transaction',
  { timeout: 600_000 }, async (t) => {
    const fixture = await createRunTransactionFixture()
    try {
      await t.test('mailbox approval stores counts and structural pointers, not message contents', async () => {
        const scenario = await fixture.createCase()
        const mailbox = await fixture.worker.run(async () => {
          const connection = await fixture.worker.db.mailboxConnection.create({ data: {
            address: 'team-mailbox@example.test', createdByUserId: fixture.userId,
            imapHost: 'imap.example.test', imapPort: 993, isolationState: 'active',
            label: 'Team mailbox', organizationId: fixture.organizationId,
            smtpHost: 'smtp.example.test', smtpPort: 587, teamId: fixture.teamId, username: 'team-mailbox',
          } })
          await fixture.worker.db.mailboxConnectionAgentAccess.create({ data: {
            agentId: scenario.seeded.agent.id, connectionId: connection.id,
            grantedByUserId: fixture.userId, isolationState: 'active',
            organizationId: fixture.organizationId, teamId: fixture.teamId,
          } })
          return connection
        })
        const result = await scenario.runAsWorker(async () => {
          const gate = await evaluateMailboxSendGate(fixture.worker.prisma, scenario.context, {
            connectionId: mailbox.id, effectiveUserId: fixture.userId,
          })
          assert.ok(gate, 'The admitted agent must resolve its actual team mailbox parent.')
          return createToolApprovalRequest(fixture.worker.prisma, {
            actorContext: scenario.actorContext,
            args: { bcc: ['hidden@example.test'], cc: ['copy@example.test'], connectionId: mailbox.id,
              subject: 'A private subject', text: 'A private body that must not appear in approval context.',
              to: ['recipient@example.test'] },
            context: scenario.context, contextExtra: gate, interactive: true,
            messageId: scenario.seeded.message.id, requiredApproverUserId: gate.requiredApproverUserId,
            toolCallId: 'mailbox-call', toolName: 'mailbox_send',
          })
        })
        const approval = await fixture.worker.fixture.approvalRequest.findUniqueOrThrow({ where: { id: result.id } })
        assert.equal(approval.requiredApproverUserId, fixture.userId)
        assert.equal(approval.requesterId, scenario.seeded.agent.id)
        assert.equal(approval.reason, 'Approval is required before sending from a connected mailbox.')
        assert.deepEqual(approval.context, {
          audience: '3 recipients will receive it', externalDisclosureSources: [],
          headline: 'Send an email from a connected mailbox', mailboxConnectionId: mailbox.id,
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
