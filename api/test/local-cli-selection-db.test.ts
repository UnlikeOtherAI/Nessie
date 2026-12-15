import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'

import { AgentModelOptionSchema } from '@nessie/schemas'
import { localInferenceTeamShareAllows, teamCodexProfile, updateAgentRecord } from '@nessie/team-admin'

import { listLocalInferenceModelOptions } from '../src/services/local-inference-model-options.js'
import { enterModelContext, LocalModelContextError } from '../src/services/local-inference-model-context.js'
import { codexModel, DIGEST, seedCliWorld } from './local-cli-host.fixture.js'

/** A personal CLI session stays private regardless of the computer's ACL. */
const dbTest = process.env.DATABASE_URL ? test : test.skip

test('only a ready named Codex API profile can advertise consent for its exact digest', () => {
  const cliProfileId = randomUUID()
  const cliTeamGrant = randomUUID()
  const model = { ...codexModel(), name: 'cli:codex:' + cliProfileId, cliTeamGrant }
  const host = { cliEngine: 'codex', cliProfileId, executorId: randomUUID(), inventory: [model] }
  const selection = { modelName: model.name, manifestDigest: DIGEST }
  assert.equal(teamCodexProfile(host, selection), cliTeamGrant)
  assert.equal(teamCodexProfile({ ...host, cliProfileId: null }, selection), null)
  assert.equal(teamCodexProfile({ ...host, cliEngine: 'claude-code' }, selection), null)
  assert.equal(teamCodexProfile({ ...host, inventory: [{ ...model, cliTeamGrant: undefined }] }, selection), null)
  assert.equal(teamCodexProfile({ ...host, inventory: [{ ...model, cliEngineState: 'signed_out' }] }, selection), null)
  assert.equal(teamCodexProfile(host, { ...selection, manifestDigest: 'a'.repeat(64) }), null)
  assert.equal(teamCodexProfile(host, { ...selection, modelName: 'cli:codex' }), null)
})

const withCodex = async (t: TestContext) => {
  // A native install decides entitlement from the local membership row.
  const uoa = { config: process.env.UOA_CONFIG_URL, domain: process.env.UOA_DOMAIN }
  delete process.env.UOA_DOMAIN
  delete process.env.UOA_CONFIG_URL
  t.after(() => {
    if (uoa.domain !== undefined) process.env.UOA_DOMAIN = uoa.domain
    if (uoa.config !== undefined) process.env.UOA_CONFIG_URL = uoa.config
  })
  const w = await seedCliWorld(t)
  const hostId = (await w.register({})).json().data.hostId as string
  const heartbeat = (model = codexModel()) => w.prisma.localInferenceHost.update({ where: { id: hostId },
    data: { inventory: [model], inventoryObservedAt: new Date(), lastSeenAt: new Date() } })
  await heartbeat()
  await w.prisma.teamMember.createMany({ data: [
    { teamId: w.team.id, userId: w.ownerId }, { teamId: w.team.id, userId: w.teammateId }] })
  const options = (userId = w.ownerId) => listLocalInferenceModelOptions(w.prisma, {
    organizationId: w.organizationId, teamId: w.team.id, userId })
  return { ...w, heartbeat, hostId, options }
}

dbTest('the owner is offered "Codex on {computer}" with the ordinary budget, and nobody else is', async t => {
  const w = await withCodex(t)
  const [option, ...rest] = await w.options()
  assert.equal(rest.length, 0)
  const parsed = AgentModelOptionSchema.parse(option)
  assert.deepEqual([parsed.source, parsed.provider, parsed.model, parsed.localCliEngine, parsed.localComputerLabel],
    ['local', 'local/ollama', 'cli:codex', 'codex', 'Mac mini'])
  assert.equal(parsed.localInferenceHostId, w.hostId)
  assert.equal(parsed.contextWindowTokens, 100_000, 'the CLI reports no window; the owner is never asked')
  assert.equal(parsed.localContextSource, undefined)
  assert.deepEqual(await w.options(w.teammateId), [], 'a teammate is never offered the owner\'s computer')

  await assert.rejects(enterModelContext(w.prisma, { organizationId: w.organizationId, custodianUserId: w.ownerId,
    hostId: w.hostId, modelName: 'cli:codex', contextTokens: 8192 }),
  (error: unknown) => error instanceof LocalModelContextError && error.code === 'CONTEXT_REPORTED')

  await w.heartbeat(codexModel('signed_out'))
  assert.deepEqual(await w.options(), [], 'a signed-out engine is not offered')
  await w.heartbeat()
  await w.register({ available: false, reason: 'switched_off' })
  await w.heartbeat()
  assert.deepEqual(await w.options(), [], 'an engine turned off on the computer is not offered')
})

