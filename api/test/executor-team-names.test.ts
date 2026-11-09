import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID, sign, type KeyObject } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import type { Executor } from '@prisma/client'
import { PrismaClient } from '@prisma/client'
import type { PinnedFetch } from '@nessie/runtime'
import {
  canonicalExecutorPayload, ExecutorDaemonTeamsResponseSchema, ExecutorPairingClaimSchema,
} from '@nessie/schemas'
import { rateLimitKeyHash } from '@nessie/db'
import { resolveGlobalRateLimitBucket } from '../src/routes/auth-rate-limit.js'
import { registerExecutorDaemonRoutes } from '../src/routes/executor-daemon-routes.js'
import { registerExecutorPairingCodeRoutes } from '../src/routes/executor-pairing-codes.js'
import type { RouteDeps } from '../src/routes/types.js'
import { executorPairingNames, resolveExecutorTeamNames } from '../src/services/executor-team-names.js'
import { canonicalizeIpIdentity } from '../src/services/rate-limit-identity.js'
import {
  lookupUoaPublicTeams, UoaPublicTeamLookupUnavailableError,
} from '../src/services/uoa-public-team-lookup.js'

const resolveHost = async () => ['93.184.216.34']
type Call = { url: string; headers: Record<string, string>; body: unknown }
const uoa = (teams: unknown[], status = 200) => {
  const calls: Call[] = []
  const fetchImpl: PinnedFetch = async (url, init) => {
    calls.push({
      url: url.toString(), headers: Object.fromEntries(new Headers(init.headers as HeadersInit).entries()),
      body: JSON.parse(String(init.body)),
    })
    return new Response(JSON.stringify({ teams }), { status, headers: { 'content-type': 'application/json' } })
  }
  return { calls, deps: { baseUrl: 'https://uoa.test', fetchImpl, resolveHost } }
}
const uoaTeam = (teamId: string, orgId = 'org-live', teamName = `Team ${teamId}`) => ({
  teamId, teamName, teamSlug: teamId, orgId, orgName: 'Live organisation', orgSlug: 'live',
})

test('the public lookup asks once, with no credential, and keeps only the IDs it asked for', async () => {
  const fake = uoa([uoaTeam('team-a'), uoaTeam('team-b'), uoaTeam('team-unasked')])
  const teams = await lookupUoaPublicTeams(['team-a', 'team-b', 'team-a', 'team-gone'], fake.deps)
  assert.deepEqual([...teams.keys()].sort(), ['team-a', 'team-b'])
  assert.equal(fake.calls.length, 1)
  assert.equal(fake.calls[0]!.url, 'https://uoa.test/public/teams/lookup')
  assert.deepEqual(fake.calls[0]!.body, { teamIds: ['team-a', 'team-b', 'team-gone'] })
  assert.equal(fake.calls[0]!.headers.authorization, undefined)
  assert.equal(fake.calls[0]!.headers['x-uoa-subject-assertion'], undefined)
  assert.equal((await lookupUoaPublicTeams([], fake.deps)).size, 0)
  assert.equal(fake.calls.length, 1, 'nothing to ask means no call')
})

test('an outage or a malformed answer is unavailable, never "no such team"', async () => {
  await assert.rejects(lookupUoaPublicTeams(['team-a'], uoa([], 503).deps), UoaPublicTeamLookupUnavailableError)
  await assert.rejects(lookupUoaPublicTeams(['team-a'], uoa([{ teamId: 'team-a' }]).deps),
    UoaPublicTeamLookupUnavailableError)
  await assert.rejects(lookupUoaPublicTeams(['team-a'], {
    baseUrl: 'https://uoa.test', resolveHost, fetchImpl: async () => { throw new Error('socket hang up') },
  }), UoaPublicTeamLookupUnavailableError)
})

const executor = (id: string, organizationId: string, pairingTeamId: string | null) => ({
  id, organizationId, pairingTeamId, pairingUoaIdentity: null,
}) as unknown as Executor
const fakePrisma = (organizations: Array<{ id: string; name: string | null; externalOrgId: string | null }>,
  teams: Array<{ id: string; name: string | null; organizationId: string }> = []) => ({
  organization: { findMany: async () => organizations },
  team: { findMany: async () => teams.map((team) => ({
    id: team.id, name: team.name, project: { organizationId: team.organizationId },
  })) },
}) as unknown as PrismaClient

