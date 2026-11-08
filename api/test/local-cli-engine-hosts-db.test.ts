import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import test, { type TestContext } from 'node:test'

import Fastify from 'fastify'
import { Prisma, PrismaClient } from '@prisma/client'
import { canonicalExecutorPayload, LOCAL_CLI_CONTEXT_TOKENS, LocalInferenceHostListSchema } from '@nessie/schemas'

import { registerLocalInferenceRoutes } from '../src/routes/local-inference.js'
import { registerLocalInferenceBindingRoutes } from '../src/routes/local-inference-binding-routes.js'
import { projectAgentLocalInferenceAvailability } from '../src/services/local-inference-availability.js'
import { listLocalInferenceModelOptions } from '../src/services/local-inference-model-options.js'
import { recordLocalInferenceHeartbeat } from '../src/services/local-inference-daemon-messages.js'
import type { RouteDeps } from '../src/routes/types.js'

/**
 * Claude Code and Codex on a paired computer (executor/docs/local-cli-engines.md):
 * the computer offers and withdraws each engine connection through a signed
 * route, the owner's picker names it "Claude Code on {computer}", Save plans
 * with the ordinary context budget, and availability says turned off, signed
 * out or paused on the computer rather than "offline". Real routes and a real
 * database.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

const DIGEST = 'd'.repeat(64)

const cliModel = (state: 'ready' | 'signed_out', name = 'cli:claude-code') => ({
  name, displayName: 'Claude Code', cliEngine: 'claude-code', cliEngineState: state,
  identitySource: 'owner_configuration', manifestDigest: DIGEST, capabilities: ['text', 'tools'],
  numCtxCap: null, remoteHost: null, remoteModel: null, sizeBytes: null, reportedAt: new Date().toISOString(),
})

const seed = async (t: TestContext) => {
  // A native install decides entitlement from the local membership row.
  const uoa = { config: process.env.UOA_CONFIG_URL, domain: process.env.UOA_DOMAIN }
  delete process.env.UOA_DOMAIN
  delete process.env.UOA_CONFIG_URL
  t.after(() => {
    if (uoa.config !== undefined) process.env.UOA_CONFIG_URL = uoa.config
    if (uoa.domain !== undefined) process.env.UOA_DOMAIN = uoa.domain
  })
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const ownerId = randomUUID()
  await prisma.organization.create({ data: { id: organizationId, name: `local-cli-${organizationId}` } })
  await prisma.user.create({ data: { displayName: 'Owner', email: `${ownerId}@test.local`, id: ownerId } })
  await prisma.organizationMember.create({ data: { organizationId, role: 'owner', userId: ownerId } })
  const project = await prisma.project.create({ data: { name: 'CLI anchor', organizationId } })
  const team = await prisma.team.create({ data: { name: 'CLI team', projectId: project.id } })
  const agent = await prisma.agent.create({ data: { name: 'Coder', organizationId, ownerUserId: ownerId,
    projectId: project.id, role: 'assistant', teamId: team.id, visibility: 'team' } })
  const keys = generateKeyPairSync('ed25519')
  const executor = await prisma.executor.create({ data: { organizationId, scopeKind: 'private',
    pairingOwnerUserId: ownerId, pairingTeamId: team.id, label: 'Mac mini', status: 'online', lastSeenAt: new Date(),
    activeConnectionEpoch: 1,
    machinePublicKey: keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64url') } })
  await prisma.scopedSetting.create({ data: { organizationId, scope: 'organization',
    key: 'inference.localAgents.enabled', value: true, updatedByUserId: ownerId } })
  const app = Fastify({ logger: false })
  const actor = { actor: { actorType: 'user', actorId: ownerId, roles: ['owner'] },
    tenant: { organizationId, teamId: team.id }, actionContext: { requestId: 'cli-test', teamId: team.id } }
  registerLocalInferenceRoutes(app, { prisma, config: { mode: 'local' },
    requireActorContext: () => actor, requireUserActor: () => true } as unknown as RouteDeps)
  const register = (input: { engine?: string; profileId?: string | null; available: boolean; epoch?: string;
    privateKey?: typeof keys.privateKey; reason?: 'switched_off' | 'signed_out' | 'not_installed' }) => {
    const payload = { available: input.available, connectionEpoch: input.epoch ?? '1', engine: input.engine
      ?? 'claude-code', executorId: executor.id, observedAt: new Date().toISOString(),
    profileId: input.profileId ?? null,
    // A withdrawal names its reason (executor/docs/local-cli-engines.md → "Register").
    ...(input.available ? {} : { reason: input.reason ?? 'switched_off' }) }
    const signature = sign(null, Buffer.from(canonicalExecutorPayload(
      'nessie.executor.daemon.local_inference.cli_host.v1', payload)), input.privateKey ?? keys.privateKey)
      .toString('base64url')
    return app.inject({ method: 'POST', url: '/api/local-inference/daemon/executor-cli-host',
      payload: { ...payload, signature } })
  }
  t.after(async () => {
    await app.close()
    await prisma.agent.update({ where: { id: agent.id }, data: { localInferenceBindingId: null } })
    await prisma.agentLocalInferenceBinding.deleteMany({ where: { organizationId } })
    const hosts = await prisma.localInferenceHost.findMany({ where: { organizationId }, select: { id: true } })
    await prisma.localInferenceHostSequence.deleteMany({ where: { hostId: { in: hosts.map(host => host.id) } } })
    await prisma.localInferenceHost.deleteMany({ where: { organizationId } })
    await prisma.localInferencePolicyVersion.deleteMany({ where: { organizationId } })
    await prisma.executor.deleteMany({ where: { organizationId } })
    await prisma.scopedSetting.deleteMany({ where: { organizationId } })
    await prisma.agent.deleteMany({ where: { organizationId } })
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: ownerId } })
    await prisma.$disconnect()
  })
  return { agent, app, executor, keys, organizationId, ownerId, prisma, register, team }
}

type Fixture = Awaited<ReturnType<typeof seed>>

/** Offer Claude Code, then report its one model as a fresh heartbeat would. */
const offered = async (f: Fixture, state: 'ready' | 'signed_out' = 'ready') => {
  const response = await f.register({ available: true })
  assert.equal(response.statusCode, 200, response.body)
  const hostId = response.json().data.hostId as string
  await f.prisma.localInferenceHost.update({ where: { id: hostId }, data: {
    inventory: [cliModel(state)] as Prisma.InputJsonValue, inventoryObservedAt: new Date(), lastSeenAt: new Date() } })
  return hostId
}

