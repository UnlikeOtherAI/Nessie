import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { createUoaHumanAdmission, prepareActorHumanAuthority, UoaOrgRequestUnavailableError } from '@nessie/runtime'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { inspectRetainedT3ReadAdmission } from '../src/t3-session/ownership/retained-read-admission.js'

const id = '00000000-0000-4000-8000-000000000001'
const other = '00000000-0000-4000-8000-000000000002'
const identity = { subject: 'person', organizationId: 'external-org', teamId: 'external-team',
  tokenVersion: 3, assuranceCredentialId: id }
const settings = { authBaseUrl: 'https://uoa.test', sourceDomain: 'nessie.test',
  configUrl: 'https://nessie.test/config', kid: 'test', clientSecret: 'fixture',
  privateKeyPem: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
    type: 'pkcs8', format: 'pem' }).toString() }
const target = { executorId: id, environmentId: 'env:雪', threadId: 'thread:retained',
  physicalRootKey: 'physical:one', admittedRootKey: 'admitted:one', captureGeneration: 'capture:one' }

/** Real canonical admission factory and actor carrier; only UOA transport and
 * Prisma storage are simulated. No injected allow callback or historical proof.
 */
async function fixture(options: { role?: string; proofId?: string; freshness?: number } = {}) {
  const proofId = options.proofId ?? id
  let revoked = false
  let outage = false
  let principal = identity.subject
  let sourceReads = 0
  let afterRead: () => void = () => {}
  const state = { generation: target.captureGeneration, present: true, conflict: false, shared: true,
    alias: target.admittedRootKey, lifecycle: 'archived', storage: 'source:one' }
  const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: id, roles: ['owner'] },
    tenant: { organizationId: id, teamId: id }, actionContext: { requestId: 'retained-owner-fixture',
      uoaIdentity: { ...identity, assuranceCredentialId: proofId } } })
  const prisma = {
    uoaAssuranceCredential: {},
    $queryRaw: async () => [{ id: proofId, ...identity, clientDomain: settings.sourceDomain,
      revokedAt: revoked ? new Date() : null, expiresAt: new Date(Date.now() + 600_000) }],
    organization: { findUnique: async () => ({ externalOrgId: identity.organizationId }) },
    user: { findUnique: async () => ({ uoaSub: principal }) },
    team: { findFirst: async () => ({ externalOrgId: identity.organizationId,
      externalTeamId: identity.teamId, systemManaged: false }), findMany: async () => [{ id }] },
    organizationMember: { findUnique: async () => { throw new Error('No server membership mirror') } },
    executorHostSessionShare: { findMany: async () => [] },
    executorPrivateSessionOwner: { findMany: async () => [] },
    executorT3SessionSource: { findFirst: async (query: {
      where: { executorId: string; environmentId: string; threadId: string; physicalRootKey: string;
        captureGeneration: string; session: { is: unknown }; sourceRoot: { is: {
          aliases: { some: { admittedRootKey: string } }; environment: { is: { sourceConflict: boolean } };
          captureGeneration: string; availability: string } }; sourceState: { in: string[] } };
      select: unknown;
    }) => {
      sourceReads++
      const where = query.where
      assert.deepEqual(query.select, { sessionId: true, sourceStorageKey: true }, 'no transcript or profile selection')
      assert.equal(where.sourceRoot.is.environment.is.sourceConflict, false)
      assert.equal(where.sourceRoot.is.captureGeneration, where.captureGeneration)
      assert.equal(where.sourceRoot.is.availability, 'available')
      const scope = JSON.stringify(where.session.is)
      assert.ok(scope.includes('organizationId') && scope.includes('pairingTeamId'), 'canonical selected-team predicate')
      const matches = state.present && state.shared && !state.conflict
        && state.generation === where.captureGeneration
        && state.alias === where.sourceRoot.is.aliases.some.admittedRootKey
        && where.sourceState.in.includes(state.lifecycle)
        && where.executorId === target.executorId && where.environmentId === target.environmentId
        && where.threadId === target.threadId && where.physicalRootKey === target.physicalRootKey
      // This diagnostic uses native session grants. A mapped T3 row cannot
      // satisfy their explicit relation exclusion, even if its source is current.
      const nativeScope = where.session.is as { t3Source: unknown; importGrantId: unknown }
      assert.deepEqual(nativeScope.t3Source, { is: null })
      assert.equal(nativeScope.importGrantId, null)
      const result = matches && nativeScope.t3Source === null
        ? { sessionId: id, sourceStorageKey: state.storage } : null
      afterRead()
      return result
    } },
  } as unknown as PrismaClient
  const admission = createUoaHumanAdmission(prisma, { settings, resolveHost: async () => ['93.184.216.34'],
    assuranceResolver: async () => {
      if (outage) throw new UoaOrgRequestUnavailableError('synthetic unavailable')
      return 'fixture-assurance-reference'
    },
    fetchImpl: async (url: URL) => new Response(JSON.stringify(url.pathname === '/org/assurance/validate' ? {
      ok: true, active: true, assurance_id: 'fixture-assurance', policy_generation: 1, method: 'sso',
      expires_at: new Date(Date.now() + 600_000).toISOString(),
      recheck_by: new Date(Date.now() + (options.freshness ?? 60_000)).toISOString(),
    } : { org: { org_id: identity.organizationId, org_role: options.role ?? 'member', teams: [identity.teamId],
      team_roles: { [identity.teamId]: 'member' } } }), { status: 200 }),
  })
  const prepared = await prepareActorHumanAuthority(admission, actor)
  assert.equal(prepared.decision.status, 'allowed')
  assert.ok(prepared.actorContext)
  return { prisma, actor: prepared.actorContext, rawActor: actor, state,
    reads: () => sourceReads, afterRead: (effect: () => void) => { afterRead = effect },
    revoke: () => { revoked = true }, outage: () => { outage = true },
    replaceHuman: () => { principal = 'replacement-person' } }
}

