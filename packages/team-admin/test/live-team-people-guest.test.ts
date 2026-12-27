import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'

import { listLiveTeamPeople } from '../src/live-team-people.js'
import { UoaRosterIdentityError } from '../src/uoa-org-roster.js'
import { withRosterSettings } from './uoa-roster-fixture.js'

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

  const team = { organizationId: ORG_ID, teamId: TEAM_ID }
  await assert.rejects(listLiveTeamPeople(prisma, team), UoaRosterIdentityError)
  const uoaIdentity = { organizationId: 'uoa-org-1', teamId: 'uoa-team-1', subject: 'sub-member',
    tokenVersion: 1, assuranceCredentialId: '00000000-0000-4000-8000-c33000000012' }
  await withRosterSettings(async () => {
    const people = await listLiveTeamPeople(prisma, { ...team, uoaIdentity }, {
      assuranceResolver: async scope => {
        assert.equal(scope.subject, uoaIdentity.subject)
        assert.equal(scope.assuranceCredentialId, uoaIdentity.assuranceCredentialId)
        return 'fixture-roster-assurance'
      },
      resolveHost: async () => ['93.184.216.34'],
      fetchImpl: async (url, init) => {
        assert.equal(url.pathname, '/org/organisations/uoa-org-1/teams/uoa-team-1/members')
        assert.ok(new Headers(init?.headers as Record<string, string>).has('x-uoa-subject-assertion'))
        return Response.json({
          data: [
            { orgRole: 'member', status: 'ACTIVE', subject: 'sub-member', teamRole: 'member' },
            { orgRole: 'guest', status: 'ACTIVE', subject: 'sub-guest', teamRole: 'guest' },
          ],
          meta: { hasMore: false },
        })
      },
    })
    assert.deepEqual(people, [
      { userId: MEMBER_ID },
      { isGuest: true, userId: GUEST_ID },
    ])
  })
})
