import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { createUoaHumanAdmission, prepareActorHumanAuthority, UoaOrgRequestRejectedError } from '@nessie/runtime'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { prepareMailboxAuthority, consumeMailboxAuthority } from './original-authority.js'

const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
  type: 'pkcs8', format: 'pem' }).toString()
const settings = { authBaseUrl: 'https://uoa.test', sourceDomain: 'nessie.test',
  configUrl: 'https://nessie.test/config', kid: 'test', clientSecret: 'fixture', privateKeyPem }
const identity = { subject: 'original-person', organizationId: 'external-org', teamId: 'external-team',
  tokenVersion: 3, assuranceCredentialId: randomUUID() }
const scope = { organizationId: randomUUID(), teamId: randomUUID(), userId: randomUUID(), uoaIdentity: identity }

const fixture = () => {
  let revoked = false, unavailable = false, now = Date.now(), network = 0
  const prisma = { uoaAssuranceCredential: {},
    $queryRaw: async () => [{ id: identity.assuranceCredentialId, subject: identity.subject,
      organizationId: identity.organizationId,
      teamId: identity.teamId, tokenVersion: identity.tokenVersion, clientDomain: settings.sourceDomain,
      revokedAt: revoked ? new Date() : null, expiresAt: new Date(now + 600_000) }],
    organization: { findUnique: async () => ({ externalOrgId: identity.organizationId }) },
    user: { findUnique: async () => ({ uoaSub: identity.subject }) },
    productAccountLink: { findUnique: async () => { throw new Error('Never adopt a later login') } },
    team: { findFirst: async () => ({ externalOrgId: identity.organizationId,
      externalTeamId: identity.teamId, systemManaged: false }), findMany: async () => [{ id: scope.teamId }] },
  } as unknown as PrismaClient
  const admission = createUoaHumanAdmission(prisma, { settings, resolveHost: async () => ['93.184.216.34'],
    assuranceResolver: async () => {
      if (revoked) throw new UoaOrgRequestRejectedError('UOA_ASSURANCE_REQUIRED', 403)
      return 'confidential-original-reference'
    }, fetchImpl: async (url: URL) => {
      network++
      if (unavailable) return new Response('{}', { status: 503 })
      return new Response(JSON.stringify(url.pathname === '/org/assurance/validate' ? {
        ok: true, active: true, assurance_id: 'original-assurance', policy_generation: 1, method: 'sso',
        expires_at: new Date(now + 600_000).toISOString(), recheck_by: new Date(now + 60_000).toISOString(),
      } : { org: { org_id: identity.organizationId, org_role: 'admin', teams: [identity.teamId],
        team_roles: { [identity.teamId]: 'member' } } }), { status: 200 })
    } }, () => now)
  return { prisma, admission, network: () => network, revoke: () => { revoked = true },
    outage: () => { unavailable = true }, advance: () => { now += 60_001 } }
}

test('frozen email retains its original proof and checks revocation under the passed transaction', async () => {
  const f = fixture()
  const prepared = await prepareMailboxAuthority(f.prisma, scope, { humanAuthorityAdmission: f.admission })
  assert.equal(prepared.status, 'allowed')
  if (prepared.status !== 'allowed') return
  const network = f.network()
  assert.equal((await consumeMailboxAuthority(f.prisma, prepared.proof, scope)).status, 'allowed')
  assert.equal(f.network(), network, 'transaction consume starts no HTTP')
  f.revoke()
  assert.equal((await consumeMailboxAuthority(f.prisma, prepared.proof, scope)).status, 'denied')
  assert.equal(f.network(), network)
})

test('email proof cannot cross user, team, original credential or JSON boundaries', async () => {
  const f = fixture()
  const prepared = await prepareMailboxAuthority(f.prisma, scope, { humanAuthorityAdmission: f.admission })
  assert.equal(prepared.status, 'allowed')
  if (prepared.status !== 'allowed') return
  for (const changed of [{ ...scope, userId: randomUUID() }, { ...scope, teamId: randomUUID() },
    { ...scope, organizationId: randomUUID() },
    { ...scope, uoaIdentity: { ...identity, assuranceCredentialId: randomUUID() } }]) {
    assert.equal((await consumeMailboxAuthority(f.prisma, prepared.proof, changed)).status, 'denied')
  }
  assert.equal((await consumeMailboxAuthority(f.prisma, JSON.parse(JSON.stringify(prepared.proof)), scope)).status,
    'denied')
  f.advance()
  assert.equal((await consumeMailboxAuthority(f.prisma, prepared.proof, scope)).status, 'expired')
})

test('background outage and missing legacy proof cannot adopt a current login', async () => {
  const f = fixture(); f.outage()
  assert.deepEqual(await prepareMailboxAuthority(f.prisma, scope, { humanAuthorityAdmission: f.admission }),
    { status: 'unavailable' })
  assert.equal((await prepareMailboxAuthority(f.prisma, { ...scope, uoaIdentity: undefined },
    { humanAuthorityAdmission: f.admission })).status, 'denied')
})

test('live mailbox caller must carry the same admitted original source', async () => {
  const f = fixture()
  const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: scope.userId },
    tenant: { organizationId: scope.organizationId, teamId: scope.teamId },
    actionContext: { requestId: 'email', uoaIdentity: identity } })
  const admitted = await prepareActorHumanAuthority(f.admission, actor)
  assert.ok(admitted.actorContext)
  const prepared = await prepareMailboxAuthority(f.prisma, scope, { actorContext: admitted.actorContext })
  assert.equal(prepared.status, 'allowed')
  if (prepared.status !== 'allowed') return
  assert.equal((await consumeMailboxAuthority(f.prisma, prepared.proof, scope)).status, 'allowed')
  const serialized = await prepareMailboxAuthority(f.prisma, scope,
    { actorContext: JSON.parse(JSON.stringify(admitted.actorContext)) })
  assert.equal(serialized.status, 'allowed')
  if (serialized.status === 'allowed') assert.equal(
    (await consumeMailboxAuthority(f.prisma, serialized.proof, scope)).status, 'expired')
})
