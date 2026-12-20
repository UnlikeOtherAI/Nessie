import assert from 'node:assert/strict'
import test from 'node:test'
import type { TeamInvitationRecord } from '@nessie/schemas'

import { invitationSubtitle } from '../src/components/features/settings/invitation-subtitle.js'

const NOW = Date.parse('2026-12-20T12:00:00.000Z')

const fakeT = (key: string, options?: Record<string, unknown>): string => {
  const date = String(options?.date ?? '')
  if (key === 'members.teamSection.expired') return `expired ${date}`
  if (key === 'members.teamSection.expires') return `expires ${date}`
  return key
}

const makeInvite = (overrides: Partial<TeamInvitationRecord> = {}): TeamInvitationRecord => ({
  email: 'ada@example.test',
  inviteId: 'invite-1',
  status: 'pending',
  team: { id: 'team-1', name: 'Engineering' },
  ...overrides,
})

test('invitationSubtitle uses future tense when expiresAt is in the future', () => {
  const future = '2026-12-30T12:00:00.000Z'
  const expectedDate = new Date(future).toLocaleDateString('en-GB')

  assert.equal(
    invitationSubtitle(makeInvite({ expiresAt: future }), 'team', 'en-GB', fakeT, NOW),
    `ada@example.test · expires ${expectedDate}`,
  )
  assert.equal(
    invitationSubtitle(makeInvite({ expiresAt: future }), 'organization', 'en-GB', fakeT, NOW),
    `ada@example.test · Engineering · expires ${expectedDate}`,
  )
})

test('invitationSubtitle uses past tense once expiresAt has elapsed or equals now', () => {
  const past = '2026-09-23T00:00:00.000Z'
  const pastDate = new Date(past).toLocaleDateString('en-GB')
  assert.equal(
    invitationSubtitle(makeInvite({ expiresAt: past }), 'team', 'en-GB', fakeT, NOW),
    `ada@example.test · expired ${pastDate}`,
  )

  const exact = '2026-12-20T12:00:00.000Z'
  const exactDate = new Date(exact).toLocaleDateString('en-GB')
  assert.equal(
    invitationSubtitle(makeInvite({ expiresAt: exact }), 'organization', 'en-GB', fakeT, NOW),
    `ada@example.test · Engineering · expired ${exactDate}`,
  )
})

test('invitationSubtitle omits expiry when absent and stays safe on unparseable dates', () => {
  assert.equal(
    invitationSubtitle(makeInvite({ expiresAt: undefined }), 'team', 'en-GB', fakeT, NOW),
    'ada@example.test',
  )
  assert.equal(
    invitationSubtitle(makeInvite({ expiresAt: 'not-a-date' }), 'team', 'en-GB', fakeT, NOW),
    'ada@example.test · expires —',
  )
})