dbTest('a computer offers, withdraws and offers again one host per engine and account', async t => {
  const f = await seed(t)
  const first = await f.register({ available: true })
  assert.equal(first.statusCode, 200, first.body)
  const host = first.json().data as { hostId: string; connectionEpoch: string; organizationId: string }
  assert.equal(host.organizationId, f.organizationId)
  const row = await f.prisma.localInferenceHost.findUniqueOrThrow({ where: { id: host.hostId } })
  assert.deepEqual([row.role, row.cliEngine, row.cliProfileId, row.custodianUserId, row.transport, row.executorId],
    ['local_cli', 'claude-code', null, f.ownerId, 'executor', f.executor.id])
  assert.equal((await f.register({ available: true })).json().data.hostId, host.hostId, 'the same connection')
  const profileId = randomUUID()
  const added = await f.register({ available: true, profileId })
  assert.notEqual(added.json().data.hostId, host.hostId, 'an added account is its own host')
  const codex = await f.register({ available: true, engine: 'codex' })
  assert.notEqual(codex.json().data.hostId, host.hostId, 'Codex is its own host')

  const off = await f.register({ available: false })
  assert.deepEqual(off.json().data, { withdrawn: true })
  const withdrawn = await f.prisma.localInferenceHost.findUniqueOrThrow({ where: { id: host.hostId } })
  assert.ok(withdrawn.withdrawnAt, 'turned off on the computer')
  assert.equal(withdrawn.withdrawnReason, 'switched_off')
  assert.equal(withdrawn.connectionEpoch, row.connectionEpoch + 1, 'an open socket of the old epoch is refused')
  assert.deepEqual((await f.register({ available: false, profileId: randomUUID() })).json().data,
    { withdrawn: true }, 'an unknown host has nothing to withdraw')
  const challenge = await f.app.inject({ method: 'POST', url: '/api/local-inference/daemon/challenge',
    payload: { hostId: host.hostId } })
  assert.equal(challenge.statusCode, 404, 'a turned-off engine takes no new connection')

  const again = await f.register({ available: true })
  assert.equal(again.json().data.hostId, host.hostId)
  const reoffered = await f.prisma.localInferenceHost.findUniqueOrThrow({ where: { id: host.hostId } })
  assert.deepEqual([reoffered.withdrawnAt, reoffered.withdrawnReason], [null, null])

  // A withdrawal without its reason, or an offer with one, is not the contract.
  const unsigned = { available: false, connectionEpoch: '1', engine: 'claude-code', executorId: f.executor.id,
    observedAt: new Date().toISOString(), profileId: null, signature: 'a'.repeat(86) }
  const reasonless = await f.app.inject({ method: 'POST', url: '/api/local-inference/daemon/executor-cli-host',
    payload: unsigned })
  assert.equal(reasonless.statusCode, 400, reasonless.body)

  await f.prisma.localInferenceHost.update({ where: { id: host.hostId }, data: { revokedAt: new Date() } })
  const revoked = await f.register({ available: true })
  assert.deepEqual([revoked.statusCode, revoked.json().error.code], [409, 'LOCAL_HOST_REVOKED'])

  const forged = await f.register({ available: true, engine: 'codex', privateKey: generateKeyPairSync('ed25519').privateKey })
  assert.equal(forged.statusCode, 401, 'another key cannot offer an engine')
  const stale = await f.register({ available: true, engine: 'codex', epoch: '7' })
  assert.equal(stale.statusCode, 409, 'a fenced connection cannot offer an engine')
})

