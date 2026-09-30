import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { createTeamJobAdmitter, createTeamSessionAdmitter, withTeamAuthority,
  type TeamAuthorityRecord } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { requireRememberLiveAuthority, RememberAuthorityError } from '../src/remember-identity.js'
import { createRememberLearningClient } from '../src/remember-client.js'

const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
const settings = {
  authBaseUrl: 'https://uoa.memory.invalid', clientSecret: 'fixture-only',
  configUrl: 'https://nessie.memory.invalid/config', kid: 'fixture', sourceDomain: 'nessie.memory.invalid',
  privateKeyPem: keys.privateKey.export({ format: 'pem', type: 'pkcs1' }).toString(),
}
const noDirectory = new Proxy({}, {
  get: () => { throw new Error('No identity or Team table lookup is allowed') },
}) as PrismaClient

const fixture = async (kind: 'human_session' | 'job_claim' = 'human_session') => {
  const row: TeamAuthorityRecord = {
    organizationId: randomUUID(), teamId: randomUUID(), principalId: randomUUID(), principalKind: 'user',
    subjectVersion: '2', authorityKind: kind, authorityRef: randomUUID(), authorityFence: '7',
    evidenceDigest: 'a'.repeat(64), externalOrganizationId: 'org', externalTeamId: 'team-a',
    uoaSubject: 'subject', uoaTokenVersion: 5, localOrganizationRole: null, localTeamRole: null,
    sourceMode: kind === 'job_claim' ? 'configured' : 'interactive', expiresAt: Date.now() + 60_000,
  }
  const proof = Object.freeze({ opaqueOriginal: randomUUID() })
  let current: TeamAuthorityRecord | null = row
  let unavailable = false
  const deps = {
    settings, uoaConfigured: true, resolveHost: async () => ['8.8.8.8'] as never,
    resolveAuthority: async (value: typeof proof) => { assert.equal(value, proof); return current },
    fetchImpl: (async () => new Response(unavailable ? '' : JSON.stringify({ org: {
      org_id: 'org', org_role: 'owner', teams: ['team-a', 'team-b'],
    } }), { status: unavailable ? 503 : 200 })) as typeof fetch,
    confirmLiveAuthority: async () => true,
  }
  const admission = await (kind === 'job_claim' ? createTeamJobAdmitter(deps) : createTeamSessionAdmitter(deps))
    .authorize(proof)
  const actor: AuthorizedActionContext = { actor: { actorType: 'user', actorId: row.principalId, roles: ['owner'] },
    tenant: { organizationId: row.organizationId, teamId: row.teamId },
    actionContext: { requestId: randomUUID(), effectiveUserId: row.principalId,
      uoaIdentity: { subject: 'subject', organizationId: 'org', teamId: 'team-a', tokenVersion: 5 } } }
  return { actor, row, admission, run: <T>(body: () => T) => withTeamAuthority(admission, body),
    revoke: () => { current = null }, unavailable: () => { unavailable = true },
    change: (patch: Partial<TeamAuthorityRecord>) => { current = { ...row, ...patch } } }
}
const code = (expected: string) => (error: unknown): boolean =>
  error instanceof RememberAuthorityError && error.code === expected

test('actor JSON cannot mint admission, even when every claimed identifier and owner role is correct', async () => {
  const f = await fixture()
  await assert.rejects(requireRememberLiveAuthority(noDirectory, f.actor), code('original_authority_required'))
  await f.run(() => requireRememberLiveAuthority(noDirectory, f.actor))
})

test('a dual-team owner cannot substitute a sibling team, subject or token version', async () => {
  const f = await fixture()
  for (const actor of [
    { ...f.actor, tenant: { ...f.actor.tenant, teamId: randomUUID() } },
    { ...f.actor, actionContext: { ...f.actor.actionContext,
      uoaIdentity: { ...f.actor.actionContext.uoaIdentity!, teamId: 'team-b' } } },
    { ...f.actor, actionContext: { ...f.actor.actionContext,
      uoaIdentity: { ...f.actor.actionContext.uoaIdentity!, subject: 'another-person' } } },
    { ...f.actor, actionContext: { ...f.actor.actionContext,
      uoaIdentity: { ...f.actor.actionContext.uoaIdentity!, tokenVersion: 6 } } },
  ]) await f.run(() => assert.rejects(requireRememberLiveAuthority(noDirectory, actor), code('original_authority_mismatch')))
})

