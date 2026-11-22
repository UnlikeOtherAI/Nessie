import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Prisma, PrismaClient } from '@prisma/client'
import { admitContextBlock, createContextManifest } from '@deep/agent'
import { runDatabaseTest } from './support.js'
import { claimRunForExecution, withRunExecutorFence } from '../../src/run/execute/lifecycle.js'
import { commitContextView, readContextEvidence, readContextView, retainContextEvidence,
  type StoredContextView, type ContextSourceReceipt } from '../../src/run/execute/context-state-store.js'

runDatabaseTest('context commits preserve exact assignments and evidence rechecks authority', async () => {
  const prisma = new PrismaClient()
  let organizationId: string | null = null
  try {
    const org = await prisma.organization.create({ data: { name: `context-${randomUUID()}` } })
    organizationId = org.id
    const project = await prisma.project.create({ data: { organizationId: org.id, name: 'context' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'context' } })
    const channel = await prisma.channel.create({ data: { organizationId: org.id, projectId: project.id,
      teamId: team.id, label: 'context', slug: randomUUID() } })
    const thread = await prisma.thread.create({ data: { channelId: channel.id } })
    const agent = await prisma.agent.create({ data: { organizationId: org.id, name: 'context' } })
    const run = await prisma.run.create({ data: { threadId: thread.id, agentId: agent.id } })
    const scope = { principal: 'fixture', team: team.id, work: run.id }
    const receipt: ContextSourceReceipt = { source: { id: 'source', hash: 'hash', version: '1' },
      basis: [], privateSources: [], versions: [], sharedScopes: [] }
    const block = admitContextBlock({ id: 'original', scope, trust: 'user', retention: 'protected', kind: 'request',
      messages: [{ role: 'user', content: '  原文\nexact assignment  ' }], sources: [receipt.source] })
    const state: StoredContextView = { version: 1, sourceReceipts: [receipt],
      manifest: createContextManifest({ revision: 1, strategy: 'agent_managed', policyRevision: 'p:1', scope, blocks: [block] }) }
    await assert.rejects(commitContextView(prisma, run.id, 0, state), /lease/)
    await withRunExecutorFence(run.id, async () => {
      const claim = await claimRunForExecution(prisma, run.id)
      assert.equal(claim.claimed, true)
      let attempts = 0
      const transient = {
        $transaction: async <T>(work: (tx: Prisma.TransactionClient) => Promise<T>) =>
          prisma.$transaction(async tx => {
            const result = await work(tx)
            attempts += 1
            if (attempts === 1) {
              // Real rollback after the guarded update: the next attempt must
              // still use revision 0 and the same admitted protected bytes.
              throw new Prisma.PrismaClientKnownRequestError('Transaction expired', {
                code: 'P2028', clientVersion: 'test',
              })
            }
            return result
          }),
      } as unknown as PrismaClient
      await commitContextView(transient, run.id, 0, state)
      assert.equal(attempts, 2)
      assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: run.id } })).contextViewRevision, 1)
      assert.deepEqual(await readContextView(prisma, run.id), state)
      const loaded = await readContextView(prisma, run.id)
      assert(loaded)
      const unchanged = { ...loaded, manifest: createContextManifest({ ...loaded.manifest, revision: 2 }) }
      await commitContextView(prisma, run.id, 1, unchanged)
      state.manifest = unchanged.manifest
      await assert.rejects(commitContextView(prisma, run.id, 0, state), /revision/)
      const changed = structuredClone(state)
      changed.manifest = createContextManifest({ ...changed.manifest, revision: 3,
        blocks: [admitContextBlock({ ...block, messages: [{ role: 'user', content: 'shortened' }] })] })
      await assert.rejects(commitContextView(prisma, run.id, 2, changed), /protected assignment/)
      const payload = { output: 'complete original'.repeat(300_000) }
      let evidenceAttempts = 0
      const evidenceTransient = {
        $transaction: async <T>(work: (tx: Prisma.TransactionClient) => Promise<T>) =>
          prisma.$transaction(async tx => {
            const result = await work(tx)
            evidenceAttempts += 1
            if (evidenceAttempts === 1) throw new Prisma.PrismaClientKnownRequestError('Transaction expired', {
              code: 'P2028', clientVersion: 'test',
            })
            return result
          }),
      } as unknown as PrismaClient
      const id = await retainContextEvidence({ investigations: [], prisma: evidenceTransient, runId: run.id,
        payload, sourceReceipts: [receipt] })
      assert.equal(evidenceAttempts, 2)
      assert.equal(await prisma.runContextEvidence.count({ where: { runId: run.id } }), 1)
      const stricter = { ...receipt, source: { ...receipt.source, id: 'restricted-source' } }
      assert.equal(await retainContextEvidence({ investigations: [],
        prisma, runId: run.id, payload, sourceReceipts: [stricter] }), id)
      const anotherVersion = { ...receipt, source: { ...receipt.source, version: '2', hash: 'another-hash' } }
      assert.equal(await retainContextEvidence({ investigations: [], prisma, runId: run.id, payload,
        sourceReceipts: [anotherVersion, receipt] }), id)
      const evidence = await readContextEvidence({ prisma, runId: run.id, evidenceId: id,
        authorize: async receipts => assert.deepEqual(receipts.map(row => row.source),
          [receipt.source, stricter.source, anotherVersion.source]) })
      assert.deepEqual(evidence, payload)
      await assert.rejects(readContextEvidence({ prisma, runId: run.id, evidenceId: id,
        authorize: async receipts => {
          assert(receipts.some(row => row.source.version === '1' && row.source.id === 'source'))
          throw new Error('original receipt revoked despite newer receipt')
        } }), /original receipt revoked/)
      await assert.rejects(readContextEvidence({ prisma, runId: run.id, evidenceId: id,
        authorize: async () => { throw new Error('revoked') } }), /revoked/)
      await assert.rejects(readContextEvidence({ prisma, runId: randomUUID(), evidenceId: id,
        authorize: async () => assert.fail('cross-run evidence should never reach authority callback') }), /absent/)
      const workerKey = 'inline:fixed-tool-call'
      const isolated = structuredClone(state)
      isolated.manifest = createContextManifest({ ...isolated.manifest,
        revision: 1,
        scope: { ...scope, work: `${run.id}:${workerKey}` },
        blocks: [{ ...block, scope: { ...scope, work: `${run.id}:${workerKey}` } }] })
      await commitContextView(prisma, run.id, 0, isolated, workerKey)
      assert.deepEqual(await readContextView(prisma, run.id), state, 'worker must not overwrite parent view')
      assert.deepEqual(await readContextView(prisma, run.id, workerKey), isolated)
      const childEvidenceId = await retainContextEvidence({ investigations: [],
        prisma, runId: run.id, contextKey: workerKey,
        payload, sourceReceipts: [receipt] })
      assert.notEqual(childEvidenceId, id, 'same bytes belong to distinct work namespaces')
      await assert.rejects(readContextEvidence({ prisma, runId: run.id, evidenceId: childEvidenceId,
        authorize: () => Promise.resolve() }), /absent/)
      await assert.rejects(readContextEvidence({ prisma, runId: run.id, contextKey: workerKey, evidenceId: id,
        authorize: () => Promise.resolve() }), /absent/)
      await prisma.run.update({ where: { id: run.id }, data: { executorToken: randomUUID() } })
      await assert.rejects(retainContextEvidence({ investigations: [],
        prisma, runId: run.id, payload: { output: 'late' },
        sourceReceipts: [receipt] }), /lease/)
    })
  } finally {
    try {
      if (organizationId) await prisma.organization.delete({ where: { id: organizationId } })
    } finally { await prisma.$disconnect() }
  }
})
