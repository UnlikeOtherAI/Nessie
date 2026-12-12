import assert from 'node:assert/strict'
import { generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { loadConfig } from '@nessie/config'
import { canonicalExecutorPayload } from '@nessie/executor-manage'
import type { HumanAuthorityAdmission } from '@nessie/runtime'
import { registerExecutorPersonalDelegationRoutes } from '../src/routes/executor-personal-delegation.js'

for (const domain of ['challenge', 'delegate'] as const) {
  test(`signed personal ${domain} preserves authority outages before any transaction`, async t => {
    const executorId = randomUUID(), orgId = randomUUID(), teamId = randomUUID(), userId = randomUUID()
    const challengeId = randomUUID(), profileId = randomUUID()
    const keys = generateKeyPairSync('ed25519')
    const publicKey = keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64url')
    const identity = { subject: 'original-subject', organizationId: 'original-org', teamId: 'original-team',
      tokenVersion: 4, assuranceCredentialId: randomUUID() }
    const principal = { organizationId: orgId, teamId, ownerUserId: userId, ownerSubject: identity.subject,
      serverOrigin: 'https://owned.example', identityIssuer: 'https://identity.example' }
    const authority = { challengeId, profileId, executorId, connectionEpoch: '1', role: 'chatgpt',
      principal, nonce: randomBytes(32).toString('base64url'), publicKeyFingerprint: `sha256:${'a'.repeat(64)}`,
      deployment: 'local', expiresAt: new Date(Date.now() + 60_000).toISOString() }
    let prepares = 0, transactions = 0
    // Strict projection: no membership delegate or write method can grant fallback authority.
    const prisma = {
      $transaction: async () => { transactions += 1; throw new Error('Outage must precede transaction') },
      executor: {
        findUnique: async () => ({ machinePublicKey: publicKey, pairingUoaIdentity: identity }),
        findFirst: async () => ({ activeConnectionEpoch: 1n, organizationId: orgId,
          pairingOwnerUserId: userId, pairingTeamId: teamId, pairingUoaIdentity: identity,
          machinePublicKey: publicKey }),
      },
      organization: { findUnique: async () => ({ externalOrgId: identity.organizationId }) },
      user: { findUnique: async () => ({ uoaSub: identity.subject, tokenVersion: 0 }) },
      team: { findFirst: async () => ({ id: teamId, externalTeamId: identity.teamId }) },
      ephemeralAuthToken: { findUnique: async () => ({
        lookupKey: challengeId,
        consumedAt: null,
        expiresAt: new Date(authority.expiresAt),
        payload: {
          executorId,
          parentConnectionEpoch: '1',
          authority,
          authorityDigest: 'b'.repeat(64),
          uoaIdentity: identity,
        },
      }) },
    }
    const admission = Object.assign(async () => ({ status: 'unavailable' as const }), {
      prepare: async (scope: Parameters<HumanAuthorityAdmission['prepare']>[0]) => {
        prepares += 1
        assert.deepEqual(scope, { organizationId: orgId, teamId, userId, uoaIdentity: identity })
        return { decision: { status: 'unavailable' as const } }
      },
      consume: async () => { throw new Error('No outage receipt may be consumed') },
    })
    const app = Fastify()
    t.after(() => app.close())
    registerExecutorPersonalDelegationRoutes(app, { prisma, humanAuthority: admission,
      config: loadConfig({ argv: [], env: { NESSIE_MODE: 'local' } }) } as never)
    const payload = { executorId, connectionEpoch: '1', observedAt: new Date().toISOString(),
      nonce: randomBytes(32).toString('base64url'), ...(domain === 'challenge'
        ? { profileId, publicKey, serverOrigin: principal.serverOrigin }
        : { challengeId, digest: 'b'.repeat(64), companionSignature: 'c'.repeat(64) }) }
    const signature = sign(null, Buffer.from(canonicalExecutorPayload(
      `nessie.executor.daemon.chatgpt.${domain}.v1`, payload)), keys.privateKey).toString('base64url')
    const url = `/api/local-inference/daemon/personal-${domain === 'challenge' ? 'challenge' : 'delegation'}`
    const response = await app.inject({ method: 'POST', url, payload: { ...payload, signature } })
    assert.equal(response.statusCode, 503)
    assert.equal(prepares, 1)
    assert.equal(transactions, 0)
    const forged = await app.inject({ method: 'POST', url, payload: { ...payload, signature: 'forged' } })
    assert.equal(forged.statusCode, 403)
    assert.equal(prepares, 1)
    assert.equal(transactions, 0)
  })
}
