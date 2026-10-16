import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { TeamApiRecordSchema } from '@nessie/schemas'
import { registerTeamRoutes } from '../src/routes/teams.js'

const TEAM_ID = '0b6f1c2a-3d4e-4f50-8a61-72839a4b5c6d'
const PROJECT_ID = '1b6f1c2a-3d4e-4f50-8a61-72839a4b5c6d'

test('GET teams response preserves directory ownership and provider availability', async () => {
  const app = Fastify({ logger: false })
  registerTeamRoutes(app, {
    prisma: {
      team: {
        findMany: async () => [{
          id: TEAM_ID,
          name: 'Operations',
          projectId: PROJECT_ID,
          externalTeamId: 'uoa-team-private-id',
          callProvider: 'jitsi',
          createdAt: new Date('2026-10-16T12:00:00.000Z'),
          members: [{ userId: '2b6f1c2a-3d4e-4f50-8a61-72839a4b5c6d' }],
          projects: [],
          organizationWide: false,
        }],
      },
    },
    requireActorContext: () => ({
      actor: {
        actorId: '2b6f1c2a-3d4e-4f50-8a61-72839a4b5c6d',
        actorType: 'user',
        roles: ['owner'],
      },
      tenant: {
        organizationId: '3b6f1c2a-3d4e-4f50-8a61-72839a4b5c6d',
        projectId: PROJECT_ID,
        teamId: TEAM_ID,
      },
      actionContext: { requestId: 'team-api-contract' },
    }),
    requireOrgAdmin: () => true,
    resolveMembershipRole: () => null,
    MEMBERSHIP_ROLES: ['owner', 'admin', 'member', 'viewer'],
  } as never)

  try {
    const response = await app.inject({ method: 'GET', url: '/api/teams' })
    assert.equal(response.statusCode, 200)
    const payload = response.json() as { data: unknown[] }
    const [team] = TeamApiRecordSchema.array().parse(payload.data)
    assert.equal(team?.externallyManaged, true)
    assert.equal(typeof team?.callProviderAvailability.google_meet, 'boolean')
    assert.equal('externalTeamId' in (team ?? {}), false)
  } finally {
    await app.close()
  }
})
