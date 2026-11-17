import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import type { ConnectorConnectionContext } from '@nessie/comms-connect'

import {
  CallLinkError,
  CommsCredentialCoordinatorError,
  createCallLinkForTeamUser,
  type CreateCallLinkDependencies,
} from '../src/index.js'

const TEAM_ID = '00000000-0000-4000-8000-000000000001'
const USER_ID = '00000000-0000-4000-8000-000000000002'
const ORGANIZATION_ID = '00000000-0000-4000-8000-000000000003'

const googleCredential: ConnectorConnectionContext = {
  id: '00000000-0000-4000-8000-000000000004',
  organizationId: ORGANIZATION_ID,
  ownerUserId: USER_ID,
  provider: 'google',
  externalTenantId: 'person@example.com',
  externalUserId: 'person@example.com',
  credential: {
    accessToken: 'access-token',
    refreshToken: 'refresh-token',
    scopes: ['https://www.googleapis.com/auth/meetings.space.created'],
  },
}

const fakePrisma = (callProvider = 'google_meet'): PrismaClient => ({
  team: {
    findFirst: async () => ({ externalOrgId: null, externalTeamId: null,
      project: { organization: { externalOrgId: null } } }),
    findUnique: async () => ({
      callProvider,
      project: { organizationId: ORGANIZATION_ID },
    }),
  },
  organizationMember: {
    findFirst: async () => ({ id: 'membership-1', role: 'member' }),
  },
  teamMember: {
    findUnique: async () => ({ id: 'team-membership-1' }),
  },
  commsConnection: {
    updateMany: async () => ({ count: 1 }),
  },
} as unknown as PrismaClient)

// Every caller here names the team itself, so `team_member` is the entitlement
// it must hold. `startCallForUser` is the `channel_member` caller.
const teamMemberInput = {
  entitlement: 'team_member',
  organizationId: ORGANIZATION_ID,
  teamId: TEAM_ID,
  userId: USER_ID,
} as const

const baseDependencies = (): CreateCallLinkDependencies => ({
  encryptionSecret: 'encryption-secret',
  env: {
    NESSIE_COMMS_GOOGLE_CLIENT_ID: 'client-id',
    NESSIE_COMMS_GOOGLE_CLIENT_SECRET: 'client-secret',
  },
  loadGoogleCredential: async () => googleCredential,
  createGoogleMeeting: async () => 'https://meet.google.com/abc-defg-hij',
})

test('dispatches Google Meet through the selected user credential', async () => {
  let receivedAccessToken: string | undefined
  const result = await createCallLinkForTeamUser(
    fakePrisma(),
    teamMemberInput,
    {
      ...baseDependencies(),
      createGoogleMeeting: async (accessToken) => {
        receivedAccessToken = accessToken
        return 'https://meet.google.com/abc-defg-hij'
      },
    },
  )

  assert.equal(receivedAccessToken, 'access-token')
  assert.deepEqual(result, {
    provider: 'google_meet',
    meetingUri: 'https://meet.google.com/abc-defg-hij',
  })
})

test('dispatches Jitsi without loading a Google credential', async () => {
  let loadedGoogle = false
  const result = await createCallLinkForTeamUser(
    fakePrisma('jitsi'),
    teamMemberInput,
    {
      ...baseDependencies(),
      env: { NESSIE_JITSI_DOMAIN: 'jitsi.example.com' },
      randomBytes: () => new Uint8Array(16),
      loadGoogleCredential: async () => {
        loadedGoogle = true
        return googleCredential
      },
    },
  )

  assert.equal(loadedGoogle, false)
  assert.deepEqual(result, {
    provider: 'jitsi',
    meetingUri: 'https://jitsi.example.com/nessie-aaaaaaaaaaaaaaaaaaaaaaaaaa',
  })
})

test('Microsoft Teams is unconfigured until a Microsoft client is registered', async () => {
  await assert.rejects(
    createCallLinkForTeamUser(
      fakePrisma('microsoft_teams'),
      teamMemberInput,
      baseDependencies(),
    ),
    (error: unknown) => error instanceof CallLinkError
      && error.code === 'PROVIDER_NOT_CONFIGURED',
  )
})

const microsoftCredential: ConnectorConnectionContext = {
  ...googleCredential,
  provider: 'microsoft',
  credential: { accessToken: 'graph-token', scopes: ['OnlineMeetings.ReadWrite'] },
}

