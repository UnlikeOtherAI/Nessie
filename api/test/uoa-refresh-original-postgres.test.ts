import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { consumeRefreshToken, issueRefreshToken, hashRefreshToken } from '../src/services/refresh-token.js'
import {
  prepareUoaRefresh, persistUoaRotation, validateUoaRefresh, UoaRefreshBindingError,
} from '../src/services/refresh-token-uoa.js'
import { createUoaRefreshCallbacks } from '../src/services/uoa-refresh-coordinator.js'
import { UoaSessionRefreshError } from '../src/services/uoa-session.js'
import { UoaTeamSwitchError } from '../src/services/uoa-team-switch-intent.js'
import type { UoaRefreshRequest } from '../src/services/uoa-refresh-original.js'
import type { UoaAssuranceInput } from '../src/services/uoa-assurance.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const encryption = 'isolated-original-refresh-encryption'
const setup = async (withProof = true) => {
  const db = new PrismaClient()
  const organization = await db.organization.create({ data: { externalOrgId: randomUUID() } })
  const user = await db.user.create({ data: { uoaSub: randomUUID() } })
  const project = await db.project.create({ data: { organizationId: organization.id, name: 'Refresh fixture' } })
  const team = await db.team.create({ data: { projectId: project.id, externalOrgId: organization.externalOrgId,
    externalTeamId: randomUUID() } })
  const proof: UoaAssuranceInput = { id: randomUUID(), assuranceId: randomUUID(), reference: `original-${randomUUID()}`,
    expiresAt: new Date(Date.now() + 600_000), clientDomain: 'api.example.test', connectionId: randomUUID() }
  const identity = { subject: user.uoaSub!, organizationId: organization.externalOrgId!, teamId: team.externalTeamId!,
    tokenVersion: 7, ...(withProof ? { assuranceCredentialId: proof.id } : {}) }
  const issued = await issueRefreshToken(db, { userId: user.id, organizationId: organization.id, providerId: 'uoa',
    providerType: 'uoa', sessionId: randomUUID(), ttlSeconds: 300, encryption,
    uoaSession: { configUrl: 'https://api.example.test/config', identity, assurance: withProof ? proof : undefined,
      refreshToken: `upstream-${randomUUID()}`, refreshTokenExpiresAt: proof.expiresAt } })
  const token = await db.refreshToken.findUniqueOrThrow({ where: { tokenHash: hashRefreshToken(issued.rawToken) } })
  const familyId = token.familyId
  const rotate = (refresh: NonNullable<Parameters<typeof consumeRefreshToken>[1]['refreshUoaSession']>,
    advance: NonNullable<Parameters<typeof consumeRefreshToken>[1]['advanceUoaSessionBinding']> = async () => {},
    clock?: () => Date) =>
    consumeRefreshToken(db, { rawToken: issued.rawToken, authSecret: encryption, encryption, ttlSeconds: 300,
      advanceUoaSessionBinding: advance, refreshUoaSession: refresh, clock })
  const original = withProof ? await db.uoaAssuranceCredential.findUniqueOrThrow({ where: { id: proof.id } }) : null
  const cleanup = async () => {
    await db.user.delete({ where: { id: user.id } })
    await db.uoaAssuranceCredential.deleteMany({ where: { subject: identity.subject } })
    await db.organization.delete({ where: { id: organization.id } })
    await db.$disconnect()
  }
  return { db, organization, user, team, project, identity, proof,
    issued: { ...issued, familyId, sessionId: token.sessionId }, rotate, original, cleanup }
}
const success = (input: UoaRefreshRequest) => ({
  accessToken: 'synthetic-access', identity: input.expectedIdentity, assurance: input.expectedAssurance,
  refreshToken: `${input.refreshToken}.next`, refreshTokenExpiresAt: new Date(Date.now() + 3_600_000),
})

const barrier = () => {
  let release!: () => void
  const ready = new Promise<void>(resolve => { release = resolve })
  return { ready, release }
}

