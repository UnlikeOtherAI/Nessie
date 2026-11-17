import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { createUoaHumanAdmission } from '../src/uoa-human-admission.js'
import { invalidateUoaLiveCaches } from '../src/uoa-live-cache.js'
import { createUoaOrgMeRequestScope, readUoaOrgMe, retireUoaOrgMeRequestScope } from '../src/uoa-org-me.js'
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
    $queryRaw: async (query: { strings: string[] }) => query.strings.join('').includes('FROM organizations')
      ? [{ externalOrgId: identity.organizationId, uoaSub: principal, teamExternalOrgId: identity.organizationId,
        externalTeamId: identity.teamId, systemManaged: false }] : [{ id: identity.assuranceCredentialId,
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

test('a bound page admits all original owners with two source reads and refuses revoked or rebound custody', async () => {
  for (const size of [1, 25, 100]) {
    const f = fixture()
    let reads = 0
    let revoked = false
    let rebound = false
    const candidates = Array.from({ length: size }, (_, index) => ({ ...scope,
      userId: `owner-${index}`, uoaIdentity: { ...identity, subject: `subject-${index}`,
        assuranceCredentialId: `proof-${index}` } }))
    const prisma = { ...f.prisma, $queryRaw: async () => {
      reads++
      return candidates.map((candidate, ordinal) => ({ ordinal,
        organization: { externalOrgId: identity.organizationId },
        principal: { uoaSub: rebound ? 'different-person' : candidate.uoaIdentity.subject, tokenVersion: 0 },
        team: { id: scope.teamId, externalOrgId: identity.organizationId,
          externalTeamId: identity.teamId, systemManaged: false }, member: false,
        custody: { id: candidate.uoaIdentity.assuranceCredentialId, assurance_id: 'original-assurance',
          subject: candidate.uoaIdentity.subject, organization_id: identity.organizationId,
          team_id: identity.teamId, token_version: identity.tokenVersion, client_domain: settings.sourceDomain,
          connection_id: null, family_id: null, ciphertext: 'fixture', iv: 'fixture', auth_tag: 'fixture',
          created_at: new Date(f.now()).toISOString(), revoked_at: revoked ? new Date(f.now()).toISOString() : null,
          expires_at: new Date(f.now() + 600_000).toISOString() },
      }))
    } } as unknown as PrismaClient
    const admit = createUoaHumanAdmission(prisma, f.deps, f.now)
    assert.ok((await admit.readMany!(candidates)).every(decision => decision.status === 'allowed'))
    assert.equal(reads, 2, `${size} original owners are one batch with a final source recheck`)
    const calls = f.paths.length
    assert.equal(calls, size * 2, 'every original proof receives its own canonical assurance and membership decision')
    revoked = true; f.revoke()
    assert.ok((await admit.readMany!(candidates)).every(decision => decision.status === 'denied'))
    assert.equal(reads, 4)
    assert.equal(f.paths.length, calls, 'a cached allow never bypasses current proof custody')
    rebound = true
    assert.ok((await admit.readMany!(candidates)).every(decision => decision.status === 'denied'))
    assert.equal(reads, 6)
  }
})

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
  // The GET read retries a transient outage; the POST validation does not.
  assert.deepEqual([...new Set(f.paths.slice(2))].sort(), ['/org/assurance/validate', '/org/me'],
    'a miss asks both questions together, and neither failure reuses the earlier allow')
})

test('fresh preparation skips the held decision and replaces it for later reads', async () => {
  const f = fixture()
  const admit = createUoaHumanAdmission(f.prisma, f.deps, f.now)
  assert.equal((await admit.prepare(scope)).decision.status, 'allowed')
  assert.equal((await admit.prepare(scope)).decision.status, 'allowed')
  assert.equal(f.paths.length, 2, 'a read inside recheck_by makes no UOA call')
  f.advance(10_000)
  const fresh = await admit.prepare(scope, { fresh: true })
  assert.equal(fresh.decision.status, 'allowed')
  assert.equal(f.paths.length, 4, 'a write asks UOA again inside the window')
  const later = await admit(scope)
  assert.equal(later.status, 'allowed')
  if (fresh.decision.status === 'allowed' && later.status === 'allowed') {
    assert.equal(later.recheckBy!.getTime(), fresh.decision.recheckBy!.getTime(), 'the fresh answer is held')
  }
  assert.equal(f.paths.length, 4)
})

