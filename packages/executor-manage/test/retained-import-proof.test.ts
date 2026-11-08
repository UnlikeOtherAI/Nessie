import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import test from 'node:test'
import type { ExecutorT3ImportGrant, ExecutorT3ImportIssuer, Prisma } from '@prisma/client'
import { canonicalExecutorJson, type RetainedImportLiveProof } from '@nessie/schemas'
import { consumeRetainedImportLiveProof } from '../src/t3-session/ownership/import-verification.js'
import { retainedIssuerKeyId, verifyRetainedIssuerSignature } from '../src/t3-session/ownership/import-issuer-authority.js'

/** Real signature verifier and one-use consumer; simulated rows isolate race
 * outcomes. These tests do not establish native signing or database locking.
 */
function fixture() {
  const keys = generateKeyPairSync('ed25519')
  const publicKey = keys.publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
  const keyId = retainedIssuerKeyId(publicKey)
  const now = Date.now()
  const verification = { verificationId: randomUUID(), nonce: 'a'.repeat(43),
    issuedAtMs: now - 100, expiresAtMs: now + 30_000 }
  const grant = { id: randomUUID(), challengeDigest: 'b'.repeat(64), sourceOwnerGeneration: 'c'.repeat(64),
    localApprovalId: 'd'.repeat(64), localConsumptionId: 'e'.repeat(64) } as ExecutorT3ImportGrant
  const issuer = { publicKey, keyId } as ExecutorT3ImportIssuer
  const leaseId = randomUUID()
  const row = { id: verification.verificationId, grantId: grant.id, leaseId, operation: 'recheck',
    challenge: verification, expiresAt: new Date(verification.expiresAtMs),
    consumedAt: null as Date | null, proofDigest: null as string | null }
  let loseClaim = false
  const db = { executorT3ImportVerification: {
    findUnique: async () => ({ ...row }),
    updateMany: async ({ data }: { data: { consumedAt: Date; proofDigest: string } }) => {
      if (loseClaim || row.consumedAt) return { count: 0 }
      Object.assign(row, data)
      return { count: 1 }
    },
  } } as unknown as Prisma.TransactionClient
  const payload: Omit<RetainedImportLiveProof, 'nativeSignature'> = { version: 1, operation: 'recheck', verification,
    issuerKeyId: keyId, issuerInstance: grant.sourceOwnerGeneration!, receiptId: grant.localApprovalId!,
    challengeDigest: grant.challengeDigest, consumptionId: grant.localConsumptionId!,
    observedAtMs: now, expiresAtMs: verification.expiresAtMs }
  const signed = (value = payload): RetainedImportLiveProof => ({ ...value,
    nativeSignature: sign(null, Buffer.from(canonicalExecutorJson({
      domain: 'nessie.t3.retained-import.live.v1', payload: value,
    })), keys.privateKey).toString('base64') })
  return { db, grant, issuer, row, leaseId, payload, signed, lose: () => { loseClaim = true } }
}

test('one-use live proof accepts an exact retry but rejects an altered signed transition', async () => {
  const f = fixture(), proof = f.signed()
  const first = await consumeRetainedImportLiveProof(f.db, f.grant, f.issuer, proof, 'recheck', f.leaseId)
  assert.equal(first.getTime(), proof.observedAtMs)
  await consumeRetainedImportLiveProof(f.db, f.grant, f.issuer, proof, 'recheck', f.leaseId)
  await assert.rejects(consumeRetainedImportLiveProof(f.db, f.grant, f.issuer,
    f.signed({ ...f.payload, expiresAtMs: f.payload.expiresAtMs - 1 }), 'recheck', f.leaseId))
})

test('ordinary daemon signing key cannot attest the enrolled native live transition', async () => {
  const f = fixture(), forged = generateKeyPairSync('ed25519')
  const proof = { ...f.signed(), nativeSignature: sign(null, Buffer.from(canonicalExecutorJson({
    domain: 'nessie.t3.retained-import.live.v1', payload: f.payload,
  })), forged.privateKey).toString('base64') }
  await assert.rejects(consumeRetainedImportLiveProof(f.db, f.grant, f.issuer, proof, 'recheck', f.leaseId))
  assert.equal(f.row.consumedAt, null)
})

test('source, issuer lifetime, receipt and operation substitution cannot consume nonce', async () => {
  for (const patch of [{ challengeDigest: 'f'.repeat(64) }, { issuerInstance: 'f'.repeat(64) },
    { receiptId: 'f'.repeat(64) }, { consumptionId: 'f'.repeat(64) }, { operation: 'consume' as const },
    { observedAtMs: Date.now() + 60_000 }, { expiresAtMs: Date.now() - 1 }]) {
    const f = fixture()
    await assert.rejects(consumeRetainedImportLiveProof(f.db, f.grant, f.issuer,
      f.signed({ ...f.payload, ...patch }), 'recheck', f.leaseId))
    assert.equal(f.row.consumedAt, null)
  }
})

test('different target lease and lost atomic consumption race fail closed', async () => {
  const f = fixture()
  await assert.rejects(consumeRetainedImportLiveProof(f.db, f.grant, f.issuer, f.signed(), 'recheck', randomUUID()))
  f.lose()
  await assert.rejects(consumeRetainedImportLiveProof(f.db, f.grant, f.issuer, f.signed(), 'recheck', f.leaseId))
  assert.equal(f.row.consumedAt, null)
})

test('native signature domains and enrolled key format are not interchangeable', () => {
  const f = fixture(), proof = f.signed()
  assert.equal(verifyRetainedIssuerSignature(f.issuer.publicKey,
    'nessie.t3.retained-import.issuer-enrollment.v1', f.payload, proof.nativeSignature), false)
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 })
  assert.throws(() => retainedIssuerKeyId(rsa.publicKey.export({ type: 'spki', format: 'der' }).toString('base64')))
})
