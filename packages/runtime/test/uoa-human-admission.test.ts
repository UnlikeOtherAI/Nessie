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

const fixture = (standing = false) => {
  let now = Date.now()
  let revoked = false
  let unavailable = false
  let principal = identity.subject
  let reported: Record<string, unknown> | undefined
  let guestInvitation: string | undefined
  let localGuestStanding: string | undefined
  const paths: string[] = []
  let custodyReads = 0
  const prisma = {
    uoaAssuranceCredential: { findUnique: async () => ({ kind: 'agent_grant', allTeams: true,
      agentGrantRequestId: 'request-id', revokedAt: revoked ? new Date() : null }) },
    $queryRaw: async () => [{ id: identity.assuranceCredentialId,
      subject: identity.subject, organizationId: standing ? 'home-org' : identity.organizationId,
      kind: standing ? 'agent_grant' : 'session', allTeams: standing, teamId: standing ? 'home-team' : identity.teamId, tokenVersion: identity.tokenVersion, clientDomain: settings.sourceDomain,
      revokedAt: revoked ? new Date() : null, expiresAt: new Date(now + 600_000) }],
    organization: { findUnique: async () => ({ externalOrgId: identity.organizationId }) },
    user: { findUnique: async () => ({ uoaSub: principal }) },
    productAccountLink: { findUnique: async () => { throw new Error('Latest login is never authority') } },
    team: {
      findFirst: async ({ where }: { where: { guestSetups?: { some: { standingId: string } } } }) =>
        where.guestSetups && where.guestSetups.some.standingId !== localGuestStanding ? null
          : { id: scope.teamId, externalOrgId: identity.organizationId,
            externalTeamId: identity.teamId, systemManaged: false },
      findMany: async () => [{ id: scope.teamId }],
      count: async ({ where }: { where: { guestSetups: { some: { standingId: string } } } }) =>
        Number(where.guestSetups.some.standingId === localGuestStanding),
    },
  } as unknown as PrismaClient
  const deps = { settings, resolveHost: async () => ['93.184.216.34'],
    assuranceResolver: async () => {
      custodyReads += 1
      if (revoked) throw new UoaOrgRequestRejectedError('UOA_ASSURANCE_REQUIRED', 403)
      return standing ? 'agent_grant:test-handle' : 'confidential-original-reference'
    }, fetchImpl: async (url: URL, init?: RequestInit) => {
      paths.push(url.pathname)
      if (url.pathname === '/auth/agent-grants/test-handle/renew') {
        assert.deepEqual(JSON.parse(String(init?.body)), { request_id: 'request-id', touch: false,
          target: { org_id: identity.organizationId, team_id: identity.teamId } })
        const deadline = new Date(now + 25_000).toISOString()
        return new Response(JSON.stringify({ expires_at: deadline, idle_expires_at: deadline,
          org: { org_id: identity.organizationId, org_role: 'member', teams: [identity.teamId],
            team_roles: { [identity.teamId]: 'member' } } }))
      }
      if (unavailable) return new Response('{}', { status: 503 })
      return new Response(JSON.stringify(url.pathname === '/org/assurance/validate' ? {
        ok: true, active: true, assurance_id: 'original-assurance', policy_generation: 1, method: 'sso',
        expires_at: new Date(now + 600_000).toISOString(), recheck_by: new Date(now + 60_000).toISOString(),
      } : { org: { org_id: identity.organizationId, org_role: guestInvitation ? 'guest' : 'admin',
        teams: [identity.teamId], team_roles: { [identity.teamId]: guestInvitation ? 'guest' : 'member' },
        ...(guestInvitation ? { team_directory: [{ teamId: identity.teamId, role: 'guest',
          guestInvitation: { inviteId: guestInvitation } }] } : {}) },
      // A UOA that says what `/org/me` validated, in the validate route's own fields.
      ...(reported ? { assurance: { active: true, assurance_id: 'original-assurance', policy_generation: 1,
        method: 'sso', expires_at: new Date(now + 600_000).toISOString(),
        recheck_by: new Date(now + 60_000).toISOString(), ...reported } } : {}) }), { status: 200 })
    } }
  return { prisma, deps, paths, now: () => now, reads: () => custodyReads,
    setGuestInvitation: (inviteId: string) => { guestInvitation = inviteId },
    setGuestStanding: (inviteId: string) => { localGuestStanding = inviteId },
    report: (statement: Record<string, unknown>) => { reported = statement },
    advance: (ms: number) => { now += ms }, revoke: () => { revoked = true },
    outage: () => { unavailable = true }, rebind: () => { principal = 'different-person' } }
}