test('UOA-bound names come from the public lookup for every computer at once, never a person', async () => {
  const fake = uoa([uoaTeam('team-a'), uoaTeam('team-b'), uoaTeam('team-foreign', 'org-other')])
  const prisma = fakePrisma([{ id: 'org-1', name: 'Stale copy', externalOrgId: 'org-live' }])
  const names = await resolveExecutorTeamNames(prisma, [
    executor('e-a', 'org-1', 'team-a'), executor('e-b', 'org-1', 'team-b'),
    executor('e-foreign', 'org-1', 'team-foreign'), executor('e-gone', 'org-1', 'team-gone'),
    executor('e-no-team', 'org-1', null),
  ], fake.deps)
  assert.equal(fake.calls.length, 1)
  assert.deepEqual(names.get('e-a'), {
    organization: { id: 'org-1', name: 'Live organisation' }, team: { id: 'team-a', name: 'Team team-a' },
  })
  assert.equal(names.get('e-b')?.team?.name, 'Team team-b')
  // Another organisation's team, a team UOA no longer knows and a team-less
  // pairing are not named; the stale local organisation name is never used.
  assert.deepEqual([...names.keys()].sort(), ['e-a', 'e-b'])
})

test('an install with no UOA answers its own names and makes no UOA call', async () => {
  const fake = uoa([])
  const teamId = randomUUID()
  const prisma = fakePrisma([{ id: 'org-local', name: 'Local organisation', externalOrgId: null }],
    [{ id: teamId, name: 'Design', organizationId: 'org-local' }])
  const names = await resolveExecutorTeamNames(prisma, [
    executor('e-team', 'org-local', teamId), executor('e-org', 'org-local', null),
  ], fake.deps)
  assert.equal(fake.calls.length, 0)
  assert.deepEqual(names.get('e-team'), {
    organization: { id: 'org-local', name: 'Local organisation' }, team: { id: teamId, name: 'Design' },
  })
  assert.deepEqual(names.get('e-org'), { organization: { id: 'org-local', name: 'Local organisation' }, team: null })
})

test('a pairing claim names a computer whose owner left no UOA identity, and refuses one it cannot name', async () => {
  const fake = uoa([uoaTeam('team-a')])
  const prisma = fakePrisma([{ id: 'org-1', name: null, externalOrgId: 'org-live' }])
  const names = await executorPairingNames(prisma, executor('e-a', 'org-1', 'team-a'), fake.deps)
  assert.equal(names.team?.name, 'Team team-a')
  await assert.rejects(executorPairingNames(prisma, executor('e-gone', 'org-1', 'team-gone'), fake.deps),
    (error: unknown) => (error as { code?: string }).code === 'SCOPE_ENTITLEMENT_DENIED')
})

test('the team-names route is priced like the other daemon session routes', () => {
  assert.equal(resolveGlobalRateLimitBucket({
    isPublic: true, method: 'POST', routePath: '/api/executor-daemon/teams',
  }), 'executorDaemonSessionIp')
})

const dbTest = process.env.DATABASE_URL ? test : test.skip
const machine = () => {
  const keys = generateKeyPairSync('ed25519')
  return { key: keys.privateKey, publicKey: keys.publicKey.export({ format: 'der', type: 'spki' })
    .subarray(-32).toString('base64url') }
}
const signed = (key: KeyObject, domain: string, payload: Record<string, string>) => ({
  ...payload, signature: sign(null, Buffer.from(canonicalExecutorPayload(domain, payload)), key).toString('base64url'),
})

