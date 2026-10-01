import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { TeamScopeError } from '@nessie/db'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { createRememberLearningClient } from '../src/remember-client.js'

test('actor JSON and a successful delegation cannot replace an admitted outbound source', async () => {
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
  let requests = 0
  const client = createRememberLearningClient({
    prisma: { $transaction: async (body: (tx: object) => Promise<void>) => body({}), learningSourceGrant: {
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
      void url; void init
      requests++
      return new Response(JSON.stringify({ status: 'success', data: { acknowledged: true } }), {
        headers: { 'content-type': 'application/json' },
      })
    },
  }, { actorContext: actor, agentId: agent, runId: null, destinationId: `knowledge:${agent}` })
  await assert.rejects(client.call('health', {}), TeamScopeError)
  assert.equal(checks, 2)
  assert.equal(exchanges, 1)
  assert.equal(grants.length, 0)
  assert.equal(requests, 0)
  assert.equal(JSON.stringify(grants).includes('not-for-storage'), false)
  assert.equal(JSON.stringify(grants).includes('uoaTeamRoles'), false)
  assert.equal(JSON.stringify(grants).includes('"roles"'), false)
})
