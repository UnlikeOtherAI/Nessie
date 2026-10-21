import assert from 'node:assert/strict'
import test from 'node:test'
import { applyToolStandingConsent } from './tool-standing-consent.js'

test('Gmail requires exact human approval before a standing lookup or family exemption', async () => {
  let familyCalls = 0
  const result = await applyToolStandingConsent({
    prisma: {} as never, context: {} as never, toolActorContext: { actionContext: {} } as never,
    auth: { structuralGate: async () => { familyCalls += 1; return { escalate: false } } } as never,
    toolName: 'gmail_draft_send', args: {}, verifiedApprovalId: undefined,
    rawPolicyDecision: { allowed: true, policySource: 'default' },
  })
  assert.equal(result.policyDecision.allowed, false)
  if (!result.policyDecision.allowed) assert.equal(result.policyDecision.reason, 'approval_required')
  assert.equal(familyCalls, 0)
})

for (const purpose of ['personal_sms.booking_request', 'personal_voice.booking_request']) {
test(`${purpose} pins owner approval even without attendees or with a family exemption`, async () => {
  let standingCalls = 0
  const result = await applyToolStandingConsent({
    prisma: {} as never, context: {} as never,
    toolActorContext: { actionContext: { purpose, effectiveUserId: 'owner' } } as never,
    auth: { structuralGate: async () => { standingCalls++; return { escalate: false } } } as never,
    toolName: 'calendar_event_create', args: { title: 'Lunch' }, verifiedApprovalId: undefined,
    rawPolicyDecision: { allowed: true, policySource: 'default' },
  })
  assert.equal(result.policyDecision.allowed, false)
  assert.equal(result.structuralApprover, 'owner')
  assert.equal(standingCalls, 0)
})

}

test('the exact verified owner proof permits the frozen scheduling call without another approval', async () => {
  const result = await applyToolStandingConsent({
    prisma: {} as never, context: {} as never,
    toolActorContext: { actionContext: { purpose: 'personal_sms.booking_request', effectiveUserId: 'owner' } } as never,
    auth: {} as never, toolName: 'calendar_event_create', args: {}, verifiedApprovalId: 'exact-owner-proof',
    rawPolicyDecision: { allowed: true, policySource: 'approval', verifiedApprovalId: 'exact-owner-proof' },
  })
  assert.equal(result.policyDecision.allowed, true)
})
