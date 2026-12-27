import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { PinnedFetch } from '@nessie/runtime'

import { listLiveTeamPeople } from '../src/live-team-people.js'
import { installGuestRosterSettings } from './guest-roster-settings.js'

installGuestRosterSettings()

const ORG_ID = '00000000-0000-4000-8000-c33000000001'
const TEAM_ID = '00000000-0000-4000-8000-c33000000002'
const MEMBER_ID = '00000000-0000-4000-8000-c33000000010'
const GUEST_ID = '00000000-0000-4000-8000-c33000000011'

test('listLiveTeamPeople marks live UOA guest rows with isGuest even before GuestSetup exists', async () => {
  const prisma = {
    team: {
      findFirst: async () => ({
        externalOrgId: 'uoa-org-1',
        externalTeamId: 'uoa-team-1',
        project: { organization: { externalOrgId: 'uoa-org-1' } },
      }),
    },
    user: {
      findFirst: async () => null,
      findMany: async () => [
        { id: MEMBER_ID, uoaSub: 'sub-member' },
        { id: GUEST_ID, uoaSub: 'sub-guest' },
      ],
    },
  } as unknown as PrismaClient

  const paths: string[] = []
  const people = await listLiveTeamPeople(
    prisma,
    { organizationId: ORG_ID, teamId: TEAM_ID, uoaIdentity: {
      organizationId: 'uoa-org-1', teamId: 'uoa-team-1', subject: 'sub-member', tokenVersion: 1,
    } },
    {
      resolveHost: async () => ['93.184.216.34'],
      fetchImpl: (async (url: URL) => {
        paths.push(url.pathname)
        return new Response(
          JSON.stringify({
            data: [
              { displayName: 'Regular Member', orgRole: 'member', status: 'ACTIVE', subject: 'sub-member', teamRole: 'member' },
              { displayName: 'QA Sales Guest', orgRole: 'guest', status: 'ACTIVE', subject: 'sub-guest', teamRole: 'guest' },
            ],
            meta: { hasMore: false },
          }),
          { headers: { 'content-type': 'application/json' }, status: 200 },
        )
      }) as PinnedFetch,
    },
  )

  assert.deepEqual(paths, ['/org/organisations/uoa-org-1/teams/uoa-team-1/members'])
  assert.deepEqual(people, [
    { userId: MEMBER_ID },
    { isGuest: true, userId: GUEST_ID },
  ])
})
