import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PERSON_MESSAGE_AUTHORSHIP } from '@nessie/schemas'
import { claimKelpieConnection, createKelpiePresentation } from '@nessie/runtime/kelpie'
import { kelpieFixture } from '../../packages/runtime/test/kelpie-fixture.js'
import { registerKelpiePresentationRoutes } from '../src/routes/kelpie-presentation.js'
import type { RouteDeps } from '../src/routes/types.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const pair = generateKeyPairSync('rsa', { modulusLength: 2048 })

dbTest('the authenticated Browser interface binds readiness to the requesting document, team and person', async t => {
  const f = await kelpieFixture(t, { boundUoa: true })
  await f.prisma.productAccountLink.create({ data: { organizationId: f.org.id, userId: f.user.id,
    productSlug: 'nessie', status: 'linked', uoaSub: f.owner.subject, uoaTokenVersion: 1 } })
  const clientId = randomUUID()
  const message = await f.prisma.message.create({ data: { threadId: f.thread.id, userId: f.user.id, role: 'user',
    content: 'Ukaž mi to', metadata: { authorship: PERSON_MESSAGE_AUTHORSHIP, nativeBrowserClientId: clientId } } })
  const call = await f.prisma.toolCall.create({ data: { runId: f.run.id, agentId: f.agent.id,
    toolName: 'kelpie_browsers', inputSummary: '', startedAt: new Date() } })
  await createKelpiePresentation(f.prisma, { owner: f.owner, requesterUserId: f.user.id, organizationId: f.org.id,
    teamId: f.team.id, threadId: f.thread.id, messageId: message.id, runId: f.run.id, toolCallId: call.id })
  let actor = f.input.resumeState.actorContext
  const app = Fastify()
  const deps = { prisma: f.prisma, requireActorContext: () => actor } as unknown as RouteDeps
  registerKelpiePresentationRoutes(app, deps, {
    settings: { authBaseUrl: f.owner.issuer, clientSecret: 'test-only', sourceDomain: 'api.example.test',
      configUrl: 'https://api.example.test/config.jwt', kid: 'test',
      privateKeyPem: pair.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString() },
    fetchImpl: (async () => new Response(JSON.stringify({
      org: { org_id: f.org.externalOrgId, org_role: 'member', teams: [f.team.externalTeamId],
        team_roles: { [f.team.externalTeamId!]: 'member' } },
    }))) as never, resolveHost: async () => ['8.8.8.8'],
  })
  t.after(() => app.close())
  const query = '?threadId=' + f.thread.id + '&clientId=' + clientId
  const list = await app.inject({ method: 'GET', url: '/api/v1/integrations/kelpie/presentations' + query })
  assert.equal(list.statusCode, 200)
  assert.equal(list.headers['cache-control'], 'private, no-store')
  assert.deepEqual(list.json().data.requests.map((r: { id: string }) => r.id), [call.id])
  const wrongClient = await app.inject({ method: 'GET',
    url: '/api/v1/integrations/kelpie/presentations?threadId=' + f.thread.id + '&clientId=' + randomUUID() })
  assert.deepEqual(wrongClient.json().data.requests, [])
  const ack = (body: Record<string, unknown>) => app.inject({ method: 'POST', url: '/api/v1/integrations/kelpie/presentations/' + call.id + query, payload: body })
  assert.equal((await ack({ clientId: randomUUID(), status: 'failed' })).statusCode, 409)
  assert.equal((await ack({ clientId, status: 'ready', installationId: randomUUID() })).json().data.acknowledged, false)
  await claimKelpieConnection(f.prisma, f.owner, { ...f.hello, capabilities: ['browser.control.v1'] })
  assert.equal((await ack({ clientId, status: 'ready', installationId: f.hello.installationId })).json().data.acknowledged, true)
  actor = { ...actor, tenant: { ...actor.tenant, teamId: randomUUID() as typeof actor.tenant.teamId } }
  assert.equal((await app.inject({ method: 'GET', url: '/api/v1/integrations/kelpie/presentations' + query })).statusCode, 404)
})