test('a held guest receipt requires the same invitation standing', async () => {
  const f = fixture()
  f.setGuestInvitation('first-invitation')
  f.setGuestStanding('first-invitation')
  const admit = createUoaHumanAdmission(f.prisma, f.deps, f.now)
  const first = await admit.prepare(scope)
  assert.equal(first.decision.status, 'allowed')
  assert.ok(first.receipt)

  f.setGuestInvitation('new-invitation')
  f.setGuestStanding('new-invitation')
  assert.deepEqual(await admit.consume(f.prisma, scope, first.receipt),
    { status: 'denied', interactionRequired: true })
  const current = await admit(scope)
  assert.equal(current.status, 'allowed')
  assert.ok(f.paths.length > 2)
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
  // The GET read retries a transient outage. A read that got no answer decides the admission:
  // the proof is not asked about, and the earlier allow is not reused.
  assert.deepEqual([...new Set(f.paths.slice(2))], ['/org/me'])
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
  // A later read admitted on the held decision renders from the answer that decision was read from.
  type Answer = { org: { org_id: string; org_role: string } }
  const held = createUoaOrgMeRequestScope()
  assert.equal((await admit.prepare(scope, { uoaReadScope: held })).decision.status, 'allowed')
  const reused = await readUoaOrgMe(settings, identity, transport, held) as Answer
  await readUoaOrgMe(settings, identity, transport, held)
  assert.equal(reused.org.org_id, identity.organizationId)
  assert.equal(f.paths.length, 2, 'the handler of a read admitted on a held decision asks UOA nothing')
  // Each request gets its own copy: what one handler does to it never reaches the next.
  reused.org.org_role = 'owner'
  retireUoaOrgMeRequestScope(held)
  const next = createUoaOrgMeRequestScope()
  await admit.prepare(scope, { uoaReadScope: next })
  assert.equal((await readUoaOrgMe(settings, identity, transport, next) as Answer).org.org_role, 'admin')
  assert.equal(f.paths.length, 2)
  // A write is never handed the held answer, and a revocation signal drops it with the decision.
  assert.equal((await admit.prepare(scope, { fresh: true })).decision.status, 'allowed')
  assert.equal(f.paths.length, 4)
  invalidateUoaLiveCaches(identity.organizationId)
  const after = createUoaOrgMeRequestScope()
  await admit.prepare(scope, { uoaReadScope: after })
  await readUoaOrgMe(settings, identity, transport, after)
  assert.equal(f.paths.length, 6, 'after the signal the next read asks UOA again, and its handler shares that answer')
})

test('a UOA that reports the proof it validated is asked once, for this exact organisation and team only', async () => {
  const combined = fixture()
  combined.report({ org_id: identity.organizationId, team_id: identity.teamId })
  const decision = await createUoaHumanAdmission(combined.prisma, combined.deps, combined.now)(scope)
  assert.equal(decision.status, 'allowed')
  assert.deepEqual(combined.paths, ['/org/me'])
  if (decision.status === 'allowed') assert.ok(decision.recheckBy!.getTime() <= combined.now() + 60_000)

  // A statement about another team, or one that is not active, is not this identity's proof.
  for (const statement of [
    { org_id: identity.organizationId, team_id: 'another-team' },
    { org_id: 'another-org', team_id: identity.teamId },
    { org_id: identity.organizationId, team_id: identity.teamId, active: false },
    { org_id: identity.organizationId, team_id: identity.teamId, expires_at: new Date(Date.now() - 1).toISOString() },
  ]) {
    const separate = fixture()
    separate.report(statement)
    assert.equal((await createUoaHumanAdmission(separate.prisma, separate.deps, separate.now)(scope)).status, 'allowed')
    assert.deepEqual(separate.paths, ['/org/me', '/org/assurance/validate'], JSON.stringify(statement))
  }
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

test('queued work admits a standing grant for its exact target without extending its idle deadline', async () => {
  const f = fixture(true)
  const admission = createUoaHumanAdmission(f.prisma, f.deps, f.now)
  const run = await admission.prepare(scope)
  assert.equal(run.decision.status, 'allowed')
  assert.ok(run.receipt)
  assert.equal((await admission.consume(f.prisma, scope, run.receipt)).status, 'allowed')
  assert.deepEqual(f.paths, ['/org/me', '/auth/agent-grants/test-handle/renew'])
  f.revoke()
  assert.equal((await admission.consume(f.prisma, scope, run.receipt)).status, 'denied')
})

test('transient assurance and standing-grant rejections stay unavailable while revocations stay denied', async () => {
  for (const standing of [false, true]) {
    const targetPath = standing ? '/auth/agent-grants/test-handle/renew' : '/org/assurance/validate'
    for (const [status, body] of [
      [400, { code: 'CONFIG_FETCH_FAILED' }],
      [408, {}],
      [429, {}],
    ] as const) {
      const f = fixture(standing)
      const admit = createUoaHumanAdmission(f.prisma, {
        ...f.deps,
        fetchImpl: async (url: URL, init?: RequestInit) =>
          url.pathname === targetPath
            ? new Response(JSON.stringify(body), { status })
            : f.deps.fetchImpl(url, init),
      }, f.now)
      assert.deepEqual(
        await admit(scope),
        { status: 'unavailable' },
        `standing=${standing} ${status} ${JSON.stringify(body)} must stay unavailable`,
      )
    }
    for (const [status, body] of [
      [401, { code: 'INVALID_TOKEN' }],
      [403, { code: 'SUBJECT_REVOKED' }],
      [400, { code: 'SUBJECT_REVOKED' }],
    ] as const) {
      const f = fixture(standing)
      const admit = createUoaHumanAdmission(f.prisma, {
        ...f.deps,
        fetchImpl: async (url: URL, init?: RequestInit) =>
          url.pathname === targetPath
            ? new Response(JSON.stringify(body), { status })
            : f.deps.fetchImpl(url, init),
      }, f.now)
      const decision = await admit(scope)
      assert.equal(decision.status, 'denied', `standing=${standing} ${status} ${JSON.stringify(body)} must stay denied`)
    }
  }
})