test('native grants withhold mapped T3 rows from current owner/admin and separate sign-ins', async () => {
  for (const options of [{}, { role: 'owner' }, { role: 'admin' }, { proofId: other }]) {
    const f = await fixture(options)
    assert.deepEqual(await inspectRetainedT3ReadAdmission(f.prisma, f.actor, target),
      { status: 'denied', reason: 'not_found' })
    assert.equal(f.reads(), 1)
  }
})

test('serialized or unprepared actors cannot use roles or a current proof reference as authority', async () => {
  const f = await fixture()
  for (const actor of [f.rawActor, JSON.parse(JSON.stringify(f.actor))]) {
    assert.deepEqual(await inspectRetainedT3ReadAdmission(f.prisma, actor, target),
      { status: 'denied', reason: 'authority_expired' })
  }
  assert.equal(f.reads(), 0)
})

test('cross-team, subject replacement and revoked custody fail before source metadata lookup', async () => {
  const f = await fixture()
  const teamChanged = { ...f.actor, tenant: { ...f.actor.tenant, teamId: other } }
  assert.deepEqual(await inspectRetainedT3ReadAdmission(f.prisma, teamChanged, target),
    { status: 'denied', reason: 'authority_expired' })
  f.replaceHuman()
  assert.deepEqual(await inspectRetainedT3ReadAdmission(f.prisma, f.actor, target),
    { status: 'denied', reason: 'authority_expired' })
  assert.equal(f.reads(), 0)
  const revoked = await fixture()
  revoked.revoke()
  assert.deepEqual(await inspectRetainedT3ReadAdmission(revoked.prisma, revoked.actor, target),
    { status: 'denied', reason: 'authority_expired' })
  assert.equal(revoked.reads(), 0)
})

test('revocation during a missing native-grant lookup cannot produce original-owner evidence', async () => {
  const f = await fixture()
  f.afterRead(f.revoke)
  assert.deepEqual(await inspectRetainedT3ReadAdmission(f.prisma, f.actor, target),
    { status: 'denied', reason: 'not_found' })
  assert.equal(f.reads(), 1)
})

test('native grants withhold T3 rows across capture, alias, sharing and source-state changes', async () => {
  for (const change of [
    { generation: 'capture:next' }, { alias: 'alias:replacement' }, { shared: false },
    { lifecycle: 'deleted' }, { conflict: true }, { storage: 'source:replacement' },
  ]) {
    const f = await fixture()
    f.afterRead(() => { Object.assign(f.state, change) })
    assert.deepEqual(await inspectRetainedT3ReadAdmission(f.prisma, f.actor, target),
      { status: 'denied', reason: 'not_found' })
    assert.equal(f.reads(), 1)
  }
})

test('expired canonical deadline fails before a source lookup', async t => {
  const now = Date.now()
  t.mock.timers.enable({ apis: ['Date'], now })
  for (const elapsed of [30_000, 60_000]) {
    t.mock.timers.setTime(now)
    const f = await fixture({ freshness: 30_000 })
    t.mock.timers.setTime(now + elapsed)
    assert.deepEqual(await inspectRetainedT3ReadAdmission(f.prisma, f.actor, target),
      { status: 'denied', reason: 'authority_expired' })
    assert.equal(f.reads(), 0)
  }
})

test('backward wall-clock movement during a native lookup cannot disclose a retained row', async t => {
  const now = Date.now()
  t.mock.timers.enable({ apis: ['Date'], now })
  const f = await fixture({ freshness: 30_000 })
  f.afterRead(() => { t.mock.timers.setTime(now - 1) })
  assert.deepEqual(await inspectRetainedT3ReadAdmission(f.prisma, f.actor, target),
    { status: 'denied', reason: 'not_found' })
  assert.equal(f.reads(), 1)
})

test('UOA outage is unavailable; it neither grants history nor claims a revocation', async () => {
  const f = await fixture()
  f.outage()
  assert.deepEqual(await inspectRetainedT3ReadAdmission(f.prisma, f.actor, target),
    { status: 'unavailable', reason: 'authority_unavailable' })
  assert.equal(f.reads(), 0)
})

test('exact opaque identifiers are never guessed from another source or missing scope', async () => {
  const f = await fixture()
  for (const changed of [{ threadId: 'thread:other' }, { environmentId: 'env:other' },
    { physicalRootKey: 'physical:other' }, { executorId: other }, { captureGeneration: '' }]) {
    assert.deepEqual(await inspectRetainedT3ReadAdmission(f.prisma, f.actor, { ...target, ...changed }),
      { status: 'denied', reason: 'not_found' })
  }
  assert.deepEqual(await inspectRetainedT3ReadAdmission(f.prisma, f.actor,
    {} as Parameters<typeof inspectRetainedT3ReadAdmission>[2]), { status: 'denied', reason: 'not_found' })
})