dbTest('only the computer\'s owner pins Codex to an agent; the binding takes the ordinary budget', async t => {
  const w = await withCodex(t)
  const agentOf = (ownerUserId: string) => w.prisma.agent.create({ data: { name: `Helper ${randomUUID()}`,
    organizationId: w.organizationId, ownerUserId, projectId: w.project.id, role: 'assistant',
    teamId: w.team.id, visibility: 'private' } })
  const mine = await agentOf(w.ownerId)
  const theirs = await agentOf(w.teammateId)
  const prepare = (agentId: string) => w.app.inject({ method: 'POST',
    url: `/api/v1/inference/agents/${agentId}/local-inference/prepare`,
    payload: { hostId: w.hostId, manifestDigest: DIGEST, modelName: 'cli:codex' } })

  const prepared = await prepare(mine.id)
  assert.equal(prepared.statusCode, 200, prepared.body)
  const binding = await w.prisma.agentLocalInferenceBinding.findUniqueOrThrow({
    where: { id: prepared.json().data.bindingId } })
  assert.equal(binding.numCtx, 100_000)
  assert.equal((binding.capabilitySnapshot as { cliEngine?: string }).cliEngine, 'codex')
  assert.equal((binding.capabilitySnapshot as { maxOutputTokens?: number }).maxOutputTokens, undefined)

  w.actor.userId = w.teammateId
  const borrowed = await prepare(theirs.id)
  assert.equal(borrowed.statusCode, 403, borrowed.body)
  assert.equal(borrowed.json().error.code, 'OWNER_CUSTODIAN_MISMATCH')

  w.actor.userId = w.ownerId
  await w.heartbeat(codexModel('signed_out'))
  const signedOut = await prepare(mine.id)
  assert.equal(signedOut.json().error?.code, 'MODEL_NOT_LOCAL', signedOut.body)
  await w.heartbeat()
  await w.register({ available: false, reason: 'not_installed' })
  await w.heartbeat()
  assert.equal((await prepare(mine.id)).json().error?.code, 'MODEL_NOT_LOCAL')
})

dbTest('sharing a computer never offers its personal Codex to a team agent', async t => {
  const w = await withCodex(t)
  const agent = await w.prisma.agent.create({ data: { name: 'Helper', organizationId: w.organizationId,
    ownerUserId: w.ownerId, projectId: w.project.id, role: 'assistant', teamId: w.team.id, visibility: 'team' } })
  await w.prisma.executorTeamAccess.create({ data: { executorId: w.executor.id, teamId: w.team.id, everyone: true } })
  const result = await w.app.inject({ method: 'POST',
    url: `/api/v1/inference/agents/${agent.id}/local-inference/prepare`,
    payload: { hostId: w.hostId, manifestDigest: DIGEST, modelName: 'cli:codex' } })
  assert.equal(result.json().error?.code, 'POLICY_DENIED', result.body)
  assert.equal(await localInferenceTeamShareAllows(w.prisma, { agentId: agent.id, hostId: w.hostId,
    organizationId: w.organizationId, teamId: w.team.id }), false)
})

