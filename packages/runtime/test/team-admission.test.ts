import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'

import { getAuthControl, TeamScopeError, withAdmittedTeamScope } from '@nessie/db'

import {
  createTeamCredentialAdmitter,
  createTeamJobAdmitter,
  createTeamSessionAdmitter,
  createTeamSweepAdmitter,
  TeamAdmissionError,
  type TeamAuthorityRecord,
} from '../src/team-admission.js'
import { freshTeamAuthority, withTeamAuthority } from '../src/team-authority-context.js'
import { resolveLiveEntitlements } from '../src/uoa-live-entitlements.js'
import { createWorkerTeamAuthorityRuntime } from '../src/worker-team-authority.js'

const key = generateKeyPairSync('rsa', { modulusLength: 2048 })
const settings = {
  authBaseUrl: 'https://uoa.example.test', clientSecret: 'fixture-secret',
  configUrl: 'https://nessie.example.test/config', kid: 'fixture', sourceDomain: 'nessie.example.test',
  privateKeyPem: key.privateKey.export({ format: 'pem', type: 'pkcs1' }).toString(),
}

const authority = (patch: Partial<TeamAuthorityRecord> = {}): TeamAuthorityRecord => ({
  organizationId: randomUUID(), teamId: randomUUID(), principalKind: 'user', principalId: randomUUID(),
  subjectVersion: '3', authorityKind: 'human_session', authorityRef: randomUUID(), authorityFence: '7',
  evidenceDigest: 'a'.repeat(64),
  externalOrganizationId: 'external-org', externalTeamId: 'external-team-a',
  uoaSubject: 'original-subject', uoaTokenVersion: 9, localOrganizationRole: null, localTeamRole: null,
  sourceMode: 'interactive', expiresAt: Date.now() + 60_000, ...patch,
})

const live = (fetchImpl?: () => Promise<Response>) => ({
  settings, uoaConfigured: true,
  resolveHost: async () => ['8.8.8.8'] as never,
  fetchImpl: (fetchImpl ?? (async () => new Response(JSON.stringify({ org: {
    org_id: 'external-org', org_role: 'owner', teams: ['external-team-a', 'external-team-b'],
    team_roles: { 'external-team-a': 'member', 'external-team-b': 'admin' },
  } }), { status: 200 }))) as never,
})

test('same-org owner admission retains one exact real team, without sibling role union', async () => {
  const row = authority()
  let reads = 0
  const admitter = createTeamSessionAdmitter({
    ...live(), resolveAuthority: async (proof: string) => {
      assert.equal(proof, 'original-session')
      reads += 1
      return row
    },
  })
  const result = await admitter.authorize('original-session')
  assert.equal(result.scope.teamId, row.teamId)
  assert.equal(result.organizationRole, 'owner')
  assert.equal(result.teamRole, 'member')
  assert.ok(Object.isFrozen(result.control))
  await assert.rejects(getAuthControl().inspectSession({ ...result.control }, {}), TeamScopeError)
  assert.equal(result.control.teamId, row.teamId)
  assert.equal(result.control.uoaOrganizationRole, 'owner')
  assert.ok(Object.isFrozen(result.scope))
  assert.ok(result.scope.expiresAt <= Date.now() + 30_000)
  assert.equal(reads, 2)
  assert.doesNotThrow(() => withAdmittedTeamScope(result.scope, () => undefined))
})

test('a session switch committed during the live network request revokes the original admission', async () => {
  const row = authority()
  let reads = 0
  const admitter = createTeamSessionAdmitter({
    ...live(), resolveAuthority: async () => ++reads === 1 ? row : {
      ...row, teamId: randomUUID(), externalTeamId: 'external-team-b', authorityFence: '8',
    },
  })
  await assert.rejects(admitter.admit('old-token'), { code: 'AUTHORITY_REVOKED' })
})

test('source revocation during UOA verification never signs a scope', async () => {
  const row = authority({ authorityKind: 'job_claim', sourceMode: 'configured' })
  let reads = 0
  let commits = 0
  const admitter = createTeamJobAdmitter({
    ...live(), resolveAuthority: async () => ++reads === 1 ? row : null,
    confirmLiveAuthority: async () => { commits += 1; return true },
  })
  await assert.rejects(admitter.admit({ receipt: 'opaque-original-claim' }), { code: 'AUTHORITY_REVOKED' })
  assert.equal(commits, 0)
})