test('revocation, changed selection and expired original proof fail the next use', async () => {
  for (const patch of [null, { teamId: randomUUID(), authorityFence: '8' }, { expiresAt: Date.now() - 1 }]) {
    const f = await fixture()
    if (patch) f.change(patch)
    else f.revoke()
    await f.run(() => assert.rejects(requireRememberLiveAuthority(noDirectory, f.actor), RememberAuthorityError))
  }
})

test('provider unavailability remains distinct from revoked original authority', async () => {
  const f = await fixture()
  f.unavailable()
  await f.run(() => assert.rejects(requireRememberLiveAuthority(noDirectory, f.actor), code('uoa_unavailable')))
})

test('a configured job retains its original user source and refuses a replaced claim fence', async () => {
  const f = await fixture('job_claim')
  await f.run(() => requireRememberLiveAuthority(noDirectory, f.actor))
  f.change({ authorityFence: 'replacement-claim' })
  await f.run(() => assert.rejects(requireRememberLiveAuthority(noDirectory, f.actor), RememberAuthorityError))
})

test('revocation during delegation prevents source grant persistence and remote delivery', async () => {
  const f = await fixture()
  let persisted = false
  let delivered = false
  const client = createRememberLearningClient({ settings,
    prisma: { learningSourceGrant: { create: async () => { persisted = true } } } as unknown as PrismaClient,
    delegation: { requestHeaders: async () => { f.revoke(); return { 'X-UOA-Delegation': 'fixture-delegation' } } },
    fetch: async () => { delivered = true; return new Response('{}') },
  }, { actorContext: f.actor, agentId: randomUUID(), runId: null, destinationId: 'fixture-destination' })
  await f.run(() => assert.rejects(client.call('health', {}), RememberAuthorityError))
  assert.equal(persisted, false)
  assert.equal(delivered, false)
})

test('a provider response arriving after revocation is not returned to the agent', async () => {
  const f = await fixture()
  let delivered = false
  const client = createRememberLearningClient({ settings,
    prisma: { learningSourceGrant: { create: async () => {} } } as unknown as PrismaClient,
    delegation: { requestHeaders: async () => ({ 'X-UOA-Delegation': 'fixture-delegation' }) },
    fetch: async () => {
      delivered = true
      f.revoke()
      return new Response(JSON.stringify({ status: 'success', data: { privateSummary: 'fixture' } }))
    },
  }, { actorContext: f.actor, agentId: randomUUID(), runId: null, destinationId: 'fixture-destination' })
  await f.run(() => assert.rejects(client.call('health', {}), RememberAuthorityError))
  assert.equal(delivered, true)
})

test('revocation after headers while the response body is pending prevents result delivery', async () => {
  const f = await fixture()
  let bodyRead = false
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      bodyRead = true
      f.revoke()
      controller.enqueue(new TextEncoder().encode(JSON.stringify({
        status: 'success', data: { acknowledged: true },
      })))
      controller.close()
    },
  }, { highWaterMark: 0 })
  const client = createRememberLearningClient({ settings,
    prisma: { learningSourceGrant: { create: async () => {} } } as unknown as PrismaClient,
    delegation: { requestHeaders: async () => ({ 'X-UOA-Delegation': 'fixture-delegation' }) },
    fetch: async () => { assert.equal(bodyRead, false); return new Response(body) },
  }, { actorContext: f.actor, agentId: randomUUID(), runId: null, destinationId: 'fixture-destination' })
  await f.run(() => assert.rejects(client.call('health', {}), RememberAuthorityError))
  assert.equal(bodyRead, true)
})