const teamsDependencies = (): CreateCallLinkDependencies => ({
  ...baseDependencies(),
  env: { NESSIE_COMMS_MICROSOFT_CLIENT_ID: 'microsoft-client' },
  loadMicrosoftCredential: async () => microsoftCredential,
  createTeamsMeeting: async () => ({ joinUrl: 'https://teams.microsoft.com/l/meetup-join/abc' }),
  now: () => new Date('2026-11-17T10:00:00.000Z'),
})

test('creates a Teams link with the caller’s own Microsoft meeting permission', async () => {
  let asked: { capabilityId?: string; userId?: string } = {}
  let meeting: { token?: string; start?: string; end?: string } = {}
  const result = await createCallLinkForTeamUser(fakePrisma('microsoft_teams'), teamMemberInput, {
    ...teamsDependencies(),
    loadMicrosoftCredential: async (_prisma, input) => {
      asked = { capabilityId: input.capabilityId, userId: input.userId }
      return microsoftCredential
    },
    createTeamsMeeting: async (_fetch, token, input) => {
      meeting = { token, start: input.start.toISOString(), end: input.end.toISOString() }
      return { joinUrl: 'https://teams.microsoft.com/l/meetup-join/abc' }
    },
  })
  assert.deepEqual(asked, { capabilityId: 'teams.meetings.create', userId: USER_ID })
  assert.deepEqual(meeting, {
    token: 'graph-token', start: '2026-11-17T10:00:00.000Z', end: '2026-11-17T11:00:00.000Z',
  })
  assert.deepEqual(result, { provider: 'microsoft_teams', meetingUri: 'https://teams.microsoft.com/l/meetup-join/abc' })
})

const teamsCredentialCases = [
  ['CONNECTION_NOT_FOUND', 'MICROSOFT_NOT_CONNECTED'],
  ['SCOPE_MISSING', 'TEAMS_SCOPE_MISSING'],
  ['CAPABILITY_BLOCKED', 'TEAMS_SCOPE_MISSING'],
  ['AMBIGUOUS_ACCOUNT', 'MICROSOFT_ACCOUNT_AMBIGUOUS'],
  ['NEEDS_REAUTHORIZATION', 'MICROSOFT_REAUTH_REQUIRED'],
] as const

for (const [credentialCode, callLinkCode] of teamsCredentialCases) {
  test(`a Teams link maps ${credentialCode} to ${callLinkCode}`, async () => {
    let created = false
    await assert.rejects(
      createCallLinkForTeamUser(fakePrisma('microsoft_teams'), teamMemberInput, {
        ...teamsDependencies(),
        loadMicrosoftCredential: async () => {
          throw new CommsCredentialCoordinatorError(credentialCode)
        },
        createTeamsMeeting: async () => {
          created = true
          return { joinUrl: 'https://teams.microsoft.com/l/meetup-join/never' }
        },
      }),
      (error: unknown) => error instanceof CallLinkError && error.code === callLinkCode,
    )
    assert.equal(created, false)
  })
}

test('a Graph failure is TEAMS_LINK_FAILED, never a guessed link', async () => {
  await assert.rejects(
    createCallLinkForTeamUser(fakePrisma('microsoft_teams'), teamMemberInput, {
      ...teamsDependencies(),
      createTeamsMeeting: async () => {
        throw new Error('personal accounts are not supported')
      },
    }),
    (error: unknown) => error instanceof CallLinkError && error.code === 'TEAMS_LINK_FAILED',
  )
})

const credentialErrorCases = [
  ['CONNECTION_NOT_FOUND', 'GOOGLE_NOT_CONNECTED'],
  ['SCOPE_MISSING', 'MEET_SCOPE_MISSING'],
  ['NEEDS_REAUTHORIZATION', 'GOOGLE_REAUTH_REQUIRED'],
] as const

for (const [credentialCode, callLinkCode] of credentialErrorCases) {
  test(`maps ${credentialCode} to ${callLinkCode}`, async () => {
    await assert.rejects(
      createCallLinkForTeamUser(
        fakePrisma(),
        teamMemberInput,
        {
          ...baseDependencies(),
          loadGoogleCredential: async () => {
            throw new CommsCredentialCoordinatorError(credentialCode)
          },
        },
      ),
      (error: unknown) => error instanceof CallLinkError
        && error.code === callLinkCode,
    )
  })
}

test('maps a Meet provider failure to MEET_LINK_FAILED', async () => {
  await assert.rejects(
    createCallLinkForTeamUser(
      fakePrisma(),
      teamMemberInput,
      {
        ...baseDependencies(),
        createGoogleMeeting: async () => {
          throw new Error('provider unavailable')
        },
      },
    ),
    (error: unknown) => error instanceof CallLinkError
      && error.code === 'MEET_LINK_FAILED',
  )
})
