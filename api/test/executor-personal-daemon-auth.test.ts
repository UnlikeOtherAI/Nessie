import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { loadConfig } from '@nessie/config'
import { personalCompanionKeyFingerprint } from '../src/services/executor-personal-key.js'
import { authorizeLocalInferenceDaemon } from '../src/services/local-inference-daemon-auth.js'

const config = loadConfig({ argv: [], env: {} })
const hostId = '00000000-0000-4000-8000-000000000001'
const executorId = '00000000-0000-4000-8000-000000000002'
const profileId = '00000000-0000-4000-8000-000000000003'
const teamId = '00000000-0000-4000-8000-000000000004'
const ownerId = '00000000-0000-4000-8000-000000000005'
const organizationId = '00000000-0000-4000-8000-000000000006'
const delegationId = '00000000-0000-4000-8000-000000000007'
const key = generateKeyPairSync('ed25519').publicKey.export({ format: 'der', type: 'spki' }).toString('base64url')

/** Fake implements the delegated projection's query filters, not a permissive findFirst stub. */
const fixture = () => {
  let parentEpoch = 1n
  let member = true
  let revoked = false
  let renewAfterDelegationRead = false
  const host = { id: hostId, connectionEpoch: 1, executorId, organizationId, custodianUserId: ownerId,
    publicKey: key, publicKeyFingerprint: personalCompanionKeyFingerprint(key), transport: 'executor', role: 'chatgpt',
    personalProfileId: profileId, personalDelegationId: delegationId, personalTeamId: teamId }
  const delegation = { uoaIdentity: null, id: delegationId, executorId, profileId, organizationId, teamId,
    ownerUserId: ownerId,
    ownerSubject: `local:${ownerId}`, identityIssuer: 'http://127.0.0.1:5454/.well-known/nessie-local-identity',
    serverOrigin: 'http://127.0.0.1:5454', publicKey: key, publicKeyFingerprint: host.publicKeyFingerprint,
    parentConnectionEpoch: 1n, expiresAt: new Date(Date.now() + 60_000), revokedAt: null, receiptOnlyAt: null }
  const prisma = {
    $transaction: async () => { throw new Error('Read projection fixture does not mutate') },
    $queryRaw: async () => [],
    localInferenceHost: { findFirst: async () => revoked ? null : { ...host, personalDelegation: delegation } },
    executorPersonalInferenceDelegation: { findFirst: async ({ where }: {
      where: { parentConnectionEpoch: bigint; publicKey: string; publicKeyFingerprint: string; profileId: string },
    }) => !revoked && where.parentConnectionEpoch === delegation.parentConnectionEpoch
      && where.publicKey === delegation.publicKey && where.publicKeyFingerprint === delegation.publicKeyFingerprint
      && where.profileId === delegation.profileId ? (() => {
        const captured = { ...delegation }
        if (renewAfterDelegationRead) {
          parentEpoch = 2n
          delegation.parentConnectionEpoch = 2n
        }
        return captured
      })() : null },
    executor: { findFirst: async () => ({ activeConnectionEpoch: parentEpoch, machinePublicKey: null, organizationId,
      pairingOwnerUserId: ownerId, pairingTeamId: teamId }) },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    user: { findUnique: async () => ({ uoaSub: null, tokenVersion: 0 }) },
    team: { findFirst: async () => ({ id: teamId, externalOrgId: null, externalTeamId: null }) },
    teamMember: { findFirst: async () => member ? { userId: ownerId } : null },
  } as unknown as PrismaClient
  return { prisma, setEpoch: (epoch: bigint) => { parentEpoch = epoch },
    revokeMember: () => { member = false }, revokeHost: () => { revoked = true },
    renewDuringProjection: () => { renewAfterDelegationRead = true } }
}

const input = { hostId, organizationId, executorConnectionEpoch: '1' }

test('a ChatGPT host requires its own delegated key and explicit fresh configuration context', async () => {
  const world = fixture()
  assert.equal(await authorizeLocalInferenceDaemon(world.prisma, input), null)
  const authority = await authorizeLocalInferenceDaemon(world.prisma, input, { config })
  assert.equal(authority?.machinePublicKey, key)
  assert.equal(authority?.personalAuthority?.kind, 'personal_live')
  assert.equal(authority?.personalAuthority?.principal.ownerSubject, `local:${ownerId}`)
  assert.equal(await authorizeLocalInferenceDaemon(world.prisma, { ...input, executorConnectionEpoch: '2' },
    { config }), null)
})

test('renewed parent and owner membership loss fence delegated work', async () => {
  const parent = fixture()
  parent.setEpoch(2n)
  assert.equal(await authorizeLocalInferenceDaemon(parent.prisma, input, { config }), null)
  const member = fixture()
  member.revokeMember()
  assert.equal(await authorizeLocalInferenceDaemon(member.prisma, input, { config }), null)
  const host = fixture()
  host.revokeHost()
  assert.equal(await authorizeLocalInferenceDaemon(host.prisma, input, { config }), null)
  assert.equal(await authorizeLocalInferenceDaemon(fixture().prisma, input,
    { config: { ...config, mode: 'hosted' } }), null)
  const hosted = await authorizeLocalInferenceDaemon(fixture().prisma, input,
    { config: { ...config, mode: 'hosted', api: { ...config.api, publicUrl: 'http://127.0.0.1:5454' } } })
  assert.equal(hosted?.personalAuthority?.kind, 'personal_live')
  assert.equal(hosted?.personalAuthority?.principal.ownerUserId, ownerId)
})


test('a reconnect between the signed delegation read and fresh host projection cannot authorize the old epoch', async () => {
  const world = fixture()
  world.renewDuringProjection()
  assert.equal(await authorizeLocalInferenceDaemon(world.prisma, input, { config }), null)
  // The newly attested epoch is usable only under its own signed envelope.
  assert.equal((await authorizeLocalInferenceDaemon(world.prisma, { ...input, executorConnectionEpoch: '2' },
    { config }))?.personalAuthority?.parentConnectionEpoch, '2')
})