databaseTest('two admitted rotations converge after grace; a newly presented predecessor still revokes', async () => {
  const f = await setup()
  const entered = barrier()
  const upstream = barrier()
  let now = new Date()
  const slow = f.rotate(async input => { entered.release(); await upstream.ready; return success(input) },
    undefined, () => now)
  try {
    await entered.ready
    now = new Date(now.getTime() + 1_000)
    const first = await f.rotate(async input => success(input), undefined, () => now)
    assert.ok(first.ok)
    now = new Date(now.getTime() + 70_000)
    upstream.release()
    const second = await slow
    assert.ok(second.ok)
    assert.equal(second.rawToken, first.rawToken)
    assert.equal(second.replayed, true)
    assert.equal(await f.db.refreshToken.count({ where: { familyId: f.issued.familyId, revokedAt: null } }), 1)
    const credential = await f.db.uoaSessionCredential.findUniqueOrThrow({ where: { familyId: f.issued.familyId } })
    assert.equal(credential.generation, 1)
    assert.equal(credential.assuranceCredentialId, f.proof.id)
    assert.deepEqual(await f.db.uoaAssuranceCredential.findUnique({ where: { id: f.proof.id } }), f.original)

    const late = await f.rotate(async () => { throw new Error('A late presentation must never reach UOA') },
      undefined, () => now)
    assert.deepEqual(late, { ok: false, reason: 'reuse' })
    assert.equal(await f.db.refreshToken.count({ where: { familyId: f.issued.familyId, revokedAt: null } }), 0)
    assert.equal(await f.db.uoaSessionCredential.count({ where: { familyId: f.issued.familyId } }), 0)
  } finally { upstream.release(); await Promise.allSettled([slow]); await f.cleanup() }
})

databaseTest('admitted convergence cannot return a successor after original custody is revoked', async () => {
  const f = await setup()
  const entered = barrier()
  const upstream = barrier()
  let now = new Date()
  const slow = f.rotate(async input => { entered.release(); await upstream.ready; return success(input) },
    undefined, () => now)
  const refused = assert.rejects(slow, UoaRefreshBindingError)
  try {
    await entered.ready
    assert.ok((await f.rotate(async input => success(input), undefined, () => now)).ok)
    await f.db.uoaAssuranceCredential.update({ where: { id: f.proof.id }, data: { revokedAt: new Date() } })
    now = new Date(now.getTime() + 70_000)
    upstream.release()
    await refused
    const current = await f.db.refreshToken.findFirstOrThrow({
      where: { familyId: f.issued.familyId, revokedAt: null } })
    assert.equal(current.replayProtectedUntil, null, 'Refused convergence cannot publish a replay barrier')
  } finally { upstream.release(); await Promise.allSettled([slow, refused]); await f.cleanup() }
})

databaseTest('admitted convergence retains successor expiry and cryptographic family checks', async t => {
  for (const failure of ['expired', 'tampered', 'revoked'] as const) await t.test(failure, async () => {
    const f = await setup()
    const entered = barrier()
    const upstream = barrier()
    let now = new Date()
    const slow = f.rotate(async input => { entered.release(); await upstream.ready; return success(input) },
      undefined, () => now)
    try {
      await entered.ready
      const first = await f.rotate(async input => success(input), undefined, () => now)
      assert.ok(first.ok)
      now = new Date(now.getTime() + 70_000)
      await f.db.refreshToken.updateMany({ where: { familyId: f.issued.familyId, revokedAt: null }, data:
        failure === 'expired' ? { expiresAt: new Date(now.getTime() - 1) }
          : failure === 'tampered' ? { tokenHash: hashRefreshToken('not-the-derived-successor') } : { revokedAt: now } })
      upstream.release()
      assert.deepEqual(await slow, { ok: false, reason: failure === 'expired' ? 'expired' : 'reuse' })
      assert.equal(await f.db.refreshToken.count({ where: { familyId: f.issued.familyId, revokedAt: null } }), 0)
      assert.equal(await f.db.uoaSessionCredential.count({ where: { familyId: f.issued.familyId } }), 0)
    } finally { upstream.release(); await Promise.allSettled([slow]); await f.cleanup() }
  })
})

