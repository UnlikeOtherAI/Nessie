import assert from 'node:assert/strict'
import test from 'node:test'

import type { MeResponse } from '@nessie/schemas'
import {
  activeTeam,
  orderTeamsWithActiveFirst,
  teamsFromMe,
  type Team,
} from '../src/lib/teams.js'

const uoaMe = {
  auth: { providerId: 'uoa', providerType: 'uoa', autoRedirectToSso: false },
  context: {
    organizationId: 'local-org',
    projectId: 'local-project',
    teamId: 'local-team',
    bootstrapMode: false,
  },
  memberships: [{
    organizationId: 'local-org',
    organizationName: 'Local organization',
    role: 'member',
    projects: [{
      projectId: 'local-project',
      projectName: 'Local project',
      teams: [{ teamId: 'local-team', teamName: 'Only locally provisioned team' }],
    }],
  }],
  session: { sessionId: 'session', issuedAt: '2026-08-13T00:00:00.000Z' },
  uoaTeams: [
    {
      organizationId: 'uoa-org-current',
      teamId: 'uoa-team-current',
      avatarTeamId: '00000000-0000-4000-8000-000000000003',
      avatarImageUrl: 'https://authentication.example/teams/uoa-team-current/avatar',
      label: 'Current team',
      orgName: 'Nessie Works',
      active: true,
    },
    {
      organizationId: 'uoa-org-other',
      teamId: 'uoa-team-other',
      avatarImageUrl: 'https://authentication.example/teams/uoa-team-other/avatar',
      label: 'Another authorized team',
      orgName: 'Ondrej’s Team',
      active: false,
    },
  ],
  user: {
    id: 'user',
    email: 'person@example.com',
    displayName: 'Person',
    roleIds: ['member'],
    superAdmin: false,
  },
} as unknown as MeResponse

test('UOA sessions render the authoritative directory rather than local provisioning membership', () => {
  assert.deepEqual(teamsFromMe(uoaMe), [
    {
      organizationId: 'uoa-org-current',
      teamId: 'uoa-team-current',
      avatarTeamId: '00000000-0000-4000-8000-000000000003',
      avatarImageUrl: 'https://authentication.example/teams/uoa-team-current/avatar',
      label: 'Current team',
      orgName: 'Nessie Works',
      active: true,
      uoaTeam: true,
    },
    {
      organizationId: 'uoa-org-other',
      teamId: 'uoa-team-other',
      avatarImageUrl: 'https://authentication.example/teams/uoa-team-other/avatar',
      label: 'Another authorized team',
      orgName: 'Ondrej’s Team',
      active: false,
      uoaTeam: true,
    },
  ])
  assert.equal(activeTeam(uoaMe)?.teamId, 'uoa-team-current')
})

test('the active team leads the picker without separating organizations', () => {
  const teams: Team[] = [
    {
      organizationId: 'org-a',
      teamId: 'team-a-1',
      label: 'Design',
      orgName: 'Acme',
    },
    {
      organizationId: 'org-b',
      teamId: 'team-b-1',
      label: 'General',
      orgName: 'Beta',
      active: true,
    },
    {
      organizationId: 'org-a',
      teamId: 'team-a-2',
      label: 'Engineering',
      orgName: 'Acme',
    },
  ]

  assert.deepEqual(orderTeamsWithActiveFirst(teams, 'team-b-1'), [
    teams[1],
    teams[0],
    teams[2],
  ])
})

/**
 * An organisation-wide team is listed for everyone in the organisation, beside
 * UOA's directory, and entered with local ids: UOA does not list the people it
 * admits through the organisation, and its credential stays on their own team.
 */
const WIDE_TEAM_ID = '00000000-0000-4000-8000-0000000000aa'
const WIDE_PROJECT_ID = '00000000-0000-4000-8000-0000000000ab'
const withOrganizationWideTeam = (sessionTeamId: string, creatorListed = false) => ({
  ...uoaMe,
  context: { ...uoaMe.context, teamId: sessionTeamId },
  memberships: [{
    ...uoaMe.memberships![0]!,
    projects: [
      ...uoaMe.memberships![0]!.projects,
      {
        projectId: WIDE_PROJECT_ID,
        projectName: 'Everyone',
        teams: [{ organizationWide: true, teamId: WIDE_TEAM_ID, teamName: 'Everyone' }],
      },
    ],
  }],
  selectableTeams: [{ organizationId: 'local-org', organizationName: 'Local organization',
    teamId: WIDE_TEAM_ID, teamName: 'Everyone', organizationWide: true }],
  uoaTeams: [
    ...uoaMe.uoaTeams!,
    ...(creatorListed ? [{
      organizationId: 'uoa-org-current',
      teamId: 'uoa-team-everyone',
      avatarTeamId: WIDE_TEAM_ID,
      label: 'Everyone',
      active: false,
    }] : []),
  ],
}) as unknown as MeResponse

test('a UOA session lists its organisation\'s organisation-wide team as a local row', () => {
  const teams = teamsFromMe(withOrganizationWideTeam('local-team'))
  const wide = teams.find((team) => team.organizationWide)
  assert.deepEqual(wide, {
    organizationId: 'local-org',
    teamId: WIDE_TEAM_ID,
    avatarTeamId: WIDE_TEAM_ID,
    label: 'Everyone',
    orgName: 'Local organization',
    active: false,
    organizationWide: true,
  })
  // Not a UOA row, so choosing it re-scopes through switch-context.
  assert.equal(wide?.uoaTeam, undefined)
  assert.equal(activeTeam(withOrganizationWideTeam('local-team'))?.teamId, 'uoa-team-current')
})

test('standing in the organisation-wide team, it is the current row and the credential\'s own team is not', () => {
  const me = withOrganizationWideTeam(WIDE_TEAM_ID)
  const teams = teamsFromMe(me)
  assert.equal(teams.filter((team) => team.active).length, 1)
  assert.equal(activeTeam(me)?.teamId, WIDE_TEAM_ID)
  assert.equal(teams.find((team) => team.teamId === 'uoa-team-current')?.active, false)
})

test('the creator, whom UOA also lists in the team, sees it once', () => {
  const teams = teamsFromMe(withOrganizationWideTeam('local-team', true))
  assert.equal(teams.filter((team) => team.label === 'Everyone').length, 1)
  assert.equal(teams.find((team) => team.label === 'Everyone')?.organizationWide, true)
})

test('a local session carries the organisation-wide flag on its team-only directory row', () => {
  const me = { ...withOrganizationWideTeam('local-team'), auth: { ...uoaMe.auth, providerType: 'local-bootstrap' } }
  const wide = teamsFromMe(me as MeResponse).find((team) => team.teamId === WIDE_TEAM_ID)
  assert.equal(wide?.organizationWide, true)
  assert.equal(wide?.projectId, undefined)
})

test('named team-only doorways survive an empty project membership list and do not reconstruct sibling projects', () => {
  const me = { ...uoaMe, auth: { ...uoaMe.auth, providerType: 'local-bootstrap' },
    memberships: [{ ...uoaMe.memberships![0]!, projects: [] }],
    selectableTeams: [{ organizationId: 'local-org', teamId: 'empty-team', teamName: 'Named empty team' }],
  } as unknown as MeResponse
  const teams = teamsFromMe(me)
  assert.equal(teams[0]?.label, 'Named empty team')
  assert.equal(teams[0]?.projectId, undefined)
  const withoutDirectory = { ...me, selectableTeams: undefined, memberships: uoaMe.memberships }
  assert.deepEqual(teamsFromMe(withoutDirectory), [], 'legacy project membership metadata is not a team directory')
})