dbTest('a computer reads its teams\' names in one signed batch; unverified entries are left out', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const ownerId = randomUUID()
  const machines = [machine(), machine(), machine(), machine()]
  const [design, sales] = [randomUUID(), randomUUID()]
  const ids = machines.map(() => randomUUID())
  const source = `2001:db8:7e:${Math.floor(Math.random() * 0xffff).toString(16)}::9`
  const app = Fastify({ logger: false })
  registerExecutorDaemonRoutes(app, { prisma } as unknown as RouteDeps)
  registerExecutorPairingCodeRoutes(app, { prisma, authSecret: 'team names test' } as unknown as RouteDeps)
  try {
    await prisma.organization.create({ data: { id: organizationId, name: 'Local organisation' } })
    await prisma.user.create({ data: { id: ownerId, email: `${ownerId}@example.test`, displayName: 'Owner' } })
    const project = await prisma.project.create({ data: { name: 'p', organizationId } })
    await prisma.team.createMany({ data: [
      { id: design, name: 'Design', projectId: project.id }, { id: sales, name: 'Sales', projectId: project.id },
    ] })
    await prisma.executor.createMany({ data: ids.map((id, index) => ({
      id, organizationId, pairingOwnerUserId: ownerId, pairingTeamId: index === 1 ? sales : design,
      label: `Computer ${index}`, scopeKind: 'private' as const,
      status: index === 3 ? 'revoked' as const : 'offline' as const,
      profiles: ['workspace_sandbox' as const], machinePublicKey: machines[index]!.publicKey,
    })) })
    const before = await prisma.executor.findMany({ where: { id: { in: ids } }, orderBy: { id: 'asc' } })
    const now = new Date().toISOString()
    const entry = (index: number, observedAt = now, key = machines[index]!.key) =>
      signed(key, 'nessie.executor.daemon.teams.v1', { executorId: ids[index]!, observedAt })
    const response = await app.inject({ method: 'POST', url: '/api/executor-daemon/teams', payload: { entries: [
      entry(0), entry(1),
      entry(2, now, machines[0]!.key),
      entry(3),
    ] } })
    assert.equal(response.statusCode, 200, response.body)
    const answer = ExecutorDaemonTeamsResponseSchema.parse(response.json().data)
    assert.deepEqual(answer.teams.sort((a, b) => a.teamName!.localeCompare(b.teamName!)), [
      { executorId: ids[0], organizationName: 'Local organisation', teamName: 'Design' },
      { executorId: ids[1], organizationName: 'Local organisation', teamName: 'Sales' },
    ])
    const stale = await app.inject({ method: 'POST', url: '/api/executor-daemon/teams', payload: { entries: [
      entry(0, new Date(Date.now() - 5 * 60_000).toISOString()),
      signed(machines[1]!.key, 'nessie.executor.pairing.connection.v1', { executorId: ids[1]!, observedAt: now }),
    ] } })
    assert.equal(stale.statusCode, 200, stale.body)
    assert.deepEqual(stale.json().data, { teams: [] })
    const duplicate = await app.inject({ method: 'POST', url: '/api/executor-daemon/teams',
      payload: { entries: [entry(0), entry(0)] } })
    assert.equal(duplicate.statusCode, 400)
    assert.deepEqual(await prisma.executor.findMany({ where: { id: { in: ids } }, orderBy: { id: 'asc' } }), before,
      'a names read writes nothing')

    // Older computers still read names from their connection claim, and no
    // person's session is involved there either.
    const connection = await app.inject({
      method: 'POST', url: '/api/executor-pairing/connection', remoteAddress: source,
      payload: signed(machines[1]!.key, 'nessie.executor.pairing.connection.v1', {
        executorId: ids[1]!, timestamp: now,
      }),
    })
    assert.equal(connection.statusCode, 200, connection.body)
    const claim = ExecutorPairingClaimSchema.parse(connection.json().data)
    assert.deepEqual([claim.organization.name, claim.team], ['Local organisation', { id: sales, name: 'Sales' }])
  } finally {
    await app.close()
    await prisma.executor.deleteMany({ where: { organizationId } })
    await prisma.team.deleteMany({ where: { id: { in: [design, sales] } } })
    await prisma.project.deleteMany({ where: { organizationId } })
    await prisma.rateLimitBucket.deleteMany({ where: {
      keyHash: rateLimitKeyHash('executor.pairing.machine', `ip:${canonicalizeIpIdentity(source)}`),
    } })
    await prisma.user.deleteMany({ where: { id: ownerId } })
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.$disconnect()
  }
})