databaseTest('plain refresh preserves the exact encrypted original and caps the transport deadline', async () => {
  const f = await setup()
  try {
    const result = await f.rotate(async input => {
      assert.deepEqual(input.expectedAssurance, f.proof)
      return success(input)
    })
    assert.equal(result.ok, true)
    assert.deepEqual(await f.db.uoaAssuranceCredential.findUnique({ where: { id: f.proof.id } }), f.original)
    assert.equal(await f.db.uoaAssuranceCredential.count({ where: { subject: f.identity.subject } }), 1)
    const credential = await f.db.uoaSessionCredential.findUniqueOrThrow({ where: { familyId: f.issued.familyId } })
    assert.equal(credential.assuranceCredentialId, f.proof.id)
    assert.equal(credential.refreshTokenExpiresAt.getTime(), f.proof.expiresAt.getTime())
  } finally { await f.cleanup() }
})

databaseTest('substituted original proof fields cannot publish a successor', async () => {
  const f = await setup()
  try {
    const mutations: Array<(proof: UoaAssuranceInput) => UoaAssuranceInput> = [
      proof => ({ ...proof, id: randomUUID() }), proof => ({ ...proof, assuranceId: randomUUID() }),
      proof => ({ ...proof, reference: 'substituted-reference' }),
      proof => ({ ...proof, expiresAt: new Date(proof.expiresAt.getTime() + 1_000) }),
      proof => ({ ...proof, clientDomain: 'foreign.example.test' }),
      proof => ({ ...proof, connectionId: randomUUID() }),
    ]
    for (const mutate of mutations) {
      await assert.rejects(f.rotate(async input => ({ ...success(input),
        assurance: mutate(input.expectedAssurance!) })), UoaRefreshBindingError)
    }
    for (const change of [{ teamId: randomUUID() }, { organizationId: randomUUID() }, { tokenVersion: 8 },
      { assuranceCredentialId: randomUUID() }]) {
      await assert.rejects(f.rotate(async input => ({ ...success(input),
        identity: { ...input.expectedIdentity, ...change } })), UoaRefreshBindingError)
    }
    assert.equal(await f.db.refreshToken.count({ where: { familyId: f.issued.familyId } }), 1)
    assert.deepEqual(await f.db.uoaAssuranceCredential.findUnique({ where: { id: f.proof.id } }), f.original)
  } finally { await f.cleanup() }
})

databaseTest('legacy no-proof refresh cannot acquire a returned proof', async () => {
  const f = await setup(false)
  try {
    await assert.rejects(f.rotate(async input => ({ ...success(input), assurance: f.proof,
      identity: { ...input.expectedIdentity, assuranceCredentialId: f.proof.id } })), UoaRefreshBindingError)
    assert.equal(await f.db.uoaAssuranceCredential.count({ where: { subject: f.identity.subject } }), 0)
    assert.equal(await f.db.refreshToken.count({ where: { familyId: f.issued.familyId } }), 1)
    assert.equal((await f.rotate(async input => success(input))).ok, true)
  } finally { await f.cleanup() }
})

databaseTest('revocation during upstream I/O prevents the entire successor transaction from publishing', async () => {
  const f = await setup()
  try {
    await assert.rejects(f.rotate(async input => {
      await f.db.uoaAssuranceCredential.update({ where: { id: f.proof.id }, data: { revokedAt: new Date() } })
      return success(input)
    }, async (_input, tx) => {
      await tx.project.update({ where: { id: f.project.id }, data: { description: 'Must roll back' } })
    }), UoaRefreshBindingError)
    assert.equal(await f.db.refreshToken.count({ where: { familyId: f.issued.familyId } }), 1)
    assert.equal((await f.db.project.findUniqueOrThrow({ where: { id: f.project.id } })).description, null)
    assert.equal(await f.db.uoaAssuranceCredential.count({ where: { subject: f.identity.subject } }), 1)
  } finally { await f.cleanup() }
})

