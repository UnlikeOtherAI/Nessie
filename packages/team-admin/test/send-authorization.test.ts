import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'

import {
  expiryForSendGrant,
  hasStandingSendAuthorization,
  resolveStandingConsentForToolCall,
} from '../src/send-authorization.js'

const ORG = '00000000-0000-4000-8000-000000000001'
const OWNER = '00000000-0000-4000-8000-000000000002'
const CONN = '00000000-0000-4000-8000-000000000003'
const AGENT = '00000000-0000-4000-8000-000000000004'
const TEAM = '00000000-0000-4000-8000-000000000005'
const OTHER_TEAM = '00000000-0000-4000-8000-000000000006'
const MICROSOFT_CONN = '00000000-0000-4000-8000-000000000007'

type FakeConnection = {
  id: string
  provider: 'google' | 'microsoft'
  grantedScopes: string[]
  teamId?: string
}

// The caller's own Google account, with the permission a calendar write needs.
const googleCalendar: FakeConnection = {
  id: CONN,
  provider: 'google',
  grantedScopes: ['https://www.googleapis.com/auth/calendar.events'],
}
const microsoftCalendar: FakeConnection = {
  id: MICROSOFT_CONN,
  provider: 'microsoft',
  grantedScopes: ['Calendars.ReadWrite'],
}

type FakeGrant = {
  expiresAt: Date | null
  revokedAt: Date | null
  mode?: 'always' | 'judged'
  boundary?: string | null
}

// A cast fake is unityped, so a column the query now selects is `undefined` at
// call time rather than a type error — `mode` and `boundary` must be modelled.
const prismaWith = (input: {
  connectionOwner?: string | null
  grant?: FakeGrant | null
  /** The account the grant was given for. */
  grantOn?: string
  draftOwner?: string | null
  connections?: FakeConnection[]
}): PrismaClient => ({
  commsConnection: {
    findFirst: async () =>
      input.connectionOwner === null
        ? null
        : { ownerUserId: input.connectionOwner ?? OWNER },
    // A calendar call names no connection, so the resolver selects the
    // caller's calendar in the run's team, one provider at a time, as the
    // calendar tool does; the fake must model those two queries.
    findMany: async ({ where }: { where: { provider: string; teamId: string } }) =>
      (input.connections ?? [googleCalendar])
        .filter((row) => row.provider === where.provider && (row.teamId ?? TEAM) === where.teamId)
        .map((row) => ({
          id: row.id,
          provider: row.provider,
          status: 'active',
          grantedScopes: row.grantedScopes,
          disabledCapabilities: [],
        })),
  },
  sendAuthorizationGrant: {
    findUnique: async ({ where }: { where: { connectionId_agentId: { connectionId: string } } }) =>
      input.grant && where.connectionId_agentId.connectionId === (input.grantOn ?? CONN)
        ? {
            id: 'grant-1',
            mode: input.grant.mode ?? 'always',
            boundary: input.grant.boundary ?? null,
            expiresAt: input.grant.expiresAt,
            revokedAt: input.grant.revokedAt,
          }
        : null,
  },
  gmailDraftAction: {
    findFirst: async () =>
      input.draftOwner === null ? null : { connectionId: CONN },
  },
} as unknown as PrismaClient)

const base = {
  organizationId: ORG,
  connectionId: CONN,
  agentId: AGENT,
  requestingUserId: OWNER,
  interactive: true,
}

const live: FakeGrant = { expiresAt: null, revokedAt: null, mode: 'always' }

test('a live grant authorises an interactive send by the mailbox owner', async () => {
  assert.equal(
    await hasStandingSendAuthorization(prismaWith({ grant: live }), base),
    true,
  )
})

// The consent was given for "when I ask you to". A schedule is not a person
// asking, so it can never ride the grant.
test('an unattended run never rides a standing grant', async () => {
  assert.equal(
    await hasStandingSendAuthorization(prismaWith({ grant: live }), {
      ...base,
      interactive: false,
    }),
    false,
  )
})

test('a requester who is not the mailbox owner never rides the grant', async () => {
  assert.equal(
    await hasStandingSendAuthorization(
      prismaWith({ grant: live, connectionOwner: 'someone-else' }),
      base,
    ),
    false,
  )
})

test('a revoked or expired grant authorises nothing', async () => {
  assert.equal(
    await hasStandingSendAuthorization(
      prismaWith({ grant: { expiresAt: null, revokedAt: new Date() } }),
      base,
    ),
    false,
  )
  assert.equal(
    await hasStandingSendAuthorization(
      prismaWith({ grant: { expiresAt: new Date('2000-01-01'), revokedAt: null } }),
      base,
    ),
    false,
  )
})

test('no grant at all authorises nothing', async () => {
  assert.equal(
    await hasStandingSendAuthorization(prismaWith({ grant: null }), base),
    false,
  )
})

