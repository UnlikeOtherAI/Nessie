import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { createUoaAssuranceResolver } from '../src/uoa-assurance-custody.js'
import { validateUoaAssurance } from '../src/uoa-assurance-validation.js'
import { encryptWithKeyRing, toEncryptionKeyRing } from '../src/secret-crypto.js'
import { receiveUoaRevocation } from '../src/uoa-revocation-receipts.js'
import { recheckUoaRevocationReceipt } from '../src/uoa-revocation-recheck.js'
import { pullUoaRevocations } from '../src/uoa-revocation-feed.js'
import { UoaOrgRequestRejectedError } from '../src/uoa-org-request.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
  format: 'pem', type: 'pkcs8',
}).toString()
const transientResponses = [[408, undefined], [429, undefined], [400, 'CONFIG_FETCH_FAILED'], [400, undefined]] as const

const fixture = async (t: TestContext, status: number, code: string | undefined) => {
  const db = new PrismaClient()
  const domain = `transient-${randomUUID()}.example`
  const encryption = toEncryptionKeyRing(`fixture-${randomUUID()}`)
  const user = await db.user.create({ data: { uoaSub: randomUUID() } })
  const organization = await db.organization.create({ data: { externalOrgId: randomUUID() } })
  const teamId = randomUUID()
  const familyId = randomUUID()
  const proofIds = [randomUUID(), randomUUID()].sort()
  const expiresAt = new Date(Date.now() + 600_000)
  t.after(async () => {
    await db.localInferenceHost.deleteMany({ where: { organizationId: organization.id } })
    await db.executorPersonalInferenceDelegation.deleteMany({ where: { ownerUserId: user.id } })
    await db.uoaRevocationReceipt.deleteMany({ where: { clientDomain: domain } })
    await db.uoaRevocationFeedState.deleteMany({ where: { clientDomain: domain } })
    await db.uoaAssuranceCredential.deleteMany({ where: { clientDomain: domain } })
    await db.organization.delete({ where: { id: organization.id } })
    await db.user.delete({ where: { id: user.id } })
    await db.$disconnect()
  })
  await db.uoaAssuranceCredential.createMany({ data: proofIds.map(id => ({
    id, assuranceId: id, clientDomain: domain, subject: user.uoaSub!,
    organizationId: organization.externalOrgId!, teamId, tokenVersion: 1, expiresAt,
    ...encryptWithKeyRing(encryption, 'uoa.assurance', `reference-${id}`),
  })) })
  const identity = { subject: user.uoaSub!, organizationId: organization.externalOrgId!, teamId,
    tokenVersion: 1, assuranceCredentialId: proofIds[1]! }
  const session = await db.authSession.create({ data: { id: randomUUID(), userId: user.id } })
  const token = await db.refreshToken.create({ data: { userId: user.id, familyId, sessionId: session.id,
    providerId: 'uoa', providerType: 'uoa', tokenHash: randomUUID(), expiresAt } })
  const sealed = encryptWithKeyRing(encryption, 'uoa.refresh', `refresh-${randomUUID()}`)
  await db.uoaSessionCredential.create({ data: { ...identity, familyId, userId: user.id, providerId: 'uoa',
    configUrl: `https://${domain}/config`, refreshTokenHash: randomUUID(), refreshTokenCiphertext: sealed.ciphertext,
    refreshTokenIv: sealed.iv, refreshTokenAuthTag: sealed.authTag, refreshTokenExpiresAt: expiresAt,
    lastLocalTokenId: token.id } })
  const delegation = await db.executorPersonalInferenceDelegation.create({ data: {
    executorId: randomUUID(), profileId: randomUUID(), organizationId: organization.id, teamId,
    ownerUserId: user.id, ownerSubject: user.uoaSub!, identityIssuer: 'https://auth.example',
    serverOrigin: `https://${domain}`, publicKey: 'retained-public-key', publicKeyFingerprint: randomUUID(),
    parentConnectionEpoch: 1n, expiresAt, uoaIdentity: identity,
  } })
  const host = await db.localInferenceHost.create({ data: { organizationId: organization.id,
    custodianUserId: user.id, transport: 'executor', executorId: delegation.executorId,
    role: 'chatgpt', personalDelegationId: delegation.id, personalProfileId: delegation.profileId,
    personalTeamId: teamId, displayLabel: 'Fixture Computer', lastSeenAt: new Date() } })
  const settings = { sourceDomain: domain, authBaseUrl: 'https://auth.example', clientSecret: 'test-only',
    configUrl: `https://${domain}/config`, kid: 'test', privateKeyPem,
    assuranceResolver: createUoaAssuranceResolver(db, encryption) }
  let recovering = false
  const validate: typeof validateUoaAssurance = (settings, identity) => validateUoaAssurance(settings, identity, {
    resolveHost: async () => ['93.184.216.34'], fetchImpl: async (url, init) => {
      assert.equal(url.pathname, '/org/assurance/validate')
      assert.equal(init.method, 'POST')
      const body = JSON.parse(String(init.body))
      assert.equal(body.assurance_ref, `reference-${identity.assuranceCredentialId}`)
      const assertion = new Headers(init.headers).get('x-uoa-subject-assertion')!
      assert.equal(JSON.parse(Buffer.from(assertion.split('.')[1]!, 'base64url').toString()).assurance_ref,
        body.assurance_ref)
      // A prior denial in the same batch must not commit if the next proof is unavailable.
      if (identity.assuranceCredentialId === proofIds[0]) {
        return new Response(JSON.stringify({ code: 'SUBJECT_REVOKED' }), { status: 403 })
      }
      if (!recovering) return new Response(JSON.stringify({ code }), { status })
      return new Response(JSON.stringify({ ok: true, active: true, assurance_id: proofIds[1],
        expires_at: expiresAt.toISOString(), recheck_by: new Date(Date.now() + 30_000).toISOString(),
        policy_generation: 1, method: 'sso' }))
    },
  })
  const snapshot = () => Promise.all([
    db.uoaAssuranceCredential.findMany({ where: { clientDomain: domain }, orderBy: { id: 'asc' } }),
    db.authSession.findUniqueOrThrow({ where: { id: session.id } }),
    db.refreshToken.findUniqueOrThrow({ where: { id: token.id } }),
    db.uoaSessionCredential.findUniqueOrThrow({ where: { familyId } }),
    db.executorPersonalInferenceDelegation.findUniqueOrThrow({ where: { id: delegation.id } }),
    db.localInferenceHost.findUniqueOrThrow({ where: { id: host.id } }),
  ])
  const assertRecovered = async (before: Awaited<ReturnType<typeof snapshot>>) => {
    const after = await snapshot()
    assert.ok(after[0][0]!.revokedAt, 'Definitive refusal still revokes the first proof after recovery')
    assert.deepEqual(after[0][1], before[0][1])
    assert.deepEqual(after.slice(1), before.slice(1), 'Valid session and Computer custody survive reconciliation')
  }
  return { db, domain, subject: user.uoaSub!, settings, validate, snapshot, assertRecovered,
    recover: () => { recovering = true } }
}