databaseTest('coordinator reuses only byte-identical original custody and never writes a parser UUID', async () => {
  const f = await setup()
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const settings = { UOA_BASE_URL: 'https://1.1.1.1', UOA_DOMAIN: f.proof.clientDomain,
    UOA_CLIENT_SECRET: 'fixture-client', UOA_CONFIG_JWT_KID: 'fixture-key',
    UOA_CONFIG_URL: 'https://api.example.test/config',
    UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(privateKey.export({ format: 'pem', type: 'pkcs8' })).toString('base64'),
    UOA_JWKS_URL: 'https://api.example.test/jwks', UOA_REDIRECT_URL: 'https://api.example.test/callback' }
  const previous = new Map(Object.keys(settings).map(key => [key, process.env[key]]))
  Object.assign(process.env, settings)
  let substitute: 'none' | 'reference' | 'id' | 'deadline' | 'connection' | 'version' | 'missing-version' = 'none'
  let interaction = false
  const calls: string[] = []
  const claims = { active: { orgId: f.identity.organizationId, teamId: f.identity.teamId },
    sub: f.identity.subject, email: 'synthetic@example.test', tv: f.identity.tokenVersion, domain: settings.UOA_DOMAIN,
    client_id: createHash('sha256').update(settings.UOA_DOMAIN + settings.UOA_CLIENT_SECRET).digest('hex'),
    assurance_version: 1, assurance_id: f.proof.assuranceId, assurance_connection_id: f.proof.connectionId,
    org: { org_id: f.identity.organizationId, org_role: 'member', teams: [f.identity.teamId],
      team_roles: { [f.identity.teamId]: 'member' } } }
  const accessToken = () => [Buffer.from('{}').toString('base64url'), Buffer.from(JSON.stringify({ ...claims,
    ...(substitute === 'version' ? { assurance_version: 2 } : {}),
    ...(substitute === 'missing-version' ? { assurance_version: undefined } : {}),
    ...(substitute === 'id' ? { assurance_id: randomUUID() } : {}),
    ...(substitute === 'connection' ? { assurance_connection_id: randomUUID() } : {}),
  })).toString('base64url'), 'signature'].join('.')
  const callbacks = createUoaRefreshCallbacks(f.db, { encryption, onSystemAgentsBootstrapError: () => {},
    http: { fetchImpl: async (_url, init) => {
      calls.push(init?.method ?? 'GET')
      if (init?.method !== 'POST') return Response.json({ org: { team_directory: [] } })
      if (interaction) return Response.json({ code: 'INTERACTION_REQUIRED' }, { status: 403 })
      return Response.json({ access_token: accessToken(), token_type: 'Bearer', expires_in: 300,
        refresh_token: 'new-upstream', refresh_token_expires_in: 300,
        assurance_ref: substitute === 'reference' ? 'different-reference' : f.proof.reference,
        assurance_expires_at: new Date(f.proof.expiresAt.getTime()
          + (substitute === 'deadline' ? 1_000 : 0)).toISOString() })
    } } })
  const request = { configUrl: settings.UOA_CONFIG_URL, expectedIdentity: f.identity,
    expectedAssurance: f.proof, refreshToken: 'old-upstream', userId: f.user.id }
  try {
    const refreshed = await callbacks.refreshUoaSession(request)
    assert.equal(refreshed.identity.assuranceCredentialId, f.proof.id)
    assert.equal(refreshed.assurance?.id, f.proof.id)
    for (const mode of ['reference', 'id', 'deadline', 'connection'] as const) {
      substitute = mode
      const before = calls.length
      await assert.rejects(callbacks.refreshUoaSession(request),
        error => error instanceof UoaSessionRefreshError && error.definitive)
      assert.deepEqual(calls.slice(before), ['POST'], 'Substitution must not make a directory read')
    }
    for (const mode of ['version', 'missing-version'] as const) {
      substitute = mode
      const before = calls.length
      await assert.rejects(callbacks.refreshUoaSession(request), UoaSessionRefreshError)
      assert.deepEqual(calls.slice(before), ['POST'], 'Invalid proof version must not read directory')
    }
    substitute = 'none'
    const beforeMissing = calls.length
    await assert.rejects(callbacks.refreshUoaSession({ ...request, expectedAssurance: undefined }),
      error => error instanceof UoaSessionRefreshError && error.definitive)
    assert.deepEqual(calls.slice(beforeMissing), [], 'Missing predecessor custody must not consume the credential')
    interaction = true
    await assert.rejects(callbacks.refreshUoaSession({ ...request,
      teamSwitch: { organizationId: f.identity.organizationId, teamId: 'fresh-target' } }),
    error => error instanceof UoaTeamSwitchError && error.code === 'INTERACTION_REQUIRED')
    assert.deepEqual(await f.db.uoaAssuranceCredential.findUnique({ where: { id: f.proof.id } }), f.original)
    assert.equal(await f.db.uoaAssuranceCredential.count({ where: { subject: f.identity.subject } }), 1)
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    await f.cleanup()
  }
})