test('duration maps to an expiry, and forever to none', () => {
  const now = new Date('2026-09-02T10:00:00.000Z')
  assert.equal(expiryForSendGrant('forever', now), null)
  assert.deepEqual(
    expiryForSendGrant('10m', now),
    new Date('2026-09-02T10:10:00.000Z'),
  )
  assert.ok((expiryForSendGrant('30d', now) as Date) > now)
})

// ── the chokepoint resolver ─────────────────────────────────────────────────

const resolve = (
  toolName: string,
  args: Record<string, unknown>,
  prisma: PrismaClient = prismaWith({ grant: live }),
  updateReachesOthers?: () => Promise<boolean>,
  teamId: string | null = TEAM,
) =>
  resolveStandingConsentForToolCall(prisma, {
    toolName,
    args,
    organizationId: ORG,
    teamId,
    agentId: AGENT,
    requestingUserId: OWNER,
    interactive: true,
    ...(updateReachesOthers ? { updateReachesOthers } : {}),
  })

// A calendar write is gated because it MAILS PEOPLE. With nobody to notify
// there is nothing to approve, and stopping the run to put lunch in your own
// diary made the calendar feel broken.
test('a calendar event with no guests needs no approval', async () => {
  assert.equal(
    (await resolve('calendar_event_create', { title: 'Lunch' })).outcome,
    'proceed',
  )
  assert.equal(
    (await resolve('calendar_event_create', { title: 'Lunch', attendees: [] })).outcome,
    'proceed',
  )
})

// The guestless short-circuit must not become a blanket exemption: with
// guests, the call reaches the grant like any other outbound action, and
// without a grant it asks.
test('a calendar event that invites someone asks when there is no grant', async () => {
  const noGrant = prismaWith({ grant: null })
  assert.equal(
    (await resolve(
      'calendar_event_create',
      { title: 'Review', attendees: ['jana@example.com'] },
      noGrant,
    )).outcome,
    'ask',
  )
  assert.equal(
    (await resolve(
      'calendar_event_update',
      { eventId: 'e1', attendees: ['jana@example.com'] },
      noGrant,
    )).outcome,
    'ask',
  )
})

test('a guestless event proceeds even with no grant at all', async () => {
  assert.equal(
    (await resolve('calendar_event_create', { title: 'Lunch' }, prismaWith({ grant: null })))
      .outcome,
    'proceed',
  )
})

// An update that names no guests still mails the guests the event already has,
// so what the call says is not evidence: the event itself decides.
test('an update that names no guests asks when the event already has some', async () => {
  const noGrant = prismaWith({ grant: null })
  for (const args of [{ eventId: 'e1', start: '2026-12-27T10:00:00Z' }, { eventId: 'e1', attendees: [] }]) {
    assert.equal(
      (await resolve('calendar_event_update', args, noGrant, async () => true)).outcome,
      'ask',
    )
  }
  // With the owner's standing grant it rides the grant, as a create with guests does.
  assert.deepEqual(
    await resolve('calendar_event_update', { eventId: 'e1' }, prismaWith({ grant: live }), async () => true),
    { outcome: 'proceed', grantId: 'grant-1' },
  )
})

test('an update of an event with no guests proceeds with no grant', async () => {
  assert.deepEqual(
    await resolve('calendar_event_update', { eventId: 'e1' }, prismaWith({ grant: null }), async () => false),
    { outcome: 'proceed' },
  )
})

test('an update whose event cannot be read asks', async () => {
  const noGrant = prismaWith({ grant: null })
  assert.equal((await resolve('calendar_event_update', { eventId: 'e1' }, noGrant)).outcome, 'ask')
  assert.equal(
    (await resolve('calendar_event_update', { eventId: 'e1' }, noGrant, async () => {
      throw new Error('the calendar did not answer')
    })).outcome,
    'ask',
  )
})

// Cancelling notifies whoever was invited and the caller cannot prove there
// were none, so it never takes the guestless shortcut.
test('cancelling an event asks when there is no grant', async () => {
  assert.equal(
    (await resolve('calendar_event_cancel', { eventId: 'e1' }, prismaWith({ grant: null })))
      .outcome,
    'ask',
  )
})

test('an unknown gated tool falls through to the human gate', async () => {
  assert.equal((await resolve('some_future_tool', {})).outcome, 'ask')
})

test('a draft belonging to someone else grants nothing', async () => {
  assert.equal(
    (await resolve(
      'gmail_draft_send',
      { draftId: 'd1' },
      prismaWith({ grant: live, draftOwner: null }),
    )).outcome,
    'ask',
  )
})

test('a send with no draft id grants nothing', async () => {
  assert.equal((await resolve('gmail_draft_send', {})).outcome, 'ask')
})