dbTest('promotion invalidates a private connection and pending choices in the same write', async t => {
  const w = await withCodex(t)
  const agent = await w.prisma.agent.create({ data: { name: 'Private', organizationId: w.organizationId,
    ownerUserId: w.ownerId, projectId: w.project.id, role: 'assistant', teamId: w.team.id, visibility: 'private',
    provider: 'local/ollama', model: 'cli:codex' } })
  const rows = await Promise.all((['pending', 'active'] as const).map(status =>
    w.prisma.agentLocalInferenceBinding.create({ data: { organizationId: w.organizationId,
      agentId: agent.id, hostId: w.hostId, modelName: 'cli:codex', manifestDigest: DIGEST, numCtx: 100_000,
      policyVersion: 0, capabilitySnapshot: { cliEngine: 'codex' }, agentEditRevision: agent.updatedAt,
      status, preparedEditorUserId: w.ownerId } })))
  const data = { localInferenceBindingId: rows[1]!.id }
  await w.prisma.agent.update({ where: { id: agent.id }, data })
  const promoted = await w.prisma.agent.update({ where: { id: agent.id }, data: { visibility: 'team' } })
  assert.equal(promoted.localInferenceBindingId, null)
  assert.equal(promoted.model, null)
  assert.equal(promoted.provider, 'local/ollama')
  assert.notEqual(promoted.modelFundingVersion, agent.modelFundingVersion)
  assert.equal(await w.prisma.agentLocalInferenceBinding.count({ where: { agentId: agent.id, status: 'revoked' } }), 2)
  await assert.rejects(w.prisma.agent.update({ where: { id: agent.id }, data }))
})

dbTest('a private computer can serve exactly one approved binding without sharing computer access', async t => {
  const w = await withCodex(t)
  const profile = randomUUID()
  const cliTeamGrant = randomUUID()
  const uoaTeamGrant = randomUUID()
  const model = { ...codexModel(), name: 'cli:codex:' + profile, cliTeamGrant }
  await w.prisma.team.update({ where: { id: w.team.id }, data: { externalTeamId: randomUUID() } })
  await w.prisma.localInferenceHost.update({ where: { id: w.hostId },
    data: { cliProfileId: profile, inventory: [model] } })
  const agent = await w.prisma.agent.create({ data: { name: 'Team', organizationId: w.organizationId,
    ownerUserId: w.ownerId, projectId: w.project.id, role: 'assistant', teamId: w.team.id, visibility: 'team',
    provider: 'local/ollama', model: model.name } })
  const binding = await w.prisma.agentLocalInferenceBinding.create({ data: { organizationId: w.organizationId,
    agentId: agent.id, hostId: w.hostId, modelName: model.name, manifestDigest: DIGEST, numCtx: 100_000,
    policyVersion: 0, capabilitySnapshot: { cliTeamGrant, uoaTeamGrant }, agentEditRevision: agent.updatedAt,
    status: 'active', preparedEditorUserId: w.ownerId } })
  await w.prisma.agent.update({ where: { id: agent.id }, data: { localInferenceBindingId: binding.id } })
  const allows = (preparedApproval: string | null, bindingId = binding.id) =>
    localInferenceTeamShareAllows(w.prisma, { agentId: agent.id, hostId: w.hostId, bindingId, preparedApproval,
      organizationId: w.organizationId, teamId: w.team.id })
  assert.equal(await allows(uoaTeamGrant), true)
  assert.equal(await allows(null), false)
  assert.equal(await allows(randomUUID()), false)
  assert.equal(await allows(uoaTeamGrant, randomUUID()), false)
  const rotated = { ...model, cliTeamGrant: randomUUID() }
  await w.heartbeat(rotated)
  assert.equal(await allows(uoaTeamGrant), false)
  await w.heartbeat(model)
  // The editor can remove the connection without knowing a host id or possessing its credentials.
  const editor = { organizationId: w.organizationId, userId: w.teammateId, teamId: w.team.id }
  const change = (localInferenceBindingId: string | null) =>
    updateAgentRecord(w.prisma, agent.id, editor, { organizationId: w.organizationId, localInferenceBindingId })
  await w.prisma.team.update({ where: { id: w.team.id }, data: { externalTeamId: null } })
  await assert.rejects(change(null), { code: 'AGENT_EDIT_OWNER_ONLY' })
  await w.prisma.organizationMember.updateMany({ where: { organizationId: w.organizationId,
    userId: w.teammateId }, data: { role: 'admin' } })
  const removed = await change(null)
  assert.ok(removed)
  assert.equal(removed.localInferenceBindingId, undefined)
  assert.equal((await w.prisma.agentLocalInferenceBinding.findUniqueOrThrow({
    where: { id: binding.id } })).status, 'revoked')
  await assert.rejects(change(binding.id), { code: 'AGENT_LOCAL_BINDING_CONFLICT' })
})