test('configured work keeps its original authorizer/team and commits the exact live receipt', async () => {
  const row = authority({ authorityKind: 'job_claim', sourceMode: 'configured' })
  const proof = Object.freeze({ receiptId: row.authorityRef, token: 'opaque-token' })
  const admitter = createTeamJobAdmitter({
    ...live(), resolveAuthority: async (value: typeof proof) => { assert.equal(value, proof); return row },
    confirmLiveAuthority: async (value, current, identity, role, expiry, control) => {
      assert.equal(value, proof)
      assert.equal(current.teamId, row.teamId)
      assert.equal(current.authorityFence, row.authorityFence)
      assert.equal(identity?.teamId, 'external-team-a')
      assert.equal(identity?.subject, 'original-subject')
      assert.equal(role, 'owner')
      assert.ok(expiry <= row.expiresAt)
      assert.ok(Object.isFrozen(control))
      assert.equal(control.kind, 'job_receipt')
      assert.equal(control.authorityRef, row.authorityRef)
      return true
    },
  })
  assert.equal((await admitter.admit(proof)).teamId, row.teamId)
})

test('jobs cannot admit without the exact current lease/fence confirmation', async () => {
  const row = authority({ authorityKind: 'job_claim', sourceMode: 'configured' })
  assert.throws(() => createTeamJobAdmitter({ resolveAuthority: async () => row }), TeamScopeError)
  const admitter = createTeamJobAdmitter({
    ...live(), resolveAuthority: async () => row, confirmLiveAuthority: async () => false,
  })
  await assert.rejects(admitter.admit('lost-lease'), { code: 'AUTHORITY_REVOKED' })
})

test('org ownership cannot substitute for missing current membership in the original UOA team', async () => {
  const row = authority()
  const admitter = createTeamSessionAdmitter({
    ...live(async () => new Response(JSON.stringify({ org: {
      org_id: 'external-org', org_role: 'owner', teams: ['external-team-b'],
    } }), { status: 200 })), resolveAuthority: async () => row,
  })
  await assert.rejects(admitter.admit('removed-team'), { code: 'AUTHORITY_REVOKED' })
})

test('original UOA admission refuses absent or unmodelled current roles and normalizes legacy lead only', async () => {
  const row = authority()
  for (const role of [undefined, '', 'viewer', 'custom-superuser']) {
    const admitter = createTeamSessionAdmitter({ ...live(async () => new Response(JSON.stringify({ org: {
      org_id: 'external-org', org_role: role, teams: ['external-team-a'],
    } }))), resolveAuthority: async () => row })
    await assert.rejects(admitter.authorize('original-session'), { code: 'AUTHORITY_REVOKED' })
  }
  const unknownTeam = createTeamSessionAdmitter({ ...live(async () => new Response(JSON.stringify({ org: {
    org_id: 'external-org', org_role: 'member', teams: ['external-team-a'],
    team_roles: { 'external-team-a': 'custom-superuser' },
  } }))), resolveAuthority: async () => row })
  await assert.rejects(unknownTeam.authorize('original-session'), { code: 'AUTHORITY_REVOKED' })
  const legacyLead = createTeamSessionAdmitter({ ...live(async () => new Response(JSON.stringify({ org: {
    org_id: 'external-org', org_role: 'lead', teams: ['external-team-a'],
    team_roles: { 'external-team-a': 'lead', 'irrelevant-sibling': 'unknown-sibling-role' },
  } }))), resolveAuthority: async () => row })
  const result = await legacyLead.authorize('original-session')
  assert.equal(result.organizationRole, 'admin')
  assert.equal(result.teamRole, 'admin')
})

test('UOA outage stays unavailable and never falls back to local mirrored membership', async () => {
  const row = authority({ localOrganizationRole: 'owner' })
  const admitter = createTeamSessionAdmitter({
    ...live(async () => new Response('', { status: 503 })), resolveAuthority: async () => row,
  })
  await assert.rejects(admitter.admit('session'), (error: unknown) =>
    error instanceof TeamAdmissionError && error.code === 'AUTHORITY_UNAVAILABLE')
})

