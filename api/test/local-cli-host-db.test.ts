import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import test, { type TestContext } from 'node:test'

import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { LOCAL_INFERENCE_ENABLED_SETTING_KEY } from '@nessie/runtime'
import { canonicalExecutorPayload } from '@nessie/schemas'

import { registerLocalInferenceRoutes } from '../src/routes/local-inference.js'
import { LocalInferenceHostListViewSchema } from '../src/contracts/local-inference.js'
import {
  authorizeLocalInferenceDaemon, executorLocalInferenceDaemonStillAuthorized,
} from '../src/services/local-inference-daemon-auth.js'
import type { RouteDeps } from '../src/routes/types.js'

/**
 * Claude Code and Codex on a paired computer register through their own signed
 * route and then speak the unchanged host protocol
 * (executor docs/local-cli-engines.md §1; docs/standards/local-cli-engines.md).
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip
const ROUTE = '/api/local-inference/daemon/executor-cli-host'

export const seedCliWorld = async (t: TestContext) => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const otherOrganizationId = randomUUID()
  const ownerId = randomUUID()
  const teammateId = randomUUID()
  await prisma.organization.createMany({ data: [
    { id: organizationId, name: `local-cli-${organizationId}` },
    { id: otherOrganizationId, name: `local-cli-other-${otherOrganizationId}` },
  ] })
  await prisma.user.createMany({ data: [
    { displayName: 'Owner', email: `${ownerId}@test.local`, id: ownerId },
    { displayName: 'Teammate', email: `${teammateId}@test.local`, id: teammateId },
  ] })
  await prisma.organizationMember.createMany({ data: [
    { organizationId, role: 'member', userId: ownerId },
    { organizationId, role: 'member', userId: teammateId },
  ] })
  const project = await prisma.project.create({ data: { name: 'CLI anchor', organizationId } })
  const team = await prisma.team.create({ data: { name: 'CLI team', projectId: project.id } })
  const keys = generateKeyPairSync('ed25519')
  const executor = await prisma.executor.create({ data: { organizationId, scopeKind: 'private',
    pairingOwnerUserId: ownerId, pairingTeamId: team.id, label: 'Mac mini', status: 'online', lastSeenAt: new Date(),
    machinePublicKey: keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64url'),
    activeConnectionEpoch: 7 } })
  await prisma.scopedSetting.create({ data: { key: LOCAL_INFERENCE_ENABLED_SETTING_KEY, locked: false,
    organizationId, scope: 'organization', updatedByUserId: ownerId, value: true } })
  const app = Fastify({ logger: false })
  const actor = { userId: ownerId }
  registerLocalInferenceRoutes(app, { prisma, config: { mode: 'local' },
    requireActorContext: () => ({ actor: { actorType: 'user', actorId: actor.userId },
      tenant: { organizationId, teamId: team.id }, actionContext: {} }),
    requireUserActor: () => true,
  } as unknown as RouteDeps)
  t.after(async () => {
    await app.close()
    await prisma.agent.updateMany({ where: { organizationId }, data: { localInferenceBindingId: null } })
    await prisma.agentLocalInferenceBinding.deleteMany({ where: { organizationId } })
    await prisma.localInferenceHost.deleteMany({ where: { organizationId: { in: [organizationId, otherOrganizationId] } } })
    await prisma.localInferencePolicyVersion.deleteMany({ where: { organizationId } })
    await prisma.executorTeamAccess.deleteMany({ where: { executorId: executor.id } })
    await prisma.executor.deleteMany({ where: { organizationId } })
    await prisma.scopedSetting.deleteMany({ where: { organizationId } })
    await prisma.agent.deleteMany({ where: { organizationId } })
    await prisma.organization.deleteMany({ where: { id: { in: [organizationId, otherOrganizationId] } } })
    await prisma.user.deleteMany({ where: { id: { in: [ownerId, teammateId] } } })
    await prisma.$disconnect()
  })
  /** What the installed computer sends (executor src/local-cli-engine-host.ts). */
  const register = (input: { engine?: 'codex' | 'claude-code'; profileId?: string | null
    available?: boolean; reason?: string; epoch?: string; observedAt?: string; tamper?: boolean }) => {
    const payload = { available: input.available ?? true, connectionEpoch: input.epoch ?? '7',
      engine: input.engine ?? 'codex', executorId: executor.id,
      observedAt: input.observedAt ?? new Date().toISOString(), profileId: input.profileId ?? null,
      ...(input.reason ? { reason: input.reason } : {}) }
    const signature = sign(null, Buffer.from(canonicalExecutorPayload(
      'nessie.executor.daemon.local_inference.cli_host.v1', input.tamper ? { ...payload, engine: 'claude-code' } : payload)),
    keys.privateKey).toString('base64url')
    return app.inject({ method: 'POST', url: ROUTE, payload: { ...payload, signature } })
  }
  return { actor, app, executor, organizationId, otherOrganizationId, ownerId, prisma, project, register, team,
    teammateId }
}