dbTest('the owner picks Claude Code on their computer, and Save plans with the ordinary budget', async t => {
  const f = await seed(t)
  const hostId = await offered(f)
  const options = () => listLocalInferenceModelOptions(f.prisma, { organizationId: f.organizationId,
    teamId: f.team.id, userId: f.ownerId })
  const [option] = await options()
  assert.ok(option, 'Claude Code is offered')
  assert.deepEqual([option.displayName, option.localComputerLabel, option.localCliEngine, option.provider,
    option.source, option.contextWindowTokens, option.selectionDisabled],
  ['Claude Code', 'Mac mini', 'claude-code', 'local/ollama', 'local', LOCAL_CLI_CONTEXT_TOKENS, undefined])
  assert.match(option.description ?? '', /Prompts go to Anthropic/)
  assert.equal(option.localContextSource, undefined, 'nobody is asked for a context window')

  const app = Fastify({ logger: false })
  registerLocalInferenceBindingRoutes(app, { prisma: f.prisma, requireUserActor: () => true,
    requireActorContext: () => ({ actor: { actorType: 'user', actorId: f.ownerId, roles: ['owner'] },
      tenant: { organizationId: f.organizationId, teamId: f.team.id },
      actionContext: { requestId: 'cli-prepare', teamId: f.team.id } }) } as never)
  t.after(() => app.close())
  const prepare = () => app.inject({ method: 'POST', url: `/api/agents/${f.agent.id}/local-inference/prepare`,
    payload: { hostId, manifestDigest: DIGEST, modelName: 'cli:claude-code' } })
  const prepared = await prepare()
  assert.equal(prepared.statusCode, 200, prepared.body)
  const binding = await f.prisma.agentLocalInferenceBinding.findUniqueOrThrow({
    where: { id: prepared.json().data.bindingId } })
  assert.equal(binding.numCtx, LOCAL_CLI_CONTEXT_TOKENS)

  await f.prisma.localInferenceHost.update({ where: { id: hostId }, data: {
    inventory: [cliModel('signed_out')] as Prisma.InputJsonValue } })
  const [signedOut] = await options()
  assert.equal(signedOut?.selectionDisabled, true, 'listed, greyed')
  assert.match(signedOut?.description ?? '', /signed out\. Run `claude` on that computer/)
  const refused = await prepare()
  assert.deepEqual([refused.statusCode, refused.json().error.code], [403, 'CLI_SIGNED_OUT'])

  await f.prisma.executor.update({ where: { id: f.executor.id }, data: { ownerPausedAt: new Date() } })
  assert.deepEqual(await options(), [], 'a computer paused there offers nothing')
  assert.equal((await prepare()).json().error.code, 'HOST_PAUSED')
  await f.prisma.executor.update({ where: { id: f.executor.id }, data: { ownerPausedAt: null } })
  await f.register({ available: false })
  assert.deepEqual(await options(), [], 'a turned-off engine is not offered')
})