test('alternate credentials keep the original authority kind and team; malformed/expired records fail closed', async () => {
  const row = authority({ authorityKind: 'voice_credential' })
  const admitter = createTeamCredentialAdmitter('voice_credential', { ...live(), resolveAuthority: async () => row })
  assert.equal((await admitter.admit('voice-token')).authorityKind, 'voice_credential')
  const wrongKind = createTeamCredentialAdmitter('agent_credential', { ...live(), resolveAuthority: async () => row })
  await assert.rejects(wrongKind.admit('voice-token'), { code: 'AUTHORITY_REVOKED' })
  for (const invalid of [{ ...row, expiresAt: Date.now() - 1 }, { ...row, unexpectedSystemBypass: true }]) {
    const invalidAdmitter = createTeamCredentialAdmitter('voice_credential', {
      ...live(), resolveAuthority: async () => invalid,
    })
    await assert.rejects(invalidAdmitter.admit('token'), { code: 'AUTHORITY_REVOKED' })
  }
})

test('no-IdP admission is explicit; a partially configured UOA deployment cannot become local', async () => {
  const row = authority({ externalOrganizationId: null, externalTeamId: null,
    uoaSubject: null, uoaTokenVersion: null, localOrganizationRole: 'owner' })
  const local = createTeamSessionAdmitter({ settings: null, uoaConfigured: false, resolveAuthority: async () => row })
  assert.equal((await local.admit('local-session')).teamId, row.teamId)
  const hosted = createTeamSessionAdmitter({ settings: null, uoaConfigured: true, resolveAuthority: async () => row })
  await assert.rejects(hosted.admit('local-session'), { code: 'AUTHORITY_REVOKED' })
})

test('domain entitlement reads never union sibling teams or consult local UOA identity mirrors', async () => {
  const row = authority()
  const admitter = createTeamSessionAdmitter({ ...live(), resolveAuthority: async () => row })
  const admission = await admitter.authorize('original-token')
  const forbidden = new Proxy({}, { get() { throw new Error('A directory mirror was accessed.') } }) as never
  const result = await withTeamAuthority(admission, () => resolveLiveEntitlements(forbidden, {
    organizationId: row.organizationId, userId: row.principalId, allowStoredIdentity: true,
  }))
  assert.equal(result.kind, 'uoa')
  if (result.kind !== 'uoa') assert.fail('Live original-team entitlement was not returned.')
  assert.deepEqual(result.teamIds, [row.teamId])
  assert.deepEqual(result.teamRoles, { 'external-team-a': 'member' })
})

test('domain authority rejects forged admissions and refreshes the original session after a team switch', async () => {
  const row = authority()
  let current = row
  const admitter = createTeamSessionAdmitter({ ...live(), resolveAuthority: async () => current })
  const admission = await admitter.authorize('original-token')
  assert.throws(() => withTeamAuthority({ ...admission } as never, () => undefined), TeamScopeError)
  await withTeamAuthority(admission, async () => {
    current = { ...row, authorityFence: '8', teamId: randomUUID() }
    await assert.rejects(freshTeamAuthority(), TeamScopeError)
  })
})

test('mechanical sweep authority retains the real external team without manufacturing a human UOA subject', async () => {
  const row = authority({ authorityKind: 'sweep_claim', sourceMode: 'mechanical', principalKind: 'service',
    uoaSubject: null, uoaTokenVersion: null })
  const sweeps = createTeamSweepAdmitter({ settings: null, uoaConfigured: true,
    resolveAuthority: async () => row,
    confirmLiveAuthority: async (_proof, current, identity, role, _expiry, control) => {
      assert.equal(current.externalTeamId, 'external-team-a')
      assert.equal(identity, null)
      assert.equal(role, null)
      assert.equal(control.kind, 'sweep_receipt')
      assert.equal(control.uoaSubject, null)
      return true
    },
  })
  const result = await sweeps.authorize('opaque-fixed-target-receipt')
  assert.equal(result.scope.externalTeamId, 'external-team-a')
  assert.equal(result.scope.principalKind, 'service')
  assert.equal(result.scope.authorityKind, 'sweep_claim')
})

test('the worker composition refuses caller owner tuples and disjoint/invalid receipt proofs before broker I/O', async () => {
  const runtime = createWorkerTeamAuthorityRuntime()
  const valid = { kind: 'job', receiptId: randomUUID(), fence: 'a'.repeat(64), nonce: 'b'.repeat(64),
    workerBootId: randomUUID(), workerBootToken: 'c'.repeat(64) }
  for (const proof of [null, { ...valid, kind: 'system' }, { ...valid, organizationId: randomUUID() },
    { ...valid, nonce: '' }, { ...valid, workerBootToken: 'forged' }]) {
    await assert.rejects(runtime.authorizeClaim(proof), { code: 'AUTHORITY_REVOKED' })
  }
})
