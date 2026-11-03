import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { createUoaHumanAdmission } from '../src/uoa-human-admission.js'
import { createUoaOrgMeRequestScope, readUoaOrgMe, retireUoaOrgMeRequestScope,
  UoaOrgMeRequestScopeError } from '../src/uoa-org-me.js'
import { UoaOrgRequestRejectedError } from '../src/uoa-org-request.js'

const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
  type: 'pkcs8', format: 'pem' }).toString()
const settings = { authBaseUrl: 'https://uoa.test', sourceDomain: 'nessie.test',
  configUrl: 'https://nessie.test/config', kid: 'test', clientSecret: 'fixture', privateKeyPem }
const identity = { subject: 'original-person', organizationId: 'external-org', teamId: 'external-team',
  tokenVersion: 3, assuranceCredentialId: 'original-proof' }
const scope = { organizationId: 'local-org', teamId: 'local-team', userId: 'local-person', uoaIdentity: identity }

const fixture = () => {
  let now = Date.now()
  let revoked = false
  let unavailable = false
  let principal = identity.subject
  const paths: string[] = []
  let custodyReads = 0
  const prisma = {
    uoaAssuranceCredential: {},
    $queryRaw: async () => [{ id: identity.assuranceCredentialId,
      subject: identity.subject, organizationId: identity.organizationId,
      teamId: identity.teamId, tokenVersion: identity.tokenVersion, clientDomain: settings.sourceDomain,
      revokedAt: revoked ? new Date() : null, expiresAt: new Date(now + 600_000) }],
    organization: { findUnique: async () => ({ externalOrgId: identity.organizationId }) },
    user: { findUnique: async () => ({ uoaSub: principal }) },
    productAccountLink: { findUnique: async () => { throw new Error('Latest login is never authority') } },
    team: { findFirst: async () => ({ externalOrgId: identity.organizationId,
      externalTeamId: identity.teamId, systemManaged: false }), findMany: async () => [{ id: scope.teamId }] },
  } as unknown as PrismaClient
  const deps = { settings, resolveHost: async () => ['93.184.216.34'],
    assuranceResolver: async () => {
      custodyReads += 1
      if (revoked) throw new UoaOrgRequestRejectedError('UOA_ASSURANCE_REQUIRED', 403)
      return 'confidential-original-reference'
    }, fetchImpl: async (url: URL) => {
      paths.push(url.pathname)
      if (unavailable) return new Response('{}', { status: 503 })
      return new Response(JSON.stringify(url.pathname === '/org/assurance/validate' ? {
        ok: true, active: true, assurance_id: 'original-assurance', policy_generation: 1, method: 'sso',
        expires_at: new Date(now + 600_000).toISOString(), recheck_by: new Date(now + 60_000).toISOString(),
      } : { org: { org_id: identity.organizationId, org_role: 'admin', teams: [identity.teamId],
        team_roles: { [identity.teamId]: 'member' } } }), { status: 200 })
    } }
  return { prisma, deps, paths, now: () => now, reads: () => custodyReads,
    advance: (ms: number) => { now += ms }, revoke: () => { revoked = true },
    outage: () => { unavailable = true }, rebind: () => { principal = 'different-person' } }
}

test('protected uses retain an absolute deadline while checking original local custody every time', async () => {
  const f = fixture()
  const admit = createUoaHumanAdmission(f.prisma, f.deps, f.now)
  const first = await admit(scope)
  assert.equal(first.status, 'allowed')
  if (first.status !== 'allowed') return
  assert.equal(first.entitlements.kind, 'uoa')
  const deadline = first.recheckBy!.getTime()
  first.recheckBy!.setFullYear(2099)
  const before = f.reads()
  f.advance(20_000)
  const second = await admit(scope)
  assert.equal(second.status, 'allowed')
  if (second.status === 'allowed') assert.equal(second.recheckBy!.getTime(), deadline)
  assert.ok(f.reads() > before)
  assert.equal(f.paths.length, 2)
  f.revoke()
  assert.deepEqual(await admit(scope), { status: 'denied', interactionRequired: true })
  assert.equal(f.paths.length, 2)
})

test('expired authority is freshly checked and an outage never reuses an earlier allow', async () => {
  const f = fixture()
  const admit = createUoaHumanAdmission(f.prisma, f.deps, f.now)
  assert.equal((await admit(scope)).status, 'allowed')
  f.advance(60_001)
  f.outage()
  assert.deepEqual(await admit(scope), { status: 'unavailable' })
  assert.equal(f.paths.length, 3)
})