for (const [status, code] of transientResponses) {
  databaseTest(`receipt keeps progress and credentials on ${status} ${code ?? 'redacted'} then recovers`, async t => {
    const f = await fixture(t, status, code)
    const event = { id: randomUUID(), schema_version: 1 as const, revision: 1,
      occurred_at: new Date().toISOString(), scope: 'user' as const, client_domain: f.domain, user_id: f.subject }
    await receiveUoaRevocation(f.db, f.domain, event)
    const receipt = () => f.db.uoaRevocationReceipt.findUniqueOrThrow({ where: {
      clientDomain_eventId: { clientDomain: f.domain, eventId: event.id },
    } })
    const before = await f.snapshot()
    const pending = await receipt()
    assert.equal(await recheckUoaRevocationReceipt(f.db, f.settings, event.id, f.validate), 'unavailable')
    assert.deepEqual(await receipt(), pending)
    assert.deepEqual(await f.snapshot(), before)
    f.recover()
    assert.equal(await recheckUoaRevocationReceipt(f.db, f.settings, event.id, f.validate), 'applied')
    assert.ok((await receipt()).appliedAt)
    await f.assertRecovered(before)
  })

  databaseTest(`expired feed cursor keeps progress and credentials on ${status} ${code ?? 'redacted'}`, async t => {
    const f = await fixture(t, status, code)
    await f.db.uoaRevocationFeedState.create({ data: { clientDomain: f.domain, cursor: 'expired' } })
    const deps = { validate: f.validate, request: async (_settings: unknown, path: string) => {
      if (path.endsWith('/checkpoint')) return { ok: true, version: 1, next_cursor: 'recovered' }
      throw new UoaOrgRequestRejectedError('expired', 409, 'REVOCATION_CURSOR_EXPIRED')
    } }
    await pullUoaRevocations(f.db, f.settings, deps)
    const state = () => f.db.uoaRevocationFeedState.findUniqueOrThrow({ where: { clientDomain: f.domain } })
    const pending = await state()
    const before = await f.snapshot()
    await assert.rejects(pullUoaRevocations(f.db, f.settings, deps), /UOA_RECONCILIATION_UNAVAILABLE/)
    assert.deepEqual(await state(), pending)
    assert.deepEqual(await f.snapshot(), before)
    f.recover()
    await pullUoaRevocations(f.db, f.settings, deps)
    const recovered = await state()
    assert.equal(recovered.cursor, 'recovered')
    assert.equal(recovered.reconciliationStarted, null)
    assert.equal(recovered.checkpointCursor, null)
    await f.assertRecovered(before)
  })
}
