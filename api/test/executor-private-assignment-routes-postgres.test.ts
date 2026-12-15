import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { privateAssignmentFixture, assignmentSettings } from '../../packages/executor-manage/test/private-assignment-fixture.js'
import { registerExecutorSharingRoutes } from '../src/routes/executor-sharing.js'
import { createUoaIdentityDirectory } from '../src/services/uoa-identity-directory.js'
import { prepareExecutorAssignmentPeople } from '../src/services/executor-assignment-people.js'
import { registerApiErrorHandler } from '../src/lib/error-handler.js'
import type { RouteDeps } from '../src/routes/types.js'

if (!process.env.DATABASE_URL) throw new Error('PRIVATE_ASSIGNMENT_API_REQUIRES_ISOLATED_DATABASE')

test('the real People API creates, reads and revokes a UOA-only grant through the signed exact-team roster', async () => {
  const f = await privateAssignmentFixture()
  const environment = {
    UOA_BASE_URL: assignmentSettings.authBaseUrl, UOA_DOMAIN: assignmentSettings.sourceDomain,
    UOA_CONFIG_URL: assignmentSettings.configUrl, UOA_JWKS_URL: 'https://nessie.test/jwks',
    UOA_REDIRECT_URL: 'https://nessie.test/callback', UOA_CONFIG_JWT_KID: assignmentSettings.kid,
    UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(assignmentSettings.privateKeyPem).toString('base64'),
    UOA_CLIENT_SECRET: assignmentSettings.clientSecret,
  }
  const saved = Object.fromEntries(Object.keys(environment).map(key => [key, process.env[key]]))
  Object.assign(process.env, environment)
  const app = Fastify()
  let actor = f.owner
  const directory = createUoaIdentityDirectory({ rosterDeps: { ...f.transport, assuranceResolver: f.assuranceResolver } })
  const deps = { prisma: f.prisma, uoaIdentityDirectory: directory,
    requireActorContext: () => actor, requireUserActor: () => true,
    realtimeHub: { publishWs: async () => undefined },
    personDisplays: { resolve: async (_db: unknown, input: { userIds: string[] }) => input.userIds.map(userId => ({
      userId, displayName: `Live ${userId}`, email: `${userId}@uoa.test`,
    })) },
  } as unknown as RouteDeps
  registerApiErrorHandler(app)
  registerExecutorSharingRoutes(app, deps)
  const url = `/api/v1/executors/${f.executorId}/sharing`
  const set = (userId: string, role: 'use' | 'admin' | null) => app.inject({ method: 'PUT', url,
    payload: { teamId: f.teamId, change: { kind: 'person', userId, role } } })
  try {
    const created = await set(f.memberId, 'use')
    assert.equal(created.statusCode, 200, created.body)
    const listing = await app.inject({ method: 'GET', url: `${url}?teamId=${f.teamId}` })
    assert.equal(listing.statusCode, 200, listing.body)
    assert.equal(listing.json().data.people.find((row: { userId: string }) => row.userId === f.memberId).role, 'use')
    assert.equal((await set(f.otherId, 'use')).statusCode, 403, 'another team is not a recipient')
    f.allowed.delete(f.memberId)
    assert.equal((await set(f.memberId, 'admin')).statusCode, 403, 'a departed recipient cannot receive or upgrade a grant')
    assert.equal((await set(f.memberId, null)).statusCode, 200, 'a departed recipient can still lose its product grant')
    assert.equal(await f.raw.executorPrivateAssignment.count({ where: { executorId: f.executorId, userId: f.memberId } }), 0)
    actor = await f.actorFor(f.adminId)
    assert.equal((await set(f.ownerId, 'use')).statusCode, 403, 'org admin is not computer admin')
    actor = f.owner
    f.setRoster([{ subject: ` ${f.subjects.get(f.memberId)!} `, status: 'ACTIVE', orgRole: 'member', teamRole: 'member' }])
    assert.equal((await set(f.memberId, 'use')).statusCode, 503, 'malformed UOA subjects never trim into existing anchors')
    f.setRoster([{ subject: f.subjects.get(f.ownerId), status: 'ACTIVE', orgRole: 'owner', teamRole: 'member' },
      { subject: f.subjects.get(f.ownerId), status: 'ACTIVE', orgRole: 'owner', teamRole: 'member' }])
    assert.equal((await set(f.ownerId, 'admin')).statusCode, 503, 'duplicate UOA subjects cannot merge grant identities')
    f.setRoster(undefined)
    const foreignTeam = { ...actor, tenant: { ...actor.tenant, teamId: f.projectId } }
    await assert.rejects(prepareExecutorAssignmentPeople(deps, foreignTeam))
    f.allowed.delete(f.ownerId)
    assert.equal((await set(f.memberId, 'use')).statusCode, 403, 'a held carrier is refreshed at the write boundary')
    assert.equal(await f.raw.organizationMember.count({ where: { organizationId: f.organizationId } }), 0)
    assert.equal(await f.raw.teamMember.count({ where: { teamId: f.teamId } }), 0)
  } finally {
    await app.close()
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    await f.cleanup()
  }
})