test('an allowed decision lends its exact /org/me answer to a request scope until its deadline', async () => {
  const f = fixture()
  const admit = createUoaHumanAdmission(f.prisma, f.deps, f.now)
  const prepared = await admit.prepare(scope)
  assert.ok(prepared.adoptOrgMe)
  const first = createUoaOrgMeRequestScope()
  assert.equal(prepared.adoptOrgMe(first), true)
  const payload = await readUoaOrgMe(settings, identity, f.deps, first) as { org: { org_role: string } }
  assert.equal(payload.org.org_role, 'admin')
  assert.equal(f.paths.length, 2, 'the adopted answer needs no further UOA read')
  payload.org.org_role = 'owner'
  f.advance(20_000)
  const cached = await admit.prepare(scope)
  const second = createUoaOrgMeRequestScope()
  assert.equal(cached.adoptOrgMe?.(second), true, 'a decision served from the window lends the same answer')
  const copy = await readUoaOrgMe(settings, identity, f.deps, second) as { org: { org_role: string } }
  assert.equal(copy.org.org_role, 'admin', 'one reader cannot change what another request reads')
  assert.equal(f.paths.length, 2)
  assert.throws(() => readUoaOrgMe(settings, { ...identity, teamId: 'other' }, f.deps, second),
    UoaOrgMeRequestScopeError, 'an adopted scope still serves exactly one identity')
  f.advance(40_001)
  const late = createUoaOrgMeRequestScope()
  assert.equal(prepared.adoptOrgMe(late), false, 'no answer is lent past the verdict deadline')
  retireUoaOrgMeRequestScope(first)
  retireUoaOrgMeRequestScope(second)
  retireUoaOrgMeRequestScope(late)
})

test('under-lock receipts cannot cross scope, factory, serialization, expiry or local revocation', async () => {
  const f = fixture()
  const admit = createUoaHumanAdmission(f.prisma, f.deps, f.now)
  const prepared = await admit.prepare(scope)
  assert.ok(prepared.receipt)
  assert.equal((await admit.consume(f.prisma, scope, prepared.receipt)).status, 'allowed')
  assert.equal(f.paths.length, 2, 'consumption performs no HTTP')
  assert.equal((await admit.consume(f.prisma, { ...scope, userId: 'other' }, prepared.receipt)).status, 'expired')
  const secondApp = createUoaHumanAdmission(f.prisma, f.deps, f.now)
  assert.equal((await secondApp.consume(f.prisma, scope, prepared.receipt)).status, 'expired')
  assert.equal((await admit.consume(f.prisma, scope, JSON.parse(JSON.stringify(prepared.receipt)))).status, 'expired')
  f.revoke()
  assert.equal((await admit.consume(f.prisma, scope, prepared.receipt)).status, 'denied')
  f.advance(60_001)
  assert.equal((await admit.consume(f.prisma, scope, prepared.receipt)).status, 'expired')
  assert.equal(f.paths.length, 2)
})

test('missing, substituted and differently selected human proof is refused before transport', async () => {
  const f = fixture()
  const admit = createUoaHumanAdmission(f.prisma, f.deps, f.now)
  for (const uoaIdentity of [undefined, { ...identity, assuranceCredentialId: undefined },
    { ...identity, subject: 'other' }, { ...identity, teamId: 'other' }, { ...identity, organizationId: 'other' }]) {
    assert.equal((await admit({ ...scope, uoaIdentity })).status, 'denied')
  }
  assert.equal(f.paths.length, 0)
  f.rebind()
  assert.equal((await admit(scope)).status, 'denied')
})

test('mutating returned decisions cannot poison cached or prepared role and team authority', async () => {
  const f = fixture()
  const admit = createUoaHumanAdmission(f.prisma, f.deps, f.now)
  const first = await admit(scope)
  assert.equal(first.status, 'allowed')
  if (first.status !== 'allowed' || first.entitlements.kind !== 'uoa') return
  ;(first.entitlements.teamIds as string[]).push('foreign-team')
  ;(first.entitlements.teamRoles as Record<string, string>)[identity.teamId] = 'owner'
  const prepared = await admit.prepare(scope)
  assert.ok(prepared.receipt)
  if (prepared.decision.status === 'allowed' && prepared.decision.entitlements.kind === 'uoa') {
    ;(prepared.decision.entitlements.teamIds as string[]).push('another-team')
    ;(prepared.decision.entitlements.teamRoles as Record<string, string>)[identity.teamId] = 'owner'
  }
  for (const result of [await admit(scope), await admit.consume(f.prisma, scope, prepared.receipt)]) {
    assert.equal(result.status, 'allowed')
    if (result.status === 'allowed' && result.entitlements.kind === 'uoa') {
      assert.deepEqual(result.entitlements.teamIds, ['local-team'])
      assert.equal(result.entitlements.teamRoles[identity.teamId], 'member')
    }
  }
})

test('app admission retains only its own immutable resolver and never serializes that capability', () => {
  const first = { resolve: async () => 'first' } as never
  const second = { resolve: async () => 'second' } as never
  const db = {} as PrismaClient
  const one = createUoaHumanAdmission(db, { assuranceResolver: first })
  const two = createUoaHumanAdmission(db, { assuranceResolver: second })
  assert.equal(one.assuranceResolver, first)
  assert.equal(two.assuranceResolver, second)
  assert.equal(createUoaHumanAdmission(db).assuranceResolver, undefined)
  assert.equal(Object.getOwnPropertyDescriptor(one, 'assuranceResolver')?.writable, false)
  assert.equal(Object.getOwnPropertyDescriptor(one, 'assuranceResolver')?.configurable, false)
  assert.throws(() => Object.defineProperty(one, 'assuranceResolver', { value: second }))
  assert.equal(JSON.stringify({ admission: one }), '{}')
})
