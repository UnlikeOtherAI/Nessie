import assert from 'node:assert/strict'
import test from 'node:test'
import { applyToolStandingConsent } from './tool-standing-consent.js'

test('Gmail requires exact human approval before a standing lookup or family exemption', async () => {
  let familyCalls = 0
  const result = await applyToolStandingConsent({
    prisma: {} as never, context: {} as never, toolActorContext: {} as never,
    auth: { structuralGate: async () => { familyCalls += 1; return { escalate: false } } } as never,
    toolName: 'gmail_draft_send', args: {}, verifiedApprovalId: undefined,
    rawPolicyDecision: { allowed: true, policySource: 'default' },
  })
  assert.equal(result.policyDecision.allowed, false)
  if (!result.policyDecision.allowed) assert.equal(result.policyDecision.reason, 'approval_required')
  assert.equal(familyCalls, 0)
})
