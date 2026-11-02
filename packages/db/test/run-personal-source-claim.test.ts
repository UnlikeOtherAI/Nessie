import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PersonalInferenceRunSnapshotSchema } from '@nessie/schemas'
import { claimRunExecution } from '../src/run-claim.js'
import { publishPersonalInferenceRunSource } from '../src/run-personal-source.js'
import { barrierClient, createRun, holdTransaction, seedLiveness, waitUntilBlockedBy } from './run-liveness-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const pinFor = (runId: string) => PersonalInferenceRunSnapshotSchema.parse({ version: 1,
  inferenceSource: { kind: 'chatgpt', processing: 'openai_cloud', billingSource: 'personal_plan',
    profileId: randomUUID(), accountGeneration: 1, consentRevision: 1 },
  personalAuthority: { principal: { serverOrigin: 'http://localhost:5454',
    identityIssuer: 'http://localhost:5454/identity',
    organizationId: 'org', teamId: 'team', ownerUserId: 'owner', ownerSubject: 'local:owner' },
  agent: { kind: 'private', id: 'agent', ownerUserId: 'owner', teamId: 'team' },
  origin: { kind: 'interactive', requestingUserId: 'owner', rootRunId: runId },
  runId, rootRunId: runId, soleReaderUserId: 'owner' }, provider: 'executor/chatgpt',
  modelName: 'chatgpt:gpt-6.1-sol', providerModelId: 'gpt-6.1-sol', modelDigest: 'a'.repeat(64),
  bindingId: randomUUID(), bindingRevision: 1, hostId: randomUUID(), hostEpoch: 1,
  contextWindowTokens: 1_050_000, naturalMaxOutputTokens: 128_000,
})

dbTest('a stale paid claim blocked behind personal publication cannot win the source route', async (t) => {
  const prisma = barrierClient(), seed = await seedLiveness(prisma)
  t.after(async () => { await seed.cleanup(); await prisma.$disconnect() })
  const runId = await createRun(prisma, seed, { status: 'pending' }), pin = pinFor(runId)
  const holder = await holdTransaction(prisma, async (tx) => {
    assert.equal(await publishPersonalInferenceRunSource(tx, runId, pin), true)
  })
  const paidClaim = claimRunExecution(prisma, runId, randomUUID(), { personalInferenceSnapshot: null })
  await waitUntilBlockedBy(prisma, holder.pid)
  await holder.release()
  assert.deepEqual(await paidClaim, { claimed: false, priorStatus: 'pending', reason: 'not_claimable' })
  const personal = await claimRunExecution(prisma, runId, randomUUID(), { personalInferenceSnapshot: pin })
  assert.equal(personal.claimed, true)
})

dbTest('personal publication blocked behind a paid claim cannot alter an already claimed route', async (t) => {
  const prisma = barrierClient(), seed = await seedLiveness(prisma)
  t.after(async () => { await seed.cleanup(); await prisma.$disconnect() })
  const runId = await createRun(prisma, seed, { status: 'pending' }), pin = pinFor(runId)
  const holder = await holdTransaction(prisma, async (tx) => {
    const claim = await claimRunExecution(tx, runId, randomUUID(), { personalInferenceSnapshot: null })
    assert.equal(claim.claimed, true)
  })
  const publication = publishPersonalInferenceRunSource(prisma, runId, pin)
  await waitUntilBlockedBy(prisma, holder.pid)
  await holder.release()
  assert.equal(await publication, false)
  assert.equal((await claimRunExecution(prisma, runId, randomUUID(), { personalInferenceSnapshot: pin })).claimed, false)
  assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: runId } })).personalInferenceSnapshot, null)
})