databaseTest('resumed interaction preserves the source while target authorization creates a new family', async () => {
  const f = await setup()
  try {
    const targetTeamId = randomUUID()
    const base = { rawToken: f.issued.rawToken, authSecret: encryption, encryption, ttlSeconds: 300,
      advanceUoaSessionBinding: async () => {}, beforeUoaTeamSwitch: async () => {} }
    await assert.rejects(consumeRefreshToken(f.db, { ...base,
      uoaTeamSwitch: { sourceIdentity: f.identity, sourceProviderId: 'uoa', sourceSessionId: f.issued.sessionId,
        sourceUserId: f.user.id, target: { organizationId: f.identity.organizationId, teamId: targetTeamId } },
      refreshUoaSession: async () => { throw new Error('temporary upstream outage') },
    }), /temporary upstream outage/)
    assert.equal(await f.db.uoaTeamSwitchIntent.count({ where: { familyId: f.issued.familyId } }), 1)
    await assert.rejects(consumeRefreshToken(f.db, { ...base, refreshUoaSession: async () => {
      throw new UoaTeamSwitchError('INTERACTION_REQUIRED', 'Fresh target authorization required', true)
    } }), error => error instanceof UoaTeamSwitchError && error.code === 'INTERACTION_REQUIRED')
    assert.equal(await f.db.uoaTeamSwitchIntent.count({ where: { familyId: f.issued.familyId } }), 0)
    const source = await f.db.refreshToken.findFirstOrThrow({ where: { familyId: f.issued.familyId } })
    assert.equal(source.revokedAt, null)
    assert.equal(source.replacedById, null)
    assert.deepEqual(await f.db.uoaAssuranceCredential.findUnique({ where: { id: f.proof.id } }), f.original)
    await f.db.team.create({ data: { projectId: f.project.id, externalOrgId: f.identity.organizationId,
      externalTeamId: targetTeamId } })
    const targetProof = { ...f.proof, id: randomUUID(), assuranceId: randomUUID(), reference: `fresh-${randomUUID()}` }
    const target = await issueRefreshToken(f.db, { userId: f.user.id, organizationId: f.organization.id,
      providerId: 'uoa', providerType: 'uoa', sessionId: randomUUID(), ttlSeconds: 300, encryption,
      uoaSession: { configUrl: 'https://api.example.test/config', identity: { ...f.identity,
        teamId: targetTeamId, assuranceCredentialId: targetProof.id }, assurance: targetProof,
      refreshToken: `fresh-upstream-${randomUUID()}`, refreshTokenExpiresAt: targetProof.expiresAt } })
    const published = await f.db.refreshToken.findUniqueOrThrow({
      where: { tokenHash: hashRefreshToken(target.rawToken) } })
    assert.notEqual(published.familyId, f.issued.familyId)
    assert.equal(await f.db.uoaAssuranceCredential.count({ where: { subject: f.identity.subject } }), 2)
    assert.deepEqual(await f.db.uoaAssuranceCredential.findUnique({ where: { id: f.proof.id } }), f.original)
  } finally { await f.cleanup() }
})

databaseTest('a concurrent original-binding replacement cannot publish the prepared successor', async () => {
  const f = await setup()
  try {
    await assert.rejects(f.rotate(async input => {
      await f.db.uoaSessionCredential.update({ where: { familyId: f.issued.familyId },
        data: { assuranceCredentialId: randomUUID() } })
      return success(input)
    }), UoaRefreshBindingError)
    assert.equal(await f.db.refreshToken.count({ where: { familyId: f.issued.familyId } }), 1)
    assert.equal(await f.db.uoaAssuranceCredential.count({ where: { subject: f.identity.subject } }), 1)
  } finally { await f.cleanup() }
})