dbTest('an agent on Claude Code says turned off, signed out or paused on the computer', async t => {
  const f = await seed(t)
  const hostId = await offered(f)
  const owner = await f.prisma.user.findUniqueOrThrow({ where: { id: f.ownerId } })
  const binding = await f.prisma.agentLocalInferenceBinding.create({ data: { organizationId: f.organizationId,
    agentId: f.agent.id, hostId, modelName: 'cli:claude-code', manifestDigest: DIGEST,
    numCtx: LOCAL_CLI_CONTEXT_TOKENS, policyVersion: 0, capabilitySnapshot: { capabilities: ['text', 'tools'] },
    agentEditRevision: f.agent.updatedAt, status: 'active', preparedEditorUserId: f.ownerId,
    preparedEditorTokenVersion: owner.tokenVersion } })
  await f.prisma.agent.update({ where: { id: f.agent.id }, data: { localInferenceBindingId: binding.id,
    model: 'cli:claude-code', provider: 'local/ollama' } })
  const read = () => projectAgentLocalInferenceAvailability(f.prisma, { agentId: f.agent.id,
    organizationId: f.organizationId, callerUserId: f.ownerId, selectedTeamId: f.team.id })
  const ready = await read()
  assert.deepEqual([ready.availability, ready.reason], ['online', 'ready'], JSON.stringify(ready))
  assert.deepEqual([ready.inference?.computerLabel, ready.inference?.modelName], ['Mac mini', 'cli:claude-code'])

  await f.prisma.localInferenceHost.update({ where: { id: hostId }, data: {
    inventory: [cliModel('signed_out')] as Prisma.InputJsonValue } })
  assert.deepEqual([(await read()).availability, (await read()).reason], ['offline', 'signed_out'])

  await f.prisma.executor.update({ where: { id: f.executor.id }, data: { ownerPausedAt: new Date() } })
  assert.equal((await read()).reason, 'paused')
  await f.prisma.executor.update({ where: { id: f.executor.id }, data: { ownerPausedAt: null } })

  await f.register({ available: false })
  assert.deepEqual([(await read()).availability, (await read()).reason], ['offline', 'turned_off'])
  await f.register({ available: false, reason: 'signed_out' })
  assert.equal((await read()).reason, 'signed_out', 'the latest withdrawal reason is the one shown')
  await f.register({ available: false, reason: 'not_installed' })
  assert.equal((await read()).reason, 'model_missing')
})

dbTest('the computer\'s Pause never sticks to a CLI host, and the owner\'s list shows it', async t => {
  const f = await seed(t)
  const hostId = await offered(f)
  const host = await f.prisma.localInferenceHost.findUniqueOrThrow({ where: { id: hostId } })
  const recorded = await recordLocalInferenceHeartbeat(f.prisma, {
    authorization: { executorConnectionEpoch: '1', host: host as never, machinePublicKey: 'unused' },
    heartbeat: { inventory: [cliModel('ready') as never], paused: true }, sequence: 1 })
  assert.equal(recorded, 'recorded')
  const after = await f.prisma.localInferenceHost.findUniqueOrThrow({ where: { id: hostId } })
  assert.equal(after.pausedAt, null, 'paused on the computer is read from the computer, not stored on the host')

  const response = await f.app.inject({ method: 'GET', url: '/api/local-inference/hosts' })
  assert.equal(response.statusCode, 200, response.body)
  const listed = LocalInferenceHostListSchema.parse(response.json().data).hosts.find(item => item.id === hostId)
  assert.deepEqual([listed?.role, listed?.models.map(model => model.name)], ['local_cli', ['cli:claude-code']])
  await f.register({ available: false })
  const again = LocalInferenceHostListSchema.parse((await f.app.inject({ method: 'GET',
    url: '/api/local-inference/hosts' })).json().data).hosts
  assert.equal(again.some(item => item.id === hostId), false, 'a turned-off engine leaves the list')
})
