import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID, verify } from 'node:crypto'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { requestHash } from '@remember-ninja/learning'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { createRememberLearningClient } from '../src/remember-client.js'

test('broker binds every fresh operation to frozen identity, endpoint and exact body', async () => {
  const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const user = randomUUID()
  const agent = randomUUID()
  const actor: AuthorizedActionContext = { actor: { actorId: user, actorType: 'user', roles: ['owner'] },
    tenant: { organizationId: randomUUID(), teamId: randomUUID() },
    actionContext: { requestId: randomUUID(), effectiveUserId: user,
      uoaIdentity: { subject: 'subject', organizationId: 'org', teamId: 'team', tokenVersion: 5 },
      uoaTeamRoles: { oldTeam: 'owner' } }, verification: { challengeId: 'challenge', proof: 'not-for-storage' } }
  const grants: unknown[] = []
  let checks = 0
  let exchanges = 0
  const requests: Array<{ endpoint: string; headers: Headers }> = []
  const client = createRememberLearningClient({
    prisma: { learningSourceGrant: {
      create: async (input: unknown) => { grants.push(input) },
    } } as unknown as PrismaClient,
    baseUrl: 'https://api.remember.ninja', audience: 'https://api.remember.ninja', issuer: 'https://api.nessie.works',
    now: () => 2_000_000,
    settings: { authBaseUrl: 'https://authentication.example.test', sourceDomain: 'api.nessie.works',
      configUrl: 'https://api.nessie.works/uoa/config', clientSecret: 'fixture-only', kid: 'fixture',
      privateKeyPem: keys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() },
    liveAuthority: async () => { checks++ },
    delegation: { requestHeaders: async (attribution, options) => {
      assert.equal(attribution.uoaIdentity?.subject, 'subject')
      assert.equal(options.delegationScope, 'memory.read')
      assert.equal(options.audience, 'https://api.remember.ninja')
      exchanges++
      return { 'X-UOA-Delegation': 'fixture-delegation' }
    } },
    fetch: async (url, init) => {
      requests.push({ endpoint: new URL(String(url)).pathname, headers: new Headers(init?.headers) })
      return new Response(JSON.stringify({ status: 'success', data: { acknowledged: true } }), {
        headers: { 'content-type': 'application/json' },
      })
    },
  }, { actorContext: actor, agentId: agent, runId: null, destinationId: `knowledge:${agent}` })
  await client.call('health', {})
  await client.call('health', {})
  assert.equal(checks, 10)
  assert.equal(exchanges, 2)
  assert.equal(grants.length, 2)
  assert.equal(JSON.stringify(grants).includes('not-for-storage'), false)
  assert.equal(JSON.stringify(grants).includes('uoaTeamRoles'), false)
  assert.equal(JSON.stringify(grants).includes('"roles"'), false)
  const token = requests[0]!.headers.get('X-Nessie-Memory-Context')!
  const [header, payload, signature] = token.split('.')
  assert.equal(verify('RSA-SHA256', Buffer.from(`${header}.${payload}`), keys.publicKey,
    Buffer.from(signature!, 'base64url')), true)
  const claims = JSON.parse(Buffer.from(payload!, 'base64url').toString())
  assert.equal(claims.binding.bodyHash, requestHash({ endpoint: 'health', body: {} }))
  assert.equal(claims.binding.subject, 'subject')
  assert.equal(claims.binding.localOrganizationId, actor.tenant.organizationId)
  assert.equal(claims.exp - claims.iat, 30)
  assert.equal(claims.aud, 'https://api.remember.ninja')
  assert.equal(claims.iss, 'https://api.nessie.works')
  assert.notEqual(requests[0]!.headers.get('X-Nessie-Memory-Context'), requests[1]!.headers.get('X-Nessie-Memory-Context'))
})
