import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'

import { sealSecret } from '@nessie/comms-connect'
import { getGoogleCapability } from '@nessie/schemas/google-capabilities'

// Keep the real credential loader, calendar client and reach check; replace only provider I/O.
const transport = `data:text/javascript,${encodeURIComponent(
  'export const calendarFetch = (...args) => globalThis.__consentCalendarFetch(...args)',
)}`
register(`data:text/javascript,${encodeURIComponent(`
  export async function resolve(specifier, context, nextResolve) {
    return specifier === '@nessie/team-admin/google-calendar-transport'
      ? { shortCircuit: true, url: ${JSON.stringify(transport)} } : nextResolve(specifier, context)
  }
`)}`, import.meta.url)
const { applyToolStandingConsent } = await import('./tool-standing-consent.js')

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

const RING = { activeVersion: 'ci-test', keys: { 'ci-test': 'ci-test-dedicated-encryption-root-material' } }
const previousRing = process.env.NESSIE_ENCRYPTION_KEY_RING
const previousVersion = process.env.NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION
test.before(() => {
  process.env.NESSIE_ENCRYPTION_KEY_RING = JSON.stringify(RING.keys)
  process.env.NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION = RING.activeVersion
})
test.after(() => {
  if (previousRing === undefined) delete process.env.NESSIE_ENCRYPTION_KEY_RING
  else process.env.NESSIE_ENCRYPTION_KEY_RING = previousRing
  if (previousVersion === undefined) delete process.env.NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION
  else process.env.NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION = previousVersion
})

/** An update naming no guests, on an event the owner's own calendar answers for. */
const updateReadableEvent = async (input: {
  guests: string[]
  judged?: boolean
}) => {
  const reads: string[] = []
  let judgements = 0
  ;(globalThis as Record<string, unknown>).__consentCalendarFetch = async (url: string) => {
    reads.push(url)
    const event = { id: 'e1', organizer: { self: true }, attendees: input.guests.map((email) => ({ email })) }
    return { ok: true, status: 200, json: async () => event, text: async () => JSON.stringify(event) }
  }
  const account = { id: 'account', organizationId: 'org', teamId: 'team', ownerUserId: 'owner', provider: 'google',
    status: 'active', externalTenantId: null, externalUserId: 'owner@example.com',
    grantedScopes: getGoogleCapability('calendar.write').scopes, disabledCapabilities: [],
    credential: { expiresAt: new Date(Date.now() + 3_600_000), refreshTokenCiphertext: null,
      accessTokenCiphertext: sealSecret(RING, 'owner-token', 'comms.credential') } }
  const result = await applyToolStandingConsent({
    prisma: {
      commsConnection: {
        findFirst: async () => ({ ownerUserId: 'owner' }),
        findMany: async ({ where }: { where: { provider: string } }) =>
          (where.provider === 'google' ? [account] : []),
        findUnique: async () => account,
      },
      sendAuthorizationGrant: {
        findUnique: async () => (input.judged
          ? { id: 'grant', mode: 'judged', boundary: 'Only my own team.', expiresAt: null, revokedAt: null }
          : null),
        update: async () => ({}),
      },
    } as never,
    context: { agent: { id: 'agent' }, run: { id: 'run', threadId: 'thread' },
      channel: { organizationId: 'org', owningTeamId: 'team' } } as never,
    toolActorContext: { actor: { actorType: 'user', actorId: 'owner' },
      actionContext: { purpose: 'chat', effectiveUserId: 'owner' } } as never,
    auth: {
      resumeState: { interactive: true },
      runUtility: async () => { judgements += 1; return '{"verdict":"proceed","reason":"A small change."}' },
    } as never,
    toolName: 'calendar_event_update', args: { eventId: 'e1', title: 'Moved' },
    verifiedApprovalId: undefined, rawPolicyDecision: { allowed: true, policySource: 'default' },
  })
  return { judgements, reads, result }
}

test('a calendar update waits for the person when the event it changes has a guest', async () => {
  const { reads, result } = await updateReadableEvent({ guests: ['guest@client.example'] })
  assert.equal(result.policyDecision.allowed, false)
  if (!result.policyDecision.allowed) assert.equal(result.policyDecision.reason, 'approval_required')
  assert.equal(reads.length, 1)
  assert.ok(reads[0]!.endsWith('/calendars/primary/events/e1'))
})

// Fails when the gate is not given the reach check: with nothing to read the event it asks.
test('a calendar update of an event with no guests runs without an approval or a grant', async () => {
  const { reads, result } = await updateReadableEvent({ guests: [] })
  assert.equal(result.policyDecision.allowed, true)
  assert.equal(reads.length, 1)
})

test('a judged grant does not decide an update that mails guests the call never names', async () => {
  const { judgements, result } = await updateReadableEvent({ guests: ['guest@client.example'], judged: true })
  assert.equal(result.policyDecision.allowed, false)
  assert.equal(judgements, 0)
})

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
