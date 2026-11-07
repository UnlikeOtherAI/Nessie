import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'

import { PrismaClient } from '@prisma/client'
import type { ObservedLocalModel } from '@nessie/schemas'

import { followRunningLocalModels } from '../src/services/local-inference-binding-reconfiguration.js'

/**
 * A saved local-model choice uses whatever its computer runs under that name
 * (docs/standards/local-ollama-agents.md → "Selection and Save"), without
 * widening what the choice consented to. Real database.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

const STRATA = 'qwen3.8-flash-next-gsq-rco-iq3_s'
const OLLAMA = 'qwen3:8b'
const SAVED = 'a'.repeat(64)
const CURRENT = 'b'.repeat(64)
const strataSnapshot = { identitySource: 'owner_configuration', modelRevision: 'ed59f920-IQ3_S',
  capabilities: ['text', 'tools', 'thinking'], maxOutputTokens: 8192 }
const ollamaSnapshot = { capabilities: ['text', 'tools', 'thinking'] }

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
    projectId: project.id, role: 'assistant', teamId: team.id } })
  const host = await prisma.localInferenceHost.create({ data: { custodianUserId: ownerId,
    displayLabel: 'Owner computer', organizationId, transport: 'desktop',
    publicKey: `public-key-${organizationId}`, publicKeyFingerprint: `fingerprint-${organizationId}` } })
  const binding = await prisma.agentLocalInferenceBinding.create({ data: { organizationId, agentId: agent.id,
    hostId: host.id, modelName: choice.modelName, manifestDigest: SAVED, capabilitySnapshot: choice.snapshot,
    numCtx: choice.numCtx, agentEditRevision: agent.updatedAt, policyVersion: 0, preparedEditorUserId: ownerId,
    status: 'active' } })
  t.after(async () => {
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
  }
}

dbTest('turning on vision for Strata keeps the saved choice, without adopting vision', async t => {
  const f = await seed(t, { modelName: STRATA, snapshot: strataSnapshot, numCtx: 32_768 })
  assert.equal(await f.follow([strata()]), 1)
  const followed = await f.read()
  assert.deepEqual([followed.manifestDigest, followed.revision, followed.status], [CURRENT, 2, 'active'])
  assert.deepEqual(followed.capabilitySnapshot, strataSnapshot, 'vision stays off until the owner chooses again')
  assert.equal(followed.numCtx, 32_768)
  assert.equal(await f.follow([strata()]), 0, 'an unchanged model is not followed twice')
})

dbTest('newer Ollama weights under the same name are used, with limits narrowed to what they offer', async t => {
  const f = await seed(t, { modelName: OLLAMA, snapshot: ollamaSnapshot, numCtx: 8192 })
  assert.equal(await f.follow([ollama({ capabilities: ['text', 'tools'], numCtxCap: 4096 })]), 1)
  const followed = await f.read()
  assert.equal(followed.manifestDigest, CURRENT)
  assert.deepEqual(followed.capabilitySnapshot, { capabilities: ['text', 'tools'] })
  assert.equal(followed.numCtx, 4096)
})

dbTest('a changed Strata revision is used and its output ceiling shrinks to the new model', async t => {
  const f = await seed(t, { modelName: STRATA, snapshot: strataSnapshot, numCtx: 32_768 })
  assert.equal(await f.follow([strata({ modelRevision: 'next-IQ3_S', maxOutputTokens: 4096 })]), 1)
  assert.deepEqual((await f.read()).capabilitySnapshot,
    { ...strataSnapshot, modelRevision: 'next-IQ3_S', maxOutputTokens: 4096 })
})

dbTest('a remote model, lost tools, another name or another kind of model stays fenced', async t => {
  const f = await seed(t, { modelName: STRATA, snapshot: strataSnapshot, numCtx: 32_768 })
  const cases: Array<[string, ObservedLocalModel]> = [
    ['served remotely', strata({ remoteHost: 'https://example.test' })],
    ['tools withdrawn', strata({ capabilities: ['text', 'thinking'] })],
    ['text withdrawn', strata({ capabilities: ['tools'] })],
    ['another model name', strata({ name: 'another-model' })],
    ['observed Ollama weights under the Strata name', ollama({ name: STRATA })],
  ]
  for (const [label, model] of cases) assert.equal(await f.follow([model]), 0, label)
  const unchanged = await f.read()
  assert.deepEqual([unchanged.manifestDigest, unchanged.revision], [SAVED, 1])
})
