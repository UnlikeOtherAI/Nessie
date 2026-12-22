import assert from 'node:assert/strict'
import test from 'node:test'

import type { MeResponse } from '@nessie/schemas'
import {
  countOtherProgramTeams,
  homeTeamToReturnTo,
  nextAuthorizationTeamStep,
  switchAttemptKey,
} from '../src/components/features/paired-agents/authorization-team-steps.js'

// After Allow with further teams, the consent screen decides each step from
// the server's record of what is left and the team the session is in now —
// it keeps nothing of its own across the remount a switch causes.
const uoaTeam = (teamId: string, organizationId: string, active = false) =>
  ({ active, label: teamId, organizationId, orgName: organizationId, teamId })

const meIn = (activeTeamId: string, localTeamId: string) => ({
  auth: { providerId: 'uoa', providerType: 'uoa', autoRedirectToSso: false },
  context: { bootstrapMode: false, organizationId: 'local-org', projectId: 'local-project', teamId: localTeamId },
  memberships: [],
  session: { issuedAt: '2026-10-19T00:00:00.000Z', sessionId: 'session' },
  uoaTeams: [
    uoaTeam('team-a', 'org-1', activeTeamId === 'team-a'),
    uoaTeam('team-b', 'org-1', activeTeamId === 'team-b'),
    uoaTeam('team-c', 'org-1', activeTeamId === 'team-c'),
    uoaTeam('team-x', 'org-2', activeTeamId === 'team-x'),
  ],
  user: { displayName: 'Person', email: 'p@example.com', id: 'user', roleIds: [], superAdmin: false },
}) as unknown as MeResponse

const pendingB = { organizationRef: 'org-1', teamRef: 'team-b' }
const pendingC = { organizationRef: 'org-1', teamRef: 'team-c' }

test('in a chosen team, it is added; otherwise the next one is switched into', () => {
  const none = new Set<string>()
  assert.deepEqual(
    nextAuthorizationTeamStep({ attempted: none, me: meIn('team-b', 'local-b'), remaining: [pendingB, pendingC], requestId: 'r' }),
    { kind: 'add' },
  )
  const step = nextAuthorizationTeamStep({ attempted: none, me: meIn('team-a', 'local-a'), remaining: [pendingB], requestId: 'r' })
  assert.equal(step.kind, 'switch')
  if (step.kind === 'switch') assert.equal(step.team.teamId, 'team-b')
  assert.deepEqual(
    nextAuthorizationTeamStep({ attempted: none, me: meIn('team-c', 'local-c'), remaining: [], requestId: 'r' }),
    { kind: 'finish' },
  )
})

test('a switch already tried, or a team no longer listed, is offered to skip instead of retried', () => {
  assert.deepEqual(
    nextAuthorizationTeamStep({
      attempted: new Set([switchAttemptKey('r', 'team-b')]),
      me: meIn('team-a', 'local-a'),
      remaining: [pendingB],
      requestId: 'r',
    }),
    { kind: 'blocked', pending: pendingB },
  )
  const gone = { organizationRef: 'org-1', teamRef: 'team-gone' }
  assert.deepEqual(
    nextAuthorizationTeamStep({ attempted: new Set(), me: meIn('team-a', 'local-a'), remaining: [gone], requestId: 'r' }),
    { kind: 'blocked', pending: gone },
  )
})

test('it returns to the approving team before leaving, unless already there', () => {
  assert.equal(homeTeamToReturnTo(meIn('team-a', 'local-a'), ['local-a', 'team-a']), null)
  assert.equal(homeTeamToReturnTo(meIn('team-c', 'local-c'), ['local-a', 'team-a'])?.teamId, 'team-a')
})

test('countOtherProgramTeams counts teams outside the current or already-connected set', () => {
  assert.equal(countOtherProgramTeams(meIn('team-a', 'local-a')), 3)
  assert.equal(countOtherProgramTeams(meIn('team-a', 'local-a'), ['team-a', 'team-b']), 2)
  const withAvatarIds = {
    ...meIn('team-a', 'local-a'),
    uoaTeams: [
      { ...uoaTeam('team-a', 'org-1', true), avatarTeamId: 'local-a' },
      { ...uoaTeam('team-b', 'org-2', false), avatarTeamId: 'local-b' },
      { ...uoaTeam('team-c', 'org-3', false), avatarTeamId: 'local-c' },
    ],
  } as unknown as MeResponse
  assert.equal(countOtherProgramTeams(withAvatarIds), 2)
  assert.equal(countOtherProgramTeams(withAvatarIds, ['local-a', 'local-b']), 1)
  assert.equal(countOtherProgramTeams(withAvatarIds, ['local-a', 'local-b', 'local-c']), 0)
  const single = {
    ...meIn('team-a', 'local-a'),
    uoaTeams: [uoaTeam('team-a', 'org-1', true)],
  } as unknown as MeResponse
  assert.equal(countOtherProgramTeams(single), 0)
})