test('a revocation signal drops held decisions and orphans a read in flight', async () => {
  const f = fixture()
  let revokeDuringRead = false
  const admit = createUoaHumanAdmission(f.prisma, { ...f.deps, fetchImpl: async (url: URL) => {
    if (revokeDuringRead && url.pathname === '/org/me') invalidateUoaLiveCaches()
    return f.deps.fetchImpl(url)
  } }, f.now)
  assert.equal((await admit(scope)).status, 'allowed')
  invalidateUoaLiveCaches('another-external-org')
  assert.equal((await admit(scope)).status, 'allowed')
  assert.equal(f.paths.length, 2, 'another organisation leaves this decision held')
  invalidateUoaLiveCaches(identity.organizationId)
  assert.equal((await admit(scope)).status, 'allowed')
  assert.equal(f.paths.length, 4, 'the organisation signal makes the next read ask UOA')
  invalidateUoaLiveCaches()
  revokeDuringRead = true
  assert.equal((await admit(scope)).status, 'allowed', 'the orphaned read still answers its own caller')
  revokeDuringRead = false
  assert.equal(f.paths.length, 6)
  assert.equal((await admit(scope)).status, 'allowed')
  assert.equal(f.paths.length, 8, 'an answer whose read was orphaned is never held')
})

test('a request scope lets the handler reuse the admission read without another /org/me', async () => {
  const f = fixture()
  const admit = createUoaHumanAdmission(f.prisma, f.deps, f.now)
  const uoaReadScope = createUoaOrgMeRequestScope()
  assert.equal((await admit.prepare(scope, { uoaReadScope })).decision.status, 'allowed')
  const transport = { fetchImpl: f.deps.fetchImpl, resolveHost: f.deps.resolveHost,
    assuranceResolver: f.deps.assuranceResolver }
  const payload = await readUoaOrgMe(settings, identity, transport, uoaReadScope) as { org: { org_id: string } }
  assert.equal(payload.org.org_id, identity.organizationId)
  assert.deepEqual(f.paths.filter(path => path === '/org/me'), ['/org/me'])
  retireUoaOrgMeRequestScope(uoaReadScope)
  const held = createUoaOrgMeRequestScope()
  assert.equal((await admit.prepare(scope, { uoaReadScope: held })).decision.status, 'allowed')
  assert.equal(f.paths.length, 2, 'a held decision supplies its own answer to the handler')
  await readUoaOrgMe(settings, identity, transport, held)
  await readUoaOrgMe(settings, identity, transport, held)
  assert.deepEqual(f.paths.filter(path => path === '/org/me'), ['/org/me'])
})

test('a receipt with a floor is never cut from a nearly spent held decision', async () => {
  const f = fixture()
  const admit = createUoaHumanAdmission(f.prisma, f.deps, f.now)
  assert.ok((await admit.prepare(scope)).receipt)
  f.advance(45_000)
  assert.equal((await admit(scope)).status, 'allowed')
  assert.equal(f.paths.length, 2, 'a plain check still reuses the held decision')
  assert.ok((await admit.prepare(scope)).receipt)
  assert.equal(f.paths.length, 2, 'a caller that asks for no floor keeps the held decision')
  const prepared = await admit.prepare(scope, { minRemainingMs: 20_000 })
  assert.ok(prepared.receipt)
  assert.equal(f.paths.length, 4, 'fifteen seconds left is under the floor, so UOA is asked again')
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

test('25 shell readers receive the admission answer on cold and warm bursts', async () => {
  const f = fixture()
  const admit = createUoaHumanAdmission(f.prisma, f.deps, f.now)
  const burst = () => Promise.all(Array.from({ length: 25 }, async () => {
    const readScope = createUoaOrgMeRequestScope()
    try {
      assert.equal((await admit.prepare(scope, { uoaReadScope: readScope })).decision.status, 'allowed')
      await readUoaOrgMe(settings, identity, f.deps, readScope)
    } finally { retireUoaOrgMeRequestScope(readScope) }
  }))
  await burst()
  const cold = [...f.paths]
  await burst()
  console.info('shell burst calls', { cold, warm: f.paths.slice(cold.length) })
  assert.equal(cold.filter(path => path === '/org/assurance/validate').length, 1)
  assert.equal(cold.filter(path => path === '/org/me').length, 1)
  assert.equal(f.paths.length, cold.length, 'warm burst makes no UOA call')
})
