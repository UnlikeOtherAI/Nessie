import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { resolveKelpieOwner } from '../src/kelpie-owner.js'

const pair = generateKeyPairSync('rsa', { modulusLength: 2048 })
const settings = { authBaseUrl: 'https://uoa.example.test', clientSecret: 'test-only',
  sourceDomain: 'api.example.test', configUrl: 'https://api.example.test/config.jwt', kid: 'test',
  privateKeyPem: pair.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString() }
const orgId = randomUUID(), teamId = randomUUID(), userId = randomUUID()
const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: userId },
  tenant: { organizationId: orgId, teamId }, actionContext: { requestId: randomUUID(),
    uoaIdentity: { subject: 'account-1', organizationId: 'uoa-org', teamId: 'uoa-team', tokenVersion: 1 } } })
const prisma = { user: { findUnique: async () => ({ uoaSub: 'account-1' }) },
  organization: { findUnique: async () => ({ externalOrgId: 'uoa-org' }) },
  organizationMember: { findFirst: async () => ({ id: randomUUID() }) },
  productAccountLink: { findUnique: async () => ({ status: 'linked', uoaSub: 'account-1', uoaTokenVersion: 1 }) },
  team: { findMany: async () => [{ id: teamId }] } }
test('owner comes only from verified request subject and fresh selected-team UOA proof', async () => {
  let calls = 0
  const fetchImpl = (async () => {
    calls++
    return new Response(JSON.stringify({ org: { org_id: 'uoa-org', org_role: 'member', teams: ['uoa-team'], team_roles: { 'uoa-team': 'member' } } }))
  }) as never
  const deps = { settings, fetchImpl, resolveHost: async () => ['8.8.8.8'] }
  assert.deepEqual(await resolveKelpieOwner(prisma as never, actor, deps), { issuer: settings.authBaseUrl, subject: 'account-1' })
  assert.equal(calls, 1)
  await assert.rejects(resolveKelpieOwner(prisma as never, { ...actor,
    tenant: { ...actor.tenant, teamId: randomUUID() as never } }, deps), /no longer available/)
  await assert.rejects(resolveKelpieOwner(prisma as never, actor, { ...deps, settings: null }), /verified UOA/)
  await assert.rejects(resolveKelpieOwner(prisma as never, actor, { ...deps,
    fetchImpl: (async () => new Response('{}', { status: 503 })) as never }), /temporarily unavailable/)
})
