import assert from 'node:assert/strict'
import test from 'node:test'
import { gzipSync } from 'node:zlib'
import { Prisma, PrismaClient } from '@prisma/client'
import { checkpointPurpose, decodeCheckpointState, encodeCheckpointState } from '@nessie/runtime'
import { AtRestSecretRotationError, type AtRestSecretRotationResult } from '../src/services/at-rest-secret-rotation-core.js'
import { rotateCheckpointSecrets } from '../src/services/checkpoint-secret-rotation.js'

const old = { activeVersion: 'old', keys: { old: 'old fixture root' } }
const active = { activeVersion: 'new', keys: { new: 'new fixture root' } }
const both = { ...active, keys: { ...old.keys, ...active.keys } }
const state = { messages: [{ content: 'Schedule a meeting' }], iterations: 2,
  calls: { calendar: 1 }, pending: { title: 'Design review', attendees: ['Alex'] } }

test('rotation compares the state it opened and reports interrupted saves or clears in each store', async () => {
  const runId = 'sample-run'
  const workerKey = 'inline:sample'
  const bytes = gzipSync(JSON.stringify(state))
  const scoped = { runIds: [runId], batchSize: 1 }
  const result: AtRestSecretRotationResult = {}
  const main = {
    findMany: async ({ where }: Prisma.RunCheckpointFindManyArgs) => {
      assert.ok(where?.runId && typeof where.runId === 'object')
      assert.deepEqual(where.runId.in, [runId])
      return where.runId.gt ? [] : [{ runId }]
    },
    findUnique: async () => ({ crashState: state, crashStateArchive: null }),
    updateMany: async ({ where, data }: Prisma.RunCheckpointUpdateManyArgs) => {
      assert.deepEqual(where, { runId, crashState: { equals: state }, crashStateArchive: null })
      assert.deepEqual(Object.keys(data).sort(), ['crashState', 'crashStateArchive'])
      assert.equal(data.crashState, Prisma.DbNull)
      assert.ok(data.crashStateArchive instanceof Uint8Array)
      const restored = await decodeCheckpointState(null, data.crashStateArchive, checkpointPurpose(runId), active)
      assert.deepEqual(restored, state)
      return { count: 0 }
    },
  }
  const inline = {
    findMany: async ({ where }: Prisma.RunWorkerContextFindManyArgs) => {
      assert.deepEqual(where?.runId, { in: [runId] })
      return where?.AND ? [] : [{ runId, workerKey }]
    },
    findUnique: async () => ({ crashState: null, crashArchive: bytes }),
    updateMany: async ({ where, data }: Prisma.RunWorkerContextUpdateManyArgs) => {
      assert.deepEqual(where, { runId, workerKey, crashState: { equals: Prisma.AnyNull }, crashArchive: bytes })
      assert.deepEqual(Object.keys(data).sort(), ['crashArchive', 'crashState'])
      assert.equal(data.crashState, Prisma.DbNull)
      assert.ok(data.crashArchive instanceof Uint8Array)
      const purpose = checkpointPurpose(runId, workerKey)
      assert.deepEqual(await decodeCheckpointState(null, data.crashArchive, purpose, active), state)
      return { count: 0 }
    },
  }
  await rotateCheckpointSecrets({ runCheckpoint: main, runWorkerContext: inline } as never, both, result, scoped)
  assert.deepEqual(result, {
    run_checkpoints: { conflicts: 1, rotated: 0 },
    run_worker_contexts: { conflicts: 1, rotated: 0 },
  })
})