databaseTest('refresh waits on original custody before locking any refresh-token row', async () => {
  const f = await setup()
  const url = new URL(process.env.DATABASE_URL!)
  url.searchParams.set('connection_limit', '1')
  const rotator = new PrismaClient({ datasourceUrl: url.toString() })
  const pid = (await rotator.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`)[0]!.pid
  let unlock!: () => void, held!: () => void
  const release = new Promise<void>(resolve => { unlock = resolve })
  const ready = new Promise<void>(resolve => { held = resolve })
  let rotation: Promise<unknown> | undefined
  const revocation = f.db.$transaction(async tx => {
    await tx.uoaAssuranceCredential.update({ where: { id: f.proof.id }, data: { revokedAt: new Date() } })
    held()
    await release
    await tx.refreshToken.updateMany({ where: { familyId: f.issued.familyId }, data: { revokedAt: new Date() } })
  }, { timeout: 15_000 })
  try {
    await ready
    // Attach the rejection handler immediately; the original stays locked until
    // the lock graph is inspected, so no elapsed-time threshold defines success.
    rotation = consumeRefreshToken(rotator, { rawToken: f.issued.rawToken, authSecret: encryption,
      encryption, ttlSeconds: 300, advanceUoaSessionBinding: async () => {},
      refreshUoaSession: async input => success(input) }).then(result => assert.equal(result.ok, false), error => {
      assert.ok(error instanceof UoaRefreshBindingError)
    })
    let waiting = false
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const rows = await f.db.$queryRaw<Array<{ waiting: boolean }>>`
        SELECT wait_event_type='Lock' AS waiting FROM pg_stat_activity WHERE pid=${pid}`
      if (rows[0]?.waiting) { waiting = true; break }
      await new Promise(resolve => setTimeout(resolve, 25))
    }
    assert.equal(waiting, true, 'Rotation must be waiting behind original revocation')
    const locks = await f.db.$queryRaw<Array<{ count: number }>>`
      SELECT count(*)::int AS count FROM pg_locks WHERE pid=${pid}
        AND relation='refresh_tokens'::regclass AND mode='RowExclusiveLock'`
    assert.equal(locks[0]!.count, 0, 'Original custody must be locked before token mutation')
    unlock()
    await revocation
    await rotation
    assert.equal(await f.db.refreshToken.count({ where: { familyId: f.issued.familyId } }), 1)
  } finally {
    unlock()
    await Promise.allSettled([revocation, rotation])
    await rotator.$disconnect()
    await f.cleanup()
  }
})


databaseTest('transient original-custody read and fence failures keep their retryable classification', async () => {
  const f = await setup()
  const unavailable = new Error('isolated database unavailable')
  try {
    const presented = await f.db.refreshToken.findUniqueOrThrow({
      where: { tokenHash: hashRefreshToken(f.issued.rawToken) } })
    const failingReader = { uoaSessionCredential: f.db.uoaSessionCredential,
      uoaAssuranceCredential: { findUnique: async () => { throw unavailable } } }
    await assert.rejects(prepareUoaRefresh(failingReader as unknown as Parameters<typeof prepareUoaRefresh>[0],
      { encryption, now: new Date(), presented }), error => error === unavailable)
    const prepared = await prepareUoaRefresh(f.db, { encryption, now: new Date(), presented })
    const rotated = validateUoaRefresh({ ...prepared, encryption, now: new Date(),
      ...success({ configUrl: '', expectedIdentity: f.identity, expectedAssurance: f.proof,
        refreshToken: prepared.refreshToken, userId: f.user.id }) })
    await f.db.$transaction(async tx => {
      const failingFence = { ...tx, uoaAssuranceCredential: { findUnique: async () => { throw unavailable } } }
      await assert.rejects(persistUoaRotation(failingFence as unknown as Parameters<typeof persistUoaRotation>[0],
        { lastLocalTokenId: presented.id, rotated }), error => error === unavailable)
      const failingLock = { ...tx, uoaAssuranceCredential: {
        findUnique: tx.uoaAssuranceCredential.findUnique.bind(tx.uoaAssuranceCredential),
        updateMany: async () => { throw unavailable } } }
      await assert.rejects(persistUoaRotation(failingLock as unknown as Parameters<typeof persistUoaRotation>[0],
        { lastLocalTokenId: presented.id, rotated }), error => error === unavailable)
    })
    assert.equal((await f.db.refreshToken.findUniqueOrThrow({ where: { id: presented.id } })).revokedAt, null)
    assert.equal(await f.db.refreshToken.count({ where: { familyId: f.issued.familyId } }), 1)
  } finally { await f.cleanup() }
})