// A judged grant is consent to DECIDE, not consent to send: the caller must
// still run the boundary judge before anything leaves.
test('a judged Calendar grant returns the boundary to judge, never a bare proceed', async () => {
  const decision = await resolve(
    'calendar_event_create',
    { attendees: ['jana@example.test'] },
    prismaWith({
      grant: { expiresAt: null, revokedAt: null, mode: 'judged', boundary: 'Routine only.' },
    }),
  )
  assert.equal(decision.outcome, 'judge')
  if (decision.outcome === 'judge') {
    assert.equal(decision.boundary, 'Routine only.')
  }
})

// The judge sees the call's arguments only. A change naming no guests and a
// cancellation mail people those arguments never name.
test('a judged grant asks when the call does not name who would be mailed', async () => {
  const judged = prismaWith({
    grant: { expiresAt: null, revokedAt: null, mode: 'judged', boundary: 'Only my own team.' },
  })
  for (const args of [{ eventId: 'e1', title: 'Moved' }, { eventId: 'e1', attendees: [] }]) {
    assert.deepEqual(await resolve('calendar_event_update', args, judged, async () => true), { outcome: 'ask' })
  }
  assert.deepEqual(await resolve('calendar_event_cancel', { eventId: 'e1' }, judged), { outcome: 'ask' })
  // Named guests on an event nobody else is on yet are something the judge can weigh.
  const named = { eventId: 'e1', attendees: ['jana@example.test'] }
  assert.equal((await resolve('calendar_event_update', named, judged, async () => false)).outcome, 'judge')
  assert.equal((await resolve('calendar_event_create', { attendees: ['jana@example.test'] }, judged)).outcome, 'judge')
  // A replacement list drops guests the arguments never name, and they are mailed too.
  assert.deepEqual(await resolve('calendar_event_update', named, judged, async () => true), { outcome: 'ask' })
  assert.deepEqual(await resolve('calendar_event_update', named, judged), { outcome: 'ask' }, 'unread counts as yes')
})

test('a judged grant with no boundary asks rather than inventing one', async () => {
  assert.equal(
    (await resolve(
      'calendar_event_create',
      { attendees: ['jana@example.test'] },
      prismaWith({
        grant: { expiresAt: null, revokedAt: null, mode: 'judged', boundary: '   ' },
      }),
    )).outcome,
    'ask',
  )
})

test('Gmail always asks even with an always standing grant', async () => {
  assert.equal(
    (await resolve('gmail_draft_send', { draftId: 'd1' })).outcome,
    'ask',
  )
})

test('Gmail never invokes a boundary judge or spends a persisted judged grant', async () => {
  assert.deepEqual(await resolve('gmail_draft_send', { draftId: 'd1' }, prismaWith({
    grant: { expiresAt: null, revokedAt: null, mode: 'judged', boundary: 'Routine mail is fine.' },
  })), { outcome: 'ask' })
})

// The grant read is the grant of the account that mails the guests. A person's
// consent for their Google mailbox says nothing about their Microsoft calendar.
test('a Google mailbox grant is not spent on a Microsoft calendar', async () => {
  const invite = { title: 'Review', attendees: ['jana@example.test'] }
  const googleMailOnly: FakeConnection = {
    id: CONN,
    provider: 'google',
    grantedScopes: ['https://www.googleapis.com/auth/gmail.send'],
  }
  const connections = [googleMailOnly, microsoftCalendar]
  assert.deepEqual(
    await resolve('calendar_event_create', invite, prismaWith({ grant: live, connections })),
    { outcome: 'ask' },
  )
  // Consent given for the Microsoft account itself is the one that counts.
  assert.deepEqual(
    await resolve('calendar_event_create', invite,
      prismaWith({ grant: live, grantOn: MICROSOFT_CONN, connections })),
    { outcome: 'proceed', grantId: 'grant-1' },
  )
})

// Teams in one organisation are independent: consent given in one team is not
// read in another, even for the same person and the same agent.
test('an account in another team grants nothing in this one', async () => {
  const invite = { title: 'Review', attendees: ['jana@example.test'] }
  const elsewhere = prismaWith({ grant: live, connections: [{ ...googleCalendar, teamId: OTHER_TEAM }] })
  assert.deepEqual(await resolve('calendar_event_create', invite, elsewhere), { outcome: 'ask' })
  assert.deepEqual(
    await resolve('calendar_event_create', invite, elsewhere, undefined, OTHER_TEAM),
    { outcome: 'proceed', grantId: 'grant-1' },
  )
  assert.deepEqual(
    await resolve('calendar_event_create', invite, prismaWith({ grant: live }), undefined, null),
    { outcome: 'ask' },
  )
})

// Two usable calendars are never a guess: the tool refuses, and the gate asks.
test('two usable calendars ask', async () => {
  assert.deepEqual(
    await resolve(
      'calendar_event_cancel',
      { eventId: 'e1' },
      prismaWith({ grant: live, connections: [googleCalendar, microsoftCalendar] }),
    ),
    { outcome: 'ask' },
  )
})
