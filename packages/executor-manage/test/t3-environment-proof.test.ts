import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import test from 'node:test'
import { calculateJwkThumbprint, exportJWK, generateKeyPair, SignJWT } from 'jose'
import { requireVerifiedT3Proof, verifyT3Dpop } from '../src/t3-session/authorization/proof.js'

const target = 'https://api.nessie.test/t3/environments/exact/ws'
const rejected = { code: 'T3_ENVIRONMENT_PROOF_MISMATCH' }

test('DPoP verifies actual ES256 signatures and exact method, public URL, token hash and bound key', async () => {
  const keys = await generateKeyPair('ES256', { extractable: true })
  const jwk = await exportJWK(keys.publicKey)
  const thumbprint = await calculateJwkThumbprint(jwk)
  const now = new Date()
  const claims = { jti: randomUUID(), htm: 'GET', htu: target,
    iat: Math.floor(now.getTime() / 1000), ath: createHash('sha256').update('ticket').digest('base64url') }
  const sign = (changes: Record<string, unknown> = {}, header = jwk) => new SignJWT({ ...claims, ...changes })
    .setProtectedHeader({ typ: 'dpop+jwt', alg: 'ES256', jwk: header }).sign(keys.privateKey)
  const proof = await sign()
  const input = { proof, method: 'GET', publicUrl: `${target}?wsTicket=ticket`,
    accessToken: 'ticket', expectedThumbprint: thumbprint }
  const verified = await verifyT3Dpop(input, now)
  assert.equal(verified.thumbprint, thumbprint)
  assert.equal(verified.jtiHash, createHash('sha256').update(claims.jti).digest('hex'))
  requireVerifiedT3Proof(verified, now)
  assert.throws(() => requireVerifiedT3Proof(JSON.parse(JSON.stringify(verified)), now), rejected)
  assert.throws(() => requireVerifiedT3Proof(verified, verified.expiresAt), rejected)
  for (const changes of [{ method: 'POST' }, { publicUrl: `${target}/other` }, { accessToken: 'other' },
    { expectedThumbprint: 'x'.repeat(43) }]) await assert.rejects(verifyT3Dpop({ ...input, ...changes }, now), rejected)
  for (const changes of [{ iat: claims.iat - 61 }, { iat: claims.iat + 62 }, { jti: '' },
    { htu: target.replace('https:', 'wss:') }, { ath: undefined }]) {
    await assert.rejects(verifyT3Dpop({ ...input, proof: await sign(changes) }, now), rejected)
  }
  const wrong = await generateKeyPair('ES256')
  const forged = await new SignJWT(claims).setProtectedHeader({ typ: 'dpop+jwt', alg: 'ES256', jwk })
    .sign(wrong.privateKey)
  await assert.rejects(verifyT3Dpop({ ...input, proof: forged }, now), rejected)
  await assert.rejects(verifyT3Dpop({ ...input,
    proof: await sign({}, await exportJWK(keys.privateKey)) }, now), rejected)
  await assert.rejects(verifyT3Dpop({ ...input, proof: 'malformed' }, now), rejected)
})
