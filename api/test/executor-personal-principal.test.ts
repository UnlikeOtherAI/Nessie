import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { loadConfig } from '@nessie/config'
import type { HumanAuthorityAdmission } from '@nessie/runtime'
import { resolvePublicOrigin } from '../src/lib/public-origin.js'
import { assertExecutorPersonalOrigin } from '../src/services/executor-personal-origin.js'
import { resolveExecutorPersonalPrincipal } from '../src/services/executor-personal-principal.js'

const config = loadConfig({ argv: [], env: {} })
const executorId = '00000000-0000-4000-8000-000000000001'
const teamId = '00000000-0000-4000-8000-000000000002'
const userId = '00000000-0000-4000-8000-000000000003'
const orgId = '00000000-0000-4000-8000-000000000004'

test('delegation origin follows configured public origin despite a forged request host', () => {
  const deployment = { ...config, mode: 'selfHosted' as const,
    api: { ...config.api, publicUrl: 'https://owned.example/api' } }
  const origin = resolvePublicOrigin({ protocol: 'https', hostname: 'foreign.example' }, deployment)
  assert.equal(origin, 'https://owned.example')
  assert.throws(() => assertExecutorPersonalOrigin(deployment, 'https://foreign.example', origin), /ORIGIN_INVALID/u)
  assertExecutorPersonalOrigin(deployment, 'https://owned.example', origin)
  // Consumption rechecks operator configuration even when the stored challenge
  // and machine-signed request were issued under a former valid origin.
  assert.throws(() => assertExecutorPersonalOrigin(deployment, 'https://previous.example', 'https://previous.example'),
    /ORIGIN_INVALID/u)
  assert.throws(() => assertExecutorPersonalOrigin({ ...deployment, api: { ...deployment.api, publicUrl: undefined } },
    'https://foreign.example', 'https://foreign.example'), /ORIGIN_INVALID/u)
})

test('only local mode uses the shared trust-scoped public-origin fallback', () => {
  const origin = resolvePublicOrigin({ protocol: 'http', hostname: '127.0.0.1:5454' }, config)
  assertExecutorPersonalOrigin(config, origin, origin)
  assert.throws(() => assertExecutorPersonalOrigin(config, 'https://another.example', origin), /ORIGIN_INVALID/u)
})

/** Fake provides exactly this read projection; no durable membership is consulted in bound cases. */
const principalFixture = (uoaSub: string | null, boundTeam: boolean) => {
  let membershipReads = 0
  const prisma = {
    $transaction: async () => { throw new Error('Fixture uses read-only client only') },
    $queryRaw: async () => [],
    executor: { findFirst: async () => ({ activeConnectionEpoch: 1n, machinePublicKey: null, organizationId: orgId,
      pairingOwnerUserId: userId, pairingTeamId: teamId }) },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    user: { findUnique: async () => ({ uoaSub, tokenVersion: 0 }) },
    team: { findFirst: async () => ({ id: teamId, externalOrgId: boundTeam ? 'uoa-org' : null,
      externalTeamId: boundTeam ? 'uoa-team' : null }) },
    teamMember: { findFirst: async () => { membershipReads += 1; return { userId } } },
  } as unknown as PrismaClient
  return { prisma, reads: () => membershipReads }
}

test('a UOA subject in an unbound org is denied rather than relabelled as a local identity', async () => {
  const fixture = principalFixture('stable-uoa-subject', false)
  await assert.rejects(resolveExecutorPersonalPrincipal(fixture.prisma, {
    executorId, connectionEpoch: '1', serverOrigin: 'http://127.0.0.1:5454', config,
  }), /OWNER_UNAVAILABLE/u)
  assert.equal(fixture.reads(), 0)
})

test('a bound team never falls back to mirror membership, while genuinely unbound local membership works', async () => {
  const bound = principalFixture(null, true)
  const input = { executorId, connectionEpoch: '1', serverOrigin: 'http://127.0.0.1:5454', config }
  await assert.rejects(resolveExecutorPersonalPrincipal(bound.prisma, input), /OWNER_UNAVAILABLE/u)
  assert.equal(bound.reads(), 0)
  const unbound = principalFixture(null, false)
  const principal = await resolveExecutorPersonalPrincipal(unbound.prisma, input)
  assert.equal(principal.ownerSubject, `local:${userId}`)
  assert.equal(unbound.reads(), 2)
})

// 9 November: a Mac paired to a UOA-bound team stores the UOA team id, and the
// principal passed it on, so the plan never matched the agents' local team.
test('a UOA-bound computer names the local team, whichever team id its pairing stored', async () => {
  const uoaIdentity = { subject: 'uoa-subject', organizationId: 'uoa-org', teamId: 'uoa-team', tokenVersion: 3,
    assuranceCredentialId: '00000000-0000-4000-8000-000000000005' }
  const prisma = {
    $transaction: async () => { throw new Error('Fixture uses read-only client only') },
    $queryRaw: async () => [],
    executor: { findFirst: async () => ({ activeConnectionEpoch: 1n, machinePublicKey: null, organizationId: orgId,
      pairingOwnerUserId: userId, pairingTeamId: 'uoa-team', pairingUoaIdentity: uoaIdentity }) },
    organization: { findUnique: async () => ({ externalOrgId: 'uoa-org' }) },
    user: { findUnique: async () => ({ uoaSub: 'uoa-subject', tokenVersion: 0 }) },
    team: { findFirst: async () => ({ id: teamId, externalTeamId: 'uoa-team' }) },
  } as unknown as PrismaClient
  const humanAuthority = {
    prepare: async () => ({ decision: { status: 'allowed' }, receipt: {} }),
    consume: async () => ({ status: 'allowed' }),
  } as unknown as HumanAuthorityAdmission
  for (const mode of ['local', 'selfHosted', 'hosted'] as const) {
    const principal = await resolveExecutorPersonalPrincipal(prisma, {
      executorId, connectionEpoch: '1', serverOrigin: 'http://127.0.0.1:5454', config: { ...config, mode },
    }, { humanAuthority })
    assert.equal(principal.teamId, teamId)
    assert.equal(principal.ownerSubject, 'uoa-subject')
  }
})

test('hosted server mode does not block a computer-owned personal connection', async () => {
  const world = principalFixture(null, false)
  const principal = await resolveExecutorPersonalPrincipal(world.prisma, { executorId, connectionEpoch: '1',
    serverOrigin: 'https://api.nessie.example', config: { ...config, mode: 'hosted' } })
  assert.equal(principal.ownerSubject, `local:${userId}`)
  assert.equal(principal.teamId, teamId)
  assert.equal(world.reads(), 2)
})