const DIGEST = 'd'.repeat(64)
/** The one model a Codex host heartbeats (executor docs/local-cli-engines.md §2). */
export const codexModel = (state: 'ready' | 'signed_out' = 'ready') => ({
  name: 'cli:codex', displayName: 'Codex', cliEngine: 'codex', cliEngineState: state,
  identitySource: 'owner_configuration', manifestDigest: DIGEST, capabilities: ['text', 'tools'],
  numCtxCap: null, remoteHost: null, remoteModel: null, sizeBytes: null, reportedAt: new Date().toISOString(),
})

dbTest('the computer offers, re-offers and withdraws an engine, and Nessie keeps one host for it', async t => {
  const w = await seedCliWorld(t)
  const offered = await w.register({})
  assert.equal(offered.statusCode, 200, offered.body)
  const host = offered.json().data as { connectionEpoch: string; hostId: string; organizationId: string }
  assert.deepEqual(Object.keys(host).sort(), ['connectionEpoch', 'hostId', 'organizationId'])
  assert.equal(host.organizationId, w.organizationId)
  const row = await w.prisma.localInferenceHost.findUniqueOrThrow({ where: { id: host.hostId } })
  assert.deepEqual([row.role, row.cliEngine, row.cliProfileId, row.custodianUserId, row.transport, row.publicKey],
    ['local_cli', 'codex', null, w.ownerId, 'executor', null])

  const again = await w.register({})
  assert.deepEqual(again.json().data, host, 'a re-offer is the same host and epoch')

  // Another engine, and another account of the same engine, are hosts of their own.
  const claude = (await w.register({ engine: 'claude-code' })).json().data.hostId
  const account = randomUUID()
  const added = (await w.register({ profileId: account })).json().data.hostId
  assert.equal(new Set([host.hostId, claude, added]).size, 3)

  for (const reason of ['switched_off', 'signed_out', 'not_installed'] as const) {
    const withdrawn = await w.register({ available: false, reason })
    assert.equal(withdrawn.statusCode, 200, withdrawn.body)
    assert.deepEqual(withdrawn.json().data, { withdrawn: true })
    const after = await w.prisma.localInferenceHost.findUniqueOrThrow({ where: { id: host.hostId } })
    assert.equal(after.cliWithdrawnReason, reason)
    assert.notEqual(after.cliWithdrawnAt, null)
    // Only the first withdrawal advances the epoch; repeating it keeps the old socket refused.
    assert.equal(after.connectionEpoch, row.connectionEpoch + 1)
    assert.equal(after.lastSeenAt, null)
  }
  const back = await w.register({})
  assert.equal(back.statusCode, 200, back.body)
  assert.deepEqual(back.json().data, { ...host, connectionEpoch: String(row.connectionEpoch + 1) })
  const cleared = await w.prisma.localInferenceHost.findUniqueOrThrow({ where: { id: host.hostId } })
  assert.deepEqual([cleared.cliWithdrawnReason, cleared.cliWithdrawnAt], [null, null])

  // Withdrawing an engine Nessie never had answers the same and creates nothing.
  const unknown = await w.register({ available: false, reason: 'not_installed', profileId: randomUUID() })
  assert.deepEqual(unknown.json().data, { withdrawn: true })
  assert.equal(await w.prisma.localInferenceHost.count({ where: { executorId: w.executor.id } }), 3)
})

