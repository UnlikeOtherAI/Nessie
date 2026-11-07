import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import type { ObservedLocalModel } from '@nessie/schemas'

import { followOwnerReconfiguredBindings } from '../src/services/local-inference-binding-reconfiguration.js'

/**
 * A saved choice of an owner-configured model follows its owner's edits of
 * that same model (docs/standards/local-ollama-agents.md → "Execution and
 * storage"), without widening what the choice consented to. Real database.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

const MODEL = 'qwen3.8-flash-next-gsq-rco-iq3_s'
const REVISION = 'ed59f92082b1e93c0e96d60a8b11aab089b52f09-IQ3_S'
const SAVED = 'a'.repeat(64)
const EDITED = 'b'.repeat(64)
const snapshot = { identitySource: 'owner_configuration', modelRevision: REVISION,
  capabilities: ['text', 'tools', 'thinking'], maxOutputTokens: 8192 }

const strata = (overrides: Partial<ObservedLocalModel> = {}): ObservedLocalModel => ({
  name: MODEL, manifestDigest: EDITED, identitySource: 'owner_configuration', modelRevision: REVISION,
  capabilities: ['text', 'tools', 'thinking', 'vision'], numCtxCap: 262_144, maxOutputTokens: 8192,
  remoteHost: null, remoteModel: null, reportedAt: new Date().toISOString(), sizeBytes: null, ...overrides,
})

const seed = async (prisma: PrismaClient, t: import('node:test').TestContext,
  saved: Record<string, unknown> = snapshot) => {
  const organizationId = randomUUID(), ownerId = randomUUID()
  await prisma.organization.create({ data: { id: organizationId, name: `local-follow-${organizationId}` } })
  await prisma.user.create({ data: { id: ownerId, displayName: 'Computer owner', email: `${ownerId}@test.local` } })
  await prisma.organizationMember.create({ data: { organizationId, role: 'member', userId: ownerId } })
  const project = await prisma.project.create({ data: { name: 'Local anchor', organizationId } })
  const team = await prisma.team.create({ data: { name: 'Local team', projectId: project.id } })
  const agent = await prisma.agent.create({ data: { name: 'Maxis Research', organizationId, ownerUserId: ownerId,
    projectId: project.id, role: 'assistant', teamId: team.id } })
  const host = await prisma.localInferenceHost.create({ data: { custodianUserId: ownerId,
    displayLabel: 'Maxis', organizationId, transport: 'desktop',
    publicKey: `public-key-${organizationId}`, publicKeyFingerprint: `fingerprint-${organizationId}` } })
  const binding = await prisma.agentLocalInferenceBinding.create({ data: { organizationId, agentId: agent.id,
    hostId: host.id, modelName: MODEL, manifestDigest: SAVED, capabilitySnapshot: saved,
    // Observed Ollama choices are capped at 8,192 tokens; owner-configured endpoints may go higher.
    numCtx: saved.identitySource === 'owner_configuration' ? 32_768 : 8192,
    agentEditRevision: agent.updatedAt, policyVersion: 0, preparedEditorUserId: ownerId, status: 'active' } })
  t.after(async () => {
    await prisma.agentLocalInferenceBinding.deleteMany({ where: { organizationId } })
    await prisma.localInferenceHost.deleteMany({ where: { organizationId } })
    await prisma.agent.deleteMany({ where: { organizationId } })
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: ownerId } })
  })
  const follow = (inventory: ObservedLocalModel[]) => prisma.$transaction(tx =>
    followOwnerReconfiguredBindings(tx, { hostId: host.id, inventory }))
  const read = () => prisma.agentLocalInferenceBinding.findUniqueOrThrow({ where: { id: binding.id } })
  return { follow, read }
}

dbTest('turning on vision for the same Strata model keeps the saved choice, without adopting vision', async t => {
  const prisma = new PrismaClient()
  t.after(() => prisma.$disconnect())
  const f = await seed(prisma, t)
  assert.equal(await f.follow([strata()]), 1)
  const followed = await f.read()
  assert.equal(followed.manifestDigest, EDITED)
  assert.equal(followed.revision, 2)
  assert.equal(followed.status, 'active')
  assert.deepEqual(followed.capabilitySnapshot, snapshot, 'vision stays off until the owner chooses again')
  assert.equal(await f.follow([strata()]), 0, 'an unchanged configuration is not followed twice')
})

dbTest('a different model, narrower configuration, remote model or Ollama weights stay fenced', async t => {
  const prisma = new PrismaClient()
  t.after(() => prisma.$disconnect())
  const f = await seed(prisma, t)
  const cases: Array<[string, ObservedLocalModel]> = [
    ['other weights revision', strata({ modelRevision: 'other-revision' })],
    ['tools withdrawn', strata({ capabilities: ['text', 'thinking'] })],
    ['context below the saved choice', strata({ numCtxCap: 8192 })],
    ['output below the saved choice', strata({ maxOutputTokens: 4096 })],
    ['served remotely', strata({ remoteHost: 'https://example.test' })],
    ['observed Ollama weights', strata({ identitySource: undefined, modelRevision: undefined })],
    ['another model name', strata({ name: 'another-model' })],
  ]
  for (const [label, model] of cases) assert.equal(await f.follow([model]), 0, label)
  const unchanged = await f.read()
  assert.equal(unchanged.manifestDigest, SAVED)
  assert.equal(unchanged.revision, 1)
})

dbTest('an Ollama choice is never followed to new weights', async t => {
  const prisma = new PrismaClient()
  t.after(() => prisma.$disconnect())
  const f = await seed(prisma, t, { capabilities: ['text', 'tools'] })
  assert.equal(await f.follow([strata()]), 0)
  assert.equal((await f.read()).manifestDigest, SAVED)
})
