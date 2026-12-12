import assert from 'node:assert/strict'
import test from 'node:test'

import { STRUCTURALLY_APPROVAL_GATED_TOOL_IDS } from '@nessie/runtime'

import { applyToolStandingConsent } from './tool-standing-consent.js'

/**
 * A Slack post is gated by its definition (`requiresApproval`), so every call
 * asks the person, whatever the policy says, and only the exact verified
 * approval lets it run. The approval binds the call's arguments
 * (`hashJsonValue(args)` in `policy.ts`), so different text needs a new one.
 */

const post = { conversationId: 'C0LAUNCH', text: 'Spuštění je v pondělí.' }

test('a Slack post is structurally approval-gated', () => {
  assert.equal(STRUCTURALLY_APPROVAL_GATED_TOOL_IDS.has('slack_message_post'), true)
  for (const read of ['slack_conversations_list', 'slack_messages_search', 'slack_thread_read']) {
    assert.equal(STRUCTURALLY_APPROVAL_GATED_TOOL_IDS.has(read), false, read)
  }
})

for (const [label, rawPolicyDecision] of [
  ['with no rule (allow by default)', { allowed: true as const, policySource: 'default' }],
  ['under an explicit allow rule', { allowed: true as const, policySource: 'rule', policyRuleId: 'rule-allow' }],
] as const) {
  test(`a Slack post asks the person ${label}`, async () => {
    const result = await applyToolStandingConsent({
      prisma: {} as never, context: { channel: { organizationId: 'org-1' }, agent: { id: 'agent-1' } } as never,
      toolActorContext: { actionContext: { effectiveUserId: 'jana' } } as never,
      auth: { resumeState: { interactive: true } } as never,
      toolName: 'slack_message_post', args: post, verifiedApprovalId: undefined,
      rawPolicyDecision,
    })
    assert.equal(result.policyDecision.allowed, false)
    if (!result.policyDecision.allowed) assert.equal(result.policyDecision.reason, 'approval_required')
  })
}

test('the verified approval for these exact arguments lets the post run once', async () => {
  const result = await applyToolStandingConsent({
    prisma: {} as never, context: {} as never,
    toolActorContext: { actionContext: { effectiveUserId: 'jana' } } as never,
    auth: {} as never, toolName: 'slack_message_post', args: post, verifiedApprovalId: 'approval-1',
    rawPolicyDecision: { allowed: true, policySource: 'approval', verifiedApprovalId: 'approval-1' },
  })
  assert.equal(result.policyDecision.allowed, true)
})
