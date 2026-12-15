import { T3ExecutionIssuerReviewSchema } from '@nessie/schemas/t3-session/execution-issuer'

// Synthetic browser/transport evidence only; never a valid protected key or proof.
export const executorId = '11111111-1111-4111-8111-111111111111'
export const enrollmentId = 'a'.repeat(64)
export const offerId = 'b'.repeat(64)
export const requestId = '22222222-2222-4222-8222-222222222222'
const generation = { pid: 123, startedAt: 'fixture-process', bootId: 'fixture-boot' }
export const review = T3ExecutionIssuerReviewSchema.parse({
  enrollmentId, keyId: 'c'.repeat(64), expiresAt: '2099-11-08T12:00:00.000Z', status: 'pending-local',
  descriptor: { version: 1, executorId, pairedOrigin: 'https://api.example', keyId: 'c'.repeat(64),
    publicKey: 'fixture-not-a-real-key', custody: { service: generation, controller: generation,
      supervisor: generation, runtime: generation, jobName: `Global\\NessieCustody-${'d'.repeat(64)}`,
      releaseDigest: 'e'.repeat(64), serviceImageDigest: 'f'.repeat(64) } },
  challenge: { version: 1, enrollmentId, executorId, pairedOrigin: 'https://api.example',
    descriptorDigest: `sha256:${'1'.repeat(64)}`, nonce: '2'.repeat(64),
    issuedAtMs: Date.parse('2099-11-08T11:00:00.000Z'),
    expiresAtMs: Date.parse('2099-11-08T11:05:00.000Z') },
})
export const offer = { offerId, descriptor: review.descriptor, expiresAt: review.expiresAt, status: 'pending' as const }
export const approval = { keyId: review.keyId,
  ssoVerification: { challengeId: requestId, code: '123456', twoFactorCode: '654321' } }
