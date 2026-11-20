import assert from 'node:assert/strict'
import test from 'node:test'

import type { MeResponse, SignedInAccount } from '@nessie/schemas'
import {
  orderTeamsWithActiveFirst,
  teamKey,
  teamsAcrossAccounts,
} from '../src/lib/teams.js'
import {
  canAddSignedInAccount,
  distinctSignedInAccounts,
  otherSignedInAccounts,
  signedInAccountsOf,
} from '../src/lib/signed-in-accounts.js'

// One device, several sign-ins (docs/deployment-modes-and-auth-spec/
// multiple-accounts.md): the team switcher lists
// every account's teams in one list.

const me = {
  auth: { providerId: 'uoa', providerType: 'uoa', autoRedirectToSso: false },
  context: { organizationId: 'local-org', projectId: 'local-project', teamId: 'local-team', bootstrapMode: false },
  session: { sessionId: 'session', issuedAt: '2026-09-28T00:00:00.000Z' },
  uoaTeams: [
    { organizationId: 'org-personal', teamId: 'team-home', label: 'Home', active: true },
    { organizationId: 'org-personal', teamId: 'team-shared', label: 'Shared', active: false },
  ],
  user: {
    id: 'user-personal',
    email: 'ada@personal.example',
    displayName: 'Ada',
    roleIds: ['owner'],
    superAdmin: false,
  },
} as unknown as MeResponse

const account = (overrides: Partial<SignedInAccount> & Pick<SignedInAccount, 'user'>): SignedInAccount => ({
  auth: { providerId: 'uoa', providerType: 'uoa' },
  context: {
    organizationId: '00000000-0000-4000-8000-000000000001',
    projectId: '00000000-0000-4000-8000-000000000002',
    teamId: '00000000-0000-4000-8000-000000000003',
  },
  slot: null,
  ...overrides,
} as SignedInAccount)

const work = account({
  slot: '0123456789abcdef',
  user: { id: 'user-work', email: 'ada@work.example', displayName: 'Ada at work' } as SignedInAccount['user'],
  uoaTeams: [
    { organizationId: 'org-work', teamId: 'team-shared', label: 'Shared', active: false },
    { organizationId: 'org-work', teamId: 'team-design', label: 'Design', active: true },
  ],
})

const local = account({
  auth: { providerId: 'local', providerType: 'local-bootstrap' },
  context: {
    organizationId: '00000000-0000-4000-8000-00000000000a',
    projectId: '00000000-0000-4000-8000-00000000000b',
    teamId: '00000000-0000-4000-8000-00000000000d',
  },
  memberships: [{
    organizationId: '00000000-0000-4000-8000-00000000000a',
    organizationName: 'Lab',
    role: 'member',
    projects: [{
      projectId: '00000000-0000-4000-8000-00000000000b',
      projectName: 'Lab',
      teams: [
        { teamId: '00000000-0000-4000-8000-00000000000c', teamName: 'Bench' },
        { teamId: '00000000-0000-4000-8000-00000000000d', teamName: 'Field' },
      ],
    }],
  }],
  slot: 'fedcba9876543210',
  user: { id: 'user-lab', email: 'ada@lab.example', displayName: 'Ada in the lab' } as SignedInAccount['user'],
} as Partial<SignedInAccount> & Pick<SignedInAccount, 'user'>)

test('a scoped team menu uses the same interface for every account', () => {
  const familyMe = {
    ...me, uoaTeams: me.uoaTeams?.map((team) => ({
      ...team, interface: team.teamId === 'team-home' ? 'family' as const : 'work' as const,
    })),
  }
  const mixedAccount = {
    ...work, uoaTeams: work.uoaTeams?.map((team) => ({
      ...team, interface: team.teamId === 'team-shared' ? 'family' as const : 'work' as const,
    })),
  }
  assert.deepEqual(teamsAcrossAccounts(familyMe, [mixedAccount, local], 'family').map((team) => team.label), ['Home', 'Shared'])
  assert.deepEqual(teamsAcrossAccounts(familyMe, [mixedAccount, local], 'work').map((team) => team.label),
    ['Shared', 'Design', 'Bench', 'Field'])
})