test('retirement stops on an unavailable root, mismatched worker scope or unreadable legacy data', async () => {
  const key = { runId: 'sample', workerKey: 'inline:A' }
  const sealed = await encodeCheckpointState(state, checkpointPurpose(key.runId, key.workerKey), old)
  const other = await encodeCheckpointState(state, checkpointPurpose(key.runId, 'inline:B'), active)
  for (const bytes of [sealed, other, gzipSync('incomplete fixture')]) {
    let writes = 0
    const prisma = { runCheckpoint: { findMany: async () => [] }, runWorkerContext: {
      findMany: async () => [key], findUnique: async () => ({ crashState: null, crashArchive: bytes }),
      updateMany: async () => { writes++; return { count: 0 } },
    } }
    await assert.rejects(rotateCheckpointSecrets(prisma as never, active, {}, { batchSize: 1 }),
      (error: unknown) => error instanceof AtRestSecretRotationError && error.message.includes('run_worker_contexts'))
    assert.equal(writes, 0)
  }
})

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('scoped PostgreSQL rotation preserves run and worker recovery after the prior root is removed', async t => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: 'Checkpoint rotation' } })
  t.after(async () => {
    try { await prisma.organization.delete({ where: { id: org.id } }) }
    finally { await prisma.$disconnect() }
  })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Fixture' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Fixture' } })
  const agent = await prisma.agent.create({ data: { organizationId: org.id, teamId: team.id, name: 'Scheduler' } })
  const channel = await prisma.channel.create({ data: {
    organizationId: org.id, projectId: project.id, teamId: team.id, label: 'Schedule', slug: 'schedule',
  } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const run = () => prisma.run.create({ data: { agentId: agent.id, threadId: thread.id, status: 'running' } })
  const [target, excluded] = await Promise.all([run(), run()])
  const metadata = { agentId: agent.id, organizationId: org.id, threadId: thread.id,
    reason: 'token_limit', note: 'Continue scheduling' }
  for (const { id: runId } of [target, excluded]) {
    await prisma.runCheckpoint.create({ data: { ...metadata, runId,
      crashStateArchive: await encodeCheckpointState(state, checkpointPurpose(runId), old) } })
  }
  const workerStates = [
    { workerKey: 'inline:json', crashState: state },
    { workerKey: 'inline:gzip', crashArchive: gzipSync(JSON.stringify(state)) },
    { workerKey: 'inline:sealed',
      crashArchive: await encodeCheckpointState(state, checkpointPurpose(target.id, 'inline:sealed'), old) },
  ]
  const crashBytes = Buffer.byteLength(JSON.stringify(state))
  for (const data of workerStates) {
    await prisma.runWorkerContext.create({ data: { runId: target.id, ...data, crashBytes, revision: 3 } })
  }
  await prisma.runWorkerContext.create({ data: { runId: target.id, workerKey: 'view-only', revision: 8 } })
  const result: AtRestSecretRotationResult = {}
  await rotateCheckpointSecrets(prisma, both, result, { batchSize: 1, runIds: [target.id] })
  assert.deepEqual(result, {
    run_checkpoints: { conflicts: 0, rotated: 1 },
    run_worker_contexts: { conflicts: 0, rotated: 3 },
  })
  const read = (runId: string) => prisma.runCheckpoint.findUniqueOrThrow({ where: { runId } })
  const saved = await read(target.id)
  assert.equal(saved.note, metadata.note)
  assert.equal(saved.crashState, null)
  const restored = await decodeCheckpointState(null, saved.crashStateArchive, checkpointPurpose(target.id), active)
  assert.deepEqual(restored, state)
  const untouched = await read(excluded.id)
  assert.deepEqual(await decodeCheckpointState(null, untouched.crashStateArchive,
    checkpointPurpose(excluded.id), old), state)
  for (const { workerKey } of workerStates) {
    const row = await prisma.runWorkerContext.findUniqueOrThrow({
      where: { runId_workerKey: { runId: target.id, workerKey } },
    })
    assert.equal(row.crashState, null)
    assert.equal(row.crashBytes, crashBytes)
    assert.equal(row.revision, 3)
    const purpose = checkpointPurpose(target.id, workerKey)
    assert.deepEqual(await decodeCheckpointState(null, row.crashArchive, purpose, active), state)
  }
})
