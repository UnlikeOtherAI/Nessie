import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'

import { PrismaClient } from '@prisma/client'
import type { ObservedLocalModel } from '@nessie/schemas'

import { followRunningLocalModels } from '../src/services/local-inference-binding-reconfiguration.js'

/**
 * A saved local-model choice uses whatever its computer runs
 * (docs/standards/local-ollama-agents.md → "Selection and Save"). Real database.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

const STRATA = 'qwen3.8-flash-next-gsq-rco-iq3_s'
const OLLAMA = 'qwen3:8b'
const SAVED = 'a'.repeat(64)
const CURRENT = 'b'.repeat(64)
const strataSnapshot = { identitySource: 'owner_configuration', modelRevision: 'ed59f920-IQ3_S',
  capabilities: ['text', 'tools', 'thinking'], maxOutputTokens: 8192, reportedAt: '2026-11-03T12:46:46.383Z' }
const ollamaSnapshot = { capabilities: ['text', 'tools', 'thinking'], reportedAt: '2026-11-03T12:46:46.383Z' }

const strata = (overrides: Partial<ObservedLocalModel> = {}): ObservedLocalModel => ({
  name: STRATA, manifestDigest: CURRENT, identitySource: 'owner_configuration', modelRevision: 'ed59f920-IQ3_S',
  capabilities: ['text', 'tools', 'thinking', 'vision'], numCtxCap: 262_144, maxOutputTokens: 8192,
  remoteHost: null, remoteModel: null, reportedAt: new Date().toISOString(), sizeBytes: null, ...overrides,
})
const ollama = (overrides: Partial<ObservedLocalModel> = {}): ObservedLocalModel => ({
  name: OLLAMA, manifestDigest: CURRENT, capabilities: ['text', 'tools', 'thinking'], numCtxCap: 40_960,
  remoteHost: null, remoteModel: null, reportedAt: new Date().toISOString(), sizeBytes: 5_000_000_000, ...overrides,
})

type Choice = { modelName: string; snapshot: Record<string, unknown>; numCtx: number }

const seed = async (t: TestContext, choice: Choice) => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID(), ownerId = randomUUID()
  await prisma.organization.create({ data: { id: organizationId, name: `local-follow-${organizationId}` } })
  await prisma.user.create({ data: { id: ownerId, displayName: 'Computer owner', email: `${ownerId}@test.local` } })
  await prisma.organizationMember.create({ data: { organizationId, role: 'member', userId: ownerId } })
  const project = await prisma.project.create({ data: { name: 'Local anchor', organizationId } })
  const team = await prisma.team.create({ data: { name: 'Local team', projectId: project.id } })
  const agent = await prisma.agent.create({ data: { name: 'Maxis Research', organizationId, ownerUserId: ownerId,
    projectId: project.id, role: 'assistant', teamId: team.id, provider: 'local/ollama', model: choice.modelName } })
  const host = await prisma.localInferenceHost.create({ data: { custodianUserId: ownerId,
    displayLabel: 'Owner computer', organizationId, transport: 'desktop',
    publicKey: `public-key-${organizationId}`, publicKeyFingerprint: `fingerprint-${organizationId}` } })
  const binding = await prisma.agentLocalInferenceBinding.create({ data: { organizationId, agentId: agent.id,
    hostId: host.id, modelName: choice.modelName, manifestDigest: SAVED, capabilitySnapshot: choice.snapshot,
    numCtx: choice.numCtx, agentEditRevision: agent.updatedAt, policyVersion: 0, preparedEditorUserId: ownerId,
    status: 'active' } })
  await prisma.agent.update({ where: { id: agent.id }, data: { localInferenceBindingId: binding.id } })
  t.after(async () => {
    await prisma.agent.updateMany({ where: { organizationId }, data: { localInferenceBindingId: null } })
    await prisma.agentLocalInferenceBinding.deleteMany({ where: { organizationId } })
    await prisma.localInferenceHost.deleteMany({ where: { organizationId } })
    await prisma.agent.deleteMany({ where: { organizationId } })
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: ownerId } })
    await prisma.$disconnect()
  })
  return {
    follow: (inventory: ObservedLocalModel[]) => prisma.$transaction(tx =>
      followRunningLocalModels(tx, { hostId: host.id, inventory })),
    read: () => prisma.agentLocalInferenceBinding.findUniqueOrThrow({ where: { id: binding.id } }),
    agentModel: async () => (await prisma.agent.findUniqueOrThrow({ where: { id: agent.id } })).model,
    enter: async (modelName: string, contextTokens: number) => {
      const current = await prisma.localInferenceHost.findUniqueOrThrow({ where: { id: host.id }, select: { modelContexts: true } })
      const map = (current.modelContexts && typeof current.modelContexts === 'object' && !Array.isArray(current.modelContexts))
        ? { ...(current.modelContexts as Record<string, unknown>) }
        : {}
      map[modelName] = { contextTokens, setByUserId: ownerId, updatedAt: new Date().toISOString() }
      return prisma.localInferenceHost.update({ where: { id: host.id }, data: { modelContexts: map } })
    },
  }
}

dbTest('Strata with vision turned on is used with images and its full context', async t => {
  const f = await seed(t, { modelName: STRATA, snapshot: strataSnapshot, numCtx: 32_768 })
  assert.equal(await f.follow([strata()]), 1)
  const followed = await f.read()
  assert.deepEqual([followed.manifestDigest, followed.revision, followed.status], [CURRENT, 2, 'active'])
  assert.deepEqual((followed.capabilitySnapshot as { capabilities: string[] }).capabilities,
    ['text', 'tools', 'thinking', 'vision'])
  assert.equal(followed.numCtx, 262_144)
  assert.equal(await f.follow([strata()]), 0, 'every later heartbeat leaves an unchanged model alone')
  assert.equal((await f.read()).revision, 2)
})

dbTest('newer Ollama weights are used with the full context the model reports', async t => {
  const f = await seed(t, { modelName: OLLAMA, snapshot: ollamaSnapshot, numCtx: 8192 })
  assert.equal(await f.follow([ollama()]), 1)
  const followed = await f.read()
  assert.deepEqual([followed.manifestDigest, followed.numCtx], [CURRENT, 40_960])
  assert.equal(await f.follow([ollama()]), 0)
})

dbTest('a model without tools is still used, reported without tools', async t => {
  const f = await seed(t, { modelName: OLLAMA, snapshot: ollamaSnapshot, numCtx: 8192 })
  assert.equal(await f.follow([ollama({ capabilities: ['text'] })]), 1)
  assert.deepEqual((await f.read()).capabilitySnapshot, { capabilities: ['text'], reportedAt: ollamaSnapshot.reportedAt })
})

dbTest('a changed Strata revision and output ceiling are mirrored', async t => {
  const f = await seed(t, { modelName: STRATA, snapshot: strataSnapshot, numCtx: 32_768 })
  assert.equal(await f.follow([strata({ modelRevision: 'next-IQ3_S', maxOutputTokens: 16_384 })]), 1)
  const snapshot = (await f.read()).capabilitySnapshot as Record<string, unknown>
  assert.deepEqual([snapshot.modelRevision, snapshot.maxOutputTokens], ['next-IQ3_S', 16_384])
})

dbTest('a limit or revision the server no longer reports is dropped, not kept from the old one', async t => {
  const f = await seed(t, { modelName: STRATA, snapshot: strataSnapshot, numCtx: 262_144 })
  assert.equal(await f.follow([strata({ modelRevision: undefined, maxOutputTokens: undefined })]), 1)
  const snapshot = (await f.read()).capabilitySnapshot as Record<string, unknown>
  assert.equal(snapshot.maxOutputTokens, undefined)
  assert.equal(snapshot.modelRevision, undefined)
  assert.equal(snapshot.identitySource, 'owner_configuration')
  assert.equal(await f.follow([strata({ modelRevision: undefined, maxOutputTokens: undefined })]), 0)
})

dbTest('when the saved name is gone, the one model the computer runs is used and named', async t => {
  const f = await seed(t, { modelName: STRATA, snapshot: strataSnapshot, numCtx: 32_768 })
  assert.equal(await f.follow([strata({ name: 'qwen3.9-next' })]), 1)
  const followed = await f.read()
  assert.deepEqual([followed.modelName, followed.manifestDigest], ['qwen3.9-next', CURRENT])
  assert.equal(await f.agentModel(), 'qwen3.9-next')
})

dbTest('several other models, a remote model or one without text never replace the saved model', async t => {
  const f = await seed(t, { modelName: STRATA, snapshot: strataSnapshot, numCtx: 32_768 })
  assert.equal(await f.follow([ollama(), ollama({ name: 'gemma3:12b' })]), 0, 'two candidates: no guess')
  assert.equal(await f.follow([strata({ remoteHost: 'https://ollama.com' })]), 0, 'served remotely')
  assert.equal(await f.follow([strata({ name: 'embed-only', capabilities: ['json_schema'] })]), 0, 'no text')
  const unchanged = await f.read()
  assert.deepEqual([unchanged.modelName, unchanged.manifestDigest, unchanged.revision], [STRATA, SAVED, 1])
})

dbTest('a model reporting no context uses the one its owner entered; a report always wins', async t => {
  const f = await seed(t, { modelName: OLLAMA, snapshot: ollamaSnapshot, numCtx: 8192 })
  assert.equal(await f.follow([ollama({ numCtxCap: null })]), 1, 'new weights, context unknown')
  assert.equal((await f.read()).numCtx, 8192, 'nothing known: the binding keeps what it had')
  await f.enter(OLLAMA, 32_768)
  assert.equal(await f.follow([ollama({ numCtxCap: null })]), 1)
  assert.equal((await f.read()).numCtx, 32_768)
  assert.equal(await f.follow([ollama()]), 1)
  assert.equal((await f.read()).numCtx, 40_960, 'the provider\'s own report replaces the entered one')
})
