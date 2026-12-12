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
      projectId: '',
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
      projectId: '',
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
      projectId: '',
      teamId: 'team-a-1',
      label: 'Design',
      orgName: 'Acme',
    },
    {
      organizationId: 'org-b',
      projectId: '',
      teamId: 'team-b-1',
      label: 'General',
      orgName: 'Beta',
      active: true,
    },
    {
      organizationId: 'org-a',
      projectId: '',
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

test('a UOA session never supplements its directory with projected organisation-wide rows', () => {
  const me = withOrganizationWideTeam('local-team')
  assert.equal(teamsFromMe(me).some((team) => team.label === 'Everyone'), false)
  assert.equal(activeTeam(me)?.teamId, 'uoa-team-current')
  assert.deepEqual(teamsFromMe({ ...me, uoaTeams: [] }), [])
  assert.deepEqual(teamsFromMe({ ...me, uoaTeams: undefined }), [])
})

test('a creator or actual member enters a flagged team through its verified external UOA target', () => {
  const teams = teamsFromMe(withOrganizationWideTeam('local-team', true))
  const wide = teams.find((team) => team.label === 'Everyone')
  assert.ok(wide)
  assert.equal(teams.filter((team) => team.label === 'Everyone').length, 1)
  assert.equal(wide.teamId, 'uoa-team-everyone')
  assert.equal(wide.organizationId, 'uoa-org-current')
  assert.equal(wide.uoaTeam, true)
  assert.equal(wide.organizationWide, undefined, 'no claim that a local flag grants automatic membership')
})

test('a local session carries the organisation-wide flag on its membership row', () => {
  const me = { ...withOrganizationWideTeam('local-team'), auth: { ...uoaMe.auth, providerType: 'local-bootstrap' } }
  const wide = teamsFromMe(me as MeResponse).find((team) => team.teamId === WIDE_TEAM_ID)
  assert.equal(wide?.organizationWide, true)
  assert.equal(wide?.projectId, WIDE_PROJECT_ID)
})

test('a local session lists a team once when it names it under several of its projects', () => {
  // A family's team owns its Default and Parents projects; a parent belongs to both.
  const family = { teamId: 'family-team', teamName: 'The Carters' }
  const me = { ...uoaMe, auth: { ...uoaMe.auth, providerType: 'local-bootstrap' }, uoaTeams: [], memberships: [{
    organizationId: 'local-org', organizationName: 'Local organization', role: 'owner',
    projects: [
      { projectId: 'default-project', projectName: 'Default Project', teams: [family] },
      { projectId: 'parents-project', projectName: 'Parents', teams: [family] },
      { projectId: 'work-project', projectName: 'Work', teams: [{ teamId: 'work-team', teamName: 'Work' }] },
    ],
  }] }
  const teams = teamsFromMe(me as MeResponse)
  assert.deepEqual(teams.map((team) => [team.teamId, team.projectId, team.label]),
    [['family-team', 'default-project', 'The Carters'], ['work-team', 'work-project', 'Work']])
})
