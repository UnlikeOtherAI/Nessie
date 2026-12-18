import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import websocket from '@fastify/websocket'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { createKelpieJob } from '@nessie/runtime/kelpie'
import { kelpieFixture } from '../../packages/runtime/test/kelpie-fixture.js'
import { registerKelpieRoutes } from '../src/routes/kelpie.js'
import type { RouteDeps } from '../src/routes/types.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const pair = generateKeyPairSync('rsa', { modulusLength: 2048 })
dbTest('personal job summaries, reads and stop enforce requester, selected team and current source disclosure', async t => {
  const f = await kelpieFixture(t)
  const externalOrgId = `uoa-org-${randomUUID()}`
  const externalTeamId = `uoa-team-${randomUUID()}`
  const assuranceCredentialId = randomUUID()
  await f.prisma.organization.update({ where: { id: f.org.id }, data: { externalOrgId } })
  await f.prisma.team.update({ where: { id: f.team.id }, data: { externalOrgId, externalTeamId } })
  await f.prisma.productAccountLink.create({ data: { organizationId: f.org.id, userId: f.user.id,
    productSlug: 'nessie', status: 'linked', uoaSub: f.owner.subject, uoaTokenVersion: 1 } })
  let actor: AuthorizedActionContext = { ...f.input.resumeState.actorContext, actionContext: {
    ...f.input.resumeState.actorContext.actionContext,
    uoaIdentity: { subject: f.owner.subject, organizationId: externalOrgId,
      teamId: externalTeamId, tokenVersion: 1, assuranceCredentialId },
  } }
  const app = Fastify()
  await app.register(websocket)
  registerKelpieRoutes(app, { prisma: f.prisma, encryptionKeyRing: f.ring,
    uoaAssuranceResolver: async (scope: { assuranceCredentialId?: string }) => {
      assert.equal(scope.assuranceCredentialId, assuranceCredentialId)
      return 'fixture-person-assurance'
    },
    requireActorContext: () => actor, requireUserActor: () => true } as unknown as RouteDeps,
  async () => undefined, () => true, {
    settings: { authBaseUrl: f.owner.issuer, clientSecret: 'test-only', sourceDomain: 'api.example.test',
      configUrl: 'https://api.example.test/config.jwt', kid: 'test',
      privateKeyPem: pair.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString() },
    fetchImpl: (async () => new Response(JSON.stringify({
      org: { org_id: externalOrgId, org_role: 'member', teams: [externalTeamId],
        team_roles: { [externalTeamId]: 'member' } },
    }))) as never, resolveHost: async () => ['8.8.8.8'],
  })
  t.after(() => app.close())
  const job = await createKelpieJob(f.prisma, f.ring, f.input)
  const list = () => app.inject({ method: 'GET', url: `/api/v1/integrations/kelpie/jobs?threadId=${f.thread.id}` })
  const get = () => app.inject({ method: 'GET', url: `/api/v1/integrations/kelpie/jobs/${job.id}` })
  const stop = () => app.inject({ method: 'DELETE', url: `/api/v1/integrations/kelpie/jobs/${job.id}` })
  const response = await list()
  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.json().data.map((row: { id: string }) => row.id), [job.id])
  assert.deepEqual(Object.keys(response.json().data[0]).sort(),
    ['cancelling', 'createdAt', 'deviceId', 'finishedAt', 'id', 'operation', 'state', 'threadId'].sort())
  assert.equal((await app.inject({ method: 'GET', url: `/api/v1/integrations/kelpie/jobs?threadId=${randomUUID()}` })).json().data.length, 0)
  assert.equal((await get()).statusCode, 200)
  const peer = await f.prisma.user.create({ data: { displayName: 'Synthetic peer', email: `${randomUUID()}@example.test` } })
  t.after(async () => { await f.prisma.user.delete({ where: { id: peer.id } }); await f.prisma.$disconnect() })
  await f.prisma.kelpieJob.update({ where: { id: job.id }, data: { requesterUserId: peer.id } })
  assert.deepEqual((await list()).json().data, [])
  assert.equal((await get()).statusCode, 404)
  assert.equal((await stop()).statusCode, 404)
  await f.prisma.kelpieJob.update({ where: { id: job.id }, data: { requesterUserId: f.user.id } })
  const otherTeam = await f.prisma.team.create({ data: { projectId: f.team.projectId, name: 'Other team',
    externalOrgId, externalTeamId: `other-${randomUUID()}` } })
  await f.prisma.kelpieJob.update({ where: { id: job.id }, data: { teamId: otherTeam.id } })
  assert.deepEqual((await list()).json().data, [])
  assert.equal((await get()).statusCode, 404)
  assert.equal((await stop()).statusCode, 404)
  await f.prisma.kelpieJob.update({ where: { id: job.id }, data: { teamId: f.team.id } })
  await f.prisma.runBasisScope.create({ data: { runId: f.run.id, organizationId: f.org.id,
    scopeType: 'user', scopeId: peer.id } })
  assert.deepEqual((await list()).json().data, [])
  assert.equal((await get()).statusCode, 404)
  assert.equal((await stop()).statusCode, 404)
  await f.prisma.runBasisScope.deleteMany({ where: { runId: f.run.id } })
  assert.equal((await stop()).statusCode, 200)
  assert.equal((await list()).json().data[0].cancelling, true)
  for (let index = 0; index < 21; index++) {
    await createKelpieJob(f.prisma, f.ring, { ...f.input, toolCallId: randomUUID() })
  }
  assert.equal((await list()).json().data.length, 20)
  actor = { ...actor, actionContext: { ...actor.actionContext,
    uoaIdentity: { ...actor.actionContext.uoaIdentity!, subject: 'unrelated-account' } } }
  assert.equal((await list()).statusCode, 403)
  assert.equal((await get()).statusCode, 403)
})