test('every account\'s teams in one list, the current account\'s first and its own', () => {
  const teams = teamsAcrossAccounts(me, [
    // The current person, as the server lists them too: never twice.
    account({ user: me.user as unknown as SignedInAccount['user'] }),
    work,
    local,
  ])
  assert.deepEqual(teams.map((team) => [team.label, team.account?.email ?? 'current']), [
    ['Home', 'current'],
    ['Shared', 'current'],
    ['Shared', 'ada@work.example'],
    ['Design', 'ada@work.example'],
    ['Bench', 'ada@lab.example'],
    ['Field', 'ada@lab.example'],
  ])
  // Another account's team is never this session's active one; its own current
  // team only decides whether a switch to it needs a team switch as well.
  assert.deepEqual(teams.filter((team) => team.account).map((team) => [
    team.label, team.active, team.account?.landsHere, team.account?.slot,
  ]), [
    ['Shared', undefined, false, '0123456789abcdef'],
    ['Design', undefined, true, '0123456789abcdef'],
    ['Bench', undefined, false, 'fedcba9876543210'],
    ['Field', undefined, true, 'fedcba9876543210'],
  ])
})

test('a team two accounts share is two rows, never one key', () => {
  const keys = teamsAcrossAccounts(me, [work]).map(teamKey)
  assert.equal(new Set(keys).size, keys.length)
})

test('ordering hoists only the current account\'s active team', () => {
  const teams = teamsAcrossAccounts(me, [work])
  // `team-shared` is the active id here; the work account's "Shared" row
  // with the same id must not be hoisted beside it.
  const ordered = orderTeamsWithActiveFirst(teams, 'team-shared')
  assert.deepEqual(ordered.map((team) => [team.label, team.account ? 'work' : 'current']), [
    ['Home', 'current'],
    ['Shared', 'current'],
    ['Shared', 'work'],
    ['Design', 'work'],
  ])
})

test('the other accounts are each person once, and the device has a ceiling', () => {
  const duplicateWork = { ...work, slot: 'aaaaaaaaaaaaaaaa' }
  assert.deepEqual(
    otherSignedInAccounts([account({ user: me.user as unknown as SignedInAccount['user'] }), work, duplicateWork], me)
      .map((entry) => entry.slot),
    ['0123456789abcdef'],
  )
  const people = Array.from({ length: 5 }, (_, index) =>
    account({ user: { id: `user-${index}`, email: `p${index}@example.test` } as SignedInAccount['user'] }))
  assert.equal(canAddSignedInAccount(people.slice(0, 4), me), true)
  assert.equal(canAddSignedInAccount(people, me), false)
})

test('a person signed in twice is listed once, and a tenant address offers only the sign-ins that reach it', () => {
  // A second sign-in never ends the first, so the list can hold a person twice.
  const again = account({ slot: 'fedcba9876543210', user: work.user, uoaTeams: work.uoaTeams })
  const personal = account({
    slot: '00112233445566aa',
    user: { id: 'user-personal', email: 'ada@personal.example', displayName: 'Ada' } as SignedInAccount['user'],
    uoaTeams: [{ organizationId: 'org-personal', teamId: 'team-home', label: 'Home', active: true }],
  })
  assert.deepEqual(distinctSignedInAccounts([work, again, personal]).map(({ slot }) => slot),
    [work.slot, personal.slot], 'the first listed sign-in stands for the person')
  assert.deepEqual(distinctSignedInAccounts(undefined), [])
  assert.deepEqual(otherSignedInAccounts([work, again, personal], me).map(({ slot }) => slot), [work.slot])

  assert.deepEqual(signedInAccountsOf([work, again, personal], 'org-work').map(({ slot }) => slot), [work.slot])
  assert.deepEqual(signedInAccountsOf([work, again, personal], 'org-personal').map(({ slot }) => slot),
    [personal.slot])
  // An organisation none of them belongs to, and a sign-in with no UOA directory, offer nothing.
  assert.deepEqual(signedInAccountsOf([work, personal], 'org-elsewhere'), [])
  assert.deepEqual(signedInAccountsOf([account({ slot: null, user: work.user })], 'org-work'), [])
  assert.deepEqual(signedInAccountsOf(undefined, 'org-work'), [])
})