dbTest('a revoked or drifted engine stays unavailable, and a bad proof is refused, never answered 404', async t => {
  const w = await seedCliWorld(t)
  const hostId = (await w.register({})).json().data.hostId as string
  const reasonless = await w.register({ available: false })
  assert.equal(reasonless.statusCode, 400, 'a withdrawal names its reason')

  const forged = await w.register({ tamper: true })
  assert.equal(forged.statusCode, 401, forged.body)
  const stale = await w.register({ epoch: '6' })
  assert.equal(stale.statusCode, 409, stale.body)
  const old = await w.register({ observedAt: new Date(Date.now() - 60 * 60_000).toISOString() })
  assert.equal(old.statusCode, 409, old.body)

  await w.prisma.localInferenceHost.update({ where: { id: hostId }, data: { revokedAt: new Date() } })
  const revoked = await w.register({})
  assert.equal(revoked.statusCode, 409, revoked.body)
  assert.equal(revoked.json().error.code, 'LOCAL_HOST_UNAVAILABLE')
  assert.deepEqual((await w.register({ available: false, reason: 'switched_off' })).json().data, { withdrawn: true })
  const still = await w.prisma.localInferenceHost.findUniqueOrThrow({ where: { id: hostId } })
  assert.notEqual(still.revokedAt, null)
  assert.equal(still.cliWithdrawnReason, null, 'a revoked host is not touched by a withdrawal')

  // A host record in another organisation is never reached through this executor.
  await w.prisma.localInferenceHost.update({ where: { id: hostId },
    data: { revokedAt: null, organizationId: w.otherOrganizationId } })
  const foreign = await w.register({})
  assert.equal(foreign.statusCode, 409, foreign.body)
  await w.prisma.localInferenceHost.update({ where: { id: hostId },
    data: { organizationId: w.organizationId, custodianUserId: w.teammateId } })
  assert.equal((await w.register({})).statusCode, 409, 'custody cannot drift to another person')
})

dbTest('a CLI host authenticates with its executor key until it is withdrawn', async t => {
  const w = await seedCliWorld(t)
  const host = (await w.register({})).json().data as { connectionEpoch: string; hostId: string }
  const envelope = { hostId: host.hostId, organizationId: w.organizationId, connectionEpoch: host.connectionEpoch,
    executorConnectionEpoch: '7' }
  const authorized = await authorizeLocalInferenceDaemon(w.prisma, envelope)
  assert.ok(authorized, 'a local_cli host is a host')
  assert.equal(authorized.executorConnectionEpoch, '7')
  assert.equal(await authorizeLocalInferenceDaemon(w.prisma, { ...envelope, executorConnectionEpoch: '6' }), null)
  assert.equal(await w.prisma.$transaction(tx => executorLocalInferenceDaemonStillAuthorized(tx, authorized)), true)

  await w.register({ available: false, reason: 'signed_out' })
  // The socket opened before the withdrawal takes no more work; its receipts still settle.
  assert.equal(await w.prisma.$transaction(tx => executorLocalInferenceDaemonStillAuthorized(tx, authorized)), false)
  assert.equal(await w.prisma.$transaction(tx =>
    executorLocalInferenceDaemonStillAuthorized(tx, authorized, 'result')), true)
  const next = String(Number(host.connectionEpoch) + 1)
  assert.equal(await authorizeLocalInferenceDaemon(w.prisma, { ...envelope, connectionEpoch: next }), null,
    'a withdrawn engine opens no socket')
  await w.register({})
  assert.ok(await authorizeLocalInferenceDaemon(w.prisma, { ...envelope, connectionEpoch: next }))
})

dbTest('the owner\'s host list names the engine and why it is not offered', async t => {
  const w = await seedCliWorld(t)
  const hostId = (await w.register({})).json().data.hostId as string
  await w.prisma.localInferenceHost.update({ where: { id: hostId },
    data: { inventory: [codexModel()], inventoryObservedAt: new Date(), lastSeenAt: new Date() } })
  const list = async () => {
    const response = await w.app.inject({ method: 'GET', url: '/api/local-inference/hosts' })
    assert.equal(response.statusCode, 200, response.body)
    return LocalInferenceHostListViewSchema.parse(response.json().data).hosts
  }
  const [online] = await list()
  assert.equal(online?.role, 'local_cli')
  assert.deepEqual(online?.cli, { engine: 'codex', profileId: null, withdrawnReason: null })
  assert.deepEqual(online?.models.map(model => [model.name, model.cliEngineState]), [['cli:codex', 'ready']])
  assert.equal(online?.availability, 'online')

  await w.register({ available: false, reason: 'switched_off' })
  const [off] = await list()
  assert.equal(off?.cli?.withdrawnReason, 'switched_off')
  assert.equal(off?.availability, 'offline')

  w.actor.userId = w.teammateId
  assert.deepEqual(await list(), [], 'a host is listed to its owner only')
})
