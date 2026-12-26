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

// The approval guard for writes to a person's Google Docs and Sheets: the
// definitions declare it, so a policy that allows the call still waits for the
// person, and no standing send grant reaches them (those are Calendar's).
// The reads never wait.
for (const toolName of ['google_docs_create', 'google_docs_append', 'google_sheets_append', 'google_sheets_update']) {
  test(`${toolName} waits for the person even when policy allows it`, async () => {
    const result = await applyToolStandingConsent({
      prisma: {} as never, context: { agent: { id: 'agent' }, channel: { organizationId: 'org' } } as never,
      toolActorContext: { actionContext: { purpose: 'chat', effectiveUserId: 'owner' } } as never,
      auth: {} as never, toolName, args: { text: 'Next steps' }, verifiedApprovalId: undefined,
      rawPolicyDecision: { allowed: true, policySource: 'default' },
    })
    assert.equal(result.policyDecision.allowed, false)
    if (!result.policyDecision.allowed) assert.equal(result.policyDecision.reason, 'approval_required')
  })
}

for (const toolName of ['google_drive_search', 'google_drive_file_read', 'google_docs_read', 'google_sheets_read',
  'google_slides_read', 'google_drive_file_save']) {
  test(`${toolName} reads and runs without an approval`, async () => {
    const result = await applyToolStandingConsent({
      prisma: {} as never, context: {} as never,
      toolActorContext: { actionContext: { purpose: 'chat', effectiveUserId: 'owner' } } as never,
      auth: {} as never, toolName, args: {}, verifiedApprovalId: undefined,
      rawPolicyDecision: { allowed: true, policySource: 'default' },
    })
    assert.equal(result.policyDecision.allowed, true)
  })
}

// The event is read before an update that names nobody: a calendar that cannot
// be read is no proof that nobody is on the event.
test('a calendar update naming no guests waits for the person when the event cannot be read', async () => {
  const result = await applyToolStandingConsent({
    prisma: { commsConnection: { findFirst: async () => null, findMany: async () => [] } } as never,
    context: { agent: { id: 'agent' }, channel: { organizationId: 'org', owningTeamId: 'team' } } as never,
    toolActorContext: { actor: { actorType: 'user', actorId: 'owner' },
      actionContext: { purpose: 'chat', effectiveUserId: 'owner' } } as never,
    auth: {} as never, toolName: 'calendar_event_update', args: { eventId: 'e1', title: 'Moved' },
    verifiedApprovalId: undefined, rawPolicyDecision: { allowed: true, policySource: 'default' },
  })
  assert.equal(result.policyDecision.allowed, false)
  if (!result.policyDecision.allowed) assert.equal(result.policyDecision.reason, 'approval_required')
})
