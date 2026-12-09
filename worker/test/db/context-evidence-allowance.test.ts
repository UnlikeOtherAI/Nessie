import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { admitContextBlock, createContextManifest } from '@deep/agent'
import { runDatabaseTest } from './support.js'
import { claimRunForExecution, withRunExecutorFence } from '../../src/run/execute/lifecycle.js'
import { commitContextView, MAX_RUN_EVIDENCE_BYTES, readContextEvidence,
  retainContextEvidence, type ContextSourceReceipt, type StoredContextView,
} from '../../src/run/execute/context-state-store.js'
import { ContextEvidenceRetiredError } from '../../src/run/execute/context-evidence-retirement.js'

// A long run's tool originals pass the 32 MB allowance. Production run
// 9a71d4bf (18 Nov 2026) died here after 634 tool calls with a notice reading
// only "unknown"; the oldest originals are now retired so the work continues.
const original = (label: string, bytes: number) => ({ toolName: 'web_fetch', toolCallId: label,
  success: true, output: label.padEnd(bytes, '.') })

runDatabaseTest('a run past its evidence allowance retires old originals and keeps working', async () => {
  const prisma = new PrismaClient()
  let organizationId: string | null = null
  try {
    const org = await prisma.organization.create({ data: { name: `evidence-allowance-${randomUUID()}` } })
    organizationId = org.id
    const project = await prisma.project.create({ data: { organizationId: org.id, name: 'allowance' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'allowance' } })
    const channel = await prisma.channel.create({ data: { organizationId: org.id, projectId: project.id,
      teamId: team.id, label: 'allowance', slug: randomUUID() } })
    const thread = await prisma.thread.create({ data: { channelId: channel.id } })
    const agent = await prisma.agent.create({ data: { organizationId: org.id, name: 'allowance' } })
    const run = await prisma.run.create({ data: { threadId: thread.id, agentId: agent.id } })
    const scope = { principal: 'fixture', team: team.id, work: run.id }
    // Each original carries its own restricted source: the basis must survive retirement.
    const receipt = (id: string): ContextSourceReceipt => ({ source: { id, hash: `hash-${id}`, version: '1' },
      basis: [{ scopeType: 'channel', scopeId: channel.id }],
      privateSources: [], versions: [], sharedScopes: [] })
    // A quarter of the allowance, less room for the JSON envelope and receipts.
    const slice = Math.floor(MAX_RUN_EVIDENCE_BYTES / 4) - 2_000

    await withRunExecutorFence(run.id, async () => {
      assert.equal((await claimRunForExecution(prisma, run.id)).claimed, true)
      // Three old originals fill three quarters of the allowance.
      const old: string[] = []
      for (const label of ['first', 'second', 'third']) {
        old.push(await retainContextEvidence({ investigations: [], retirable: true,
          prisma, runId: run.id, payload: original(label, slice),
          sourceReceipts: [receipt(`source-${label}`)] }))
      }
      // An hour old, a minute apart, in the order they arrived.
      for (const [index, id] of old.entries()) await prisma.runContextEvidence.update({ where: { id },
        data: { createdAt: new Date(Date.now() - (60 - index) * 60_000) } })
      // The working view still references the very oldest one; it must not be retired.
      const block = admitContextBlock({ id: 'live-group', scope, trust: 'user', retention: 'editable',
        kind: 'exchange', messages: [{ role: 'user', content: 'still in view' }],
        sources: [receipt('source-first').source], evidenceRef: old[0] })
      const view: StoredContextView = { version: 1, sourceReceipts: [receipt('source-first'),
        receipt('source-second'), receipt('source-third')],
        manifest: createContextManifest({ revision: 1, strategy: 'agent_managed', policyRevision: 'p:1', scope,
          blocks: [block] }) }
      await commitContextView(prisma, run.id, 0, view)

      const before = {
        view: (await prisma.run.findUniqueOrThrow({ where: { id: run.id } })).contextView,
        sources: await prisma.runContextEvidence.findMany({ where: { runId: run.id }, orderBy: { id: 'asc' },
          select: { id: true, sources: true, contentHash: true } }),
      }

      // Two more originals go past the allowance: the run keeps going.
      const fourth = await retainContextEvidence({ investigations: [], retirable: true,
        prisma, runId: run.id, payload: original('fourth', slice),
        sourceReceipts: [receipt('source-fourth')] })
      const fifth = await retainContextEvidence({ investigations: [], retirable: true,
        prisma, runId: run.id, payload: original('fifth', slice),
        sourceReceipts: [receipt('source-fifth')] })
      const rows = await prisma.runContextEvidence.findMany({ where: { runId: run.id },
        select: { id: true, retiredAt: true, bytes: true, metadataBytes: true } })
      const retired = rows.filter(row => row.retiredAt).map(row => row.id)
      assert.deepEqual(retired, [old[1]], 'only the oldest unreferenced original is retired')
      assert(rows.filter(row => !row.retiredAt).reduce((sum, row) => sum + row.bytes + row.metadataBytes, 0)
        <= MAX_RUN_EVIDENCE_BYTES, 'retained originals fit the allowance')

      // Later results, and the one the view still references, stay usable.
      const open = () => Promise.resolve()
      assert.deepEqual(await readContextEvidence({ prisma, runId: run.id, evidenceId: fifth, authorize: open }),
        original('fifth', slice))
      assert.deepEqual(await readContextEvidence({ prisma, runId: run.id, evidenceId: fourth, authorize: open }),
        original('fourth', slice))
      assert.deepEqual(await readContextEvidence({ prisma, runId: run.id, evidenceId: old[0]!, authorize: open }),
        original('first', slice))

      // A request for the retired original answers plainly, after its source is still checked.
      let checked: ContextSourceReceipt[] = []
      const answer = await readContextEvidence({ prisma, runId: run.id, evidenceId: old[1]!,
        authorize: async receipts => { checked = receipts } }).catch((error: unknown) => error)
      assert(answer instanceof ContextEvidenceRetiredError)
      assert.match(answer.message, /no longer kept/)
      assert.equal((answer as Error & { fatalToolExecution?: boolean }).fatalToolExecution, undefined,
        'a retired original is a tool answer, never a run failure')
      assert.deepEqual(checked.map(row => row.source.id), ['source-second'])
      await assert.rejects(readContextEvidence({ prisma, runId: run.id, evidenceId: old[1]!,
        authorize: async () => { throw new Error('revoked') } }), /revoked/, 'revocation still wins')

      // Disclosure: the view and every row's receipts are exactly as they were.
      const after = {
        view: (await prisma.run.findUniqueOrThrow({ where: { id: run.id } })).contextView,
        sources: await prisma.runContextEvidence.findMany({ where: { id: { in: before.sources.map(row => row.id) } },
          orderBy: { id: 'asc' }, select: { id: true, sources: true, contentHash: true } }),
      }
      assert.deepEqual(after, before)

      // The same original arriving again is retained again.
      assert.equal(await retainContextEvidence({ investigations: [], retirable: true,
        prisma, runId: run.id, payload: original('second', slice),
        sourceReceipts: [receipt('source-second')] }), old[1])
      assert.deepEqual(await readContextEvidence({ prisma, runId: run.id, evidenceId: old[1]!, authorize: open }),
        original('second', slice))

      // Only recent or referenced originals left: a tool original that cannot fit is kept as its
      // receipts only, nothing else is given up for it, and the run keeps going.
      const retainedBefore = await prisma.runContextEvidence.count({ where: { runId: run.id, retiredAt: null } })
      const receiptsOnly = async (id: string, sourceId: string) => {
        const row = await prisma.runContextEvidence.findUniqueOrThrow({ where: { id } })
        assert.ok(row.retiredAt, 'kept as its receipts only')
        assert.equal(row.bytes, 0)
        let seen: ContextSourceReceipt[] = []
        const answer = await readContextEvidence({ prisma, runId: run.id, evidenceId: id,
          authorize: async receipts => { seen = receipts } }).catch((error: unknown) => error)
        assert(answer instanceof ContextEvidenceRetiredError, 'a plain tool answer, never a run failure')
        assert.deepEqual(seen.map(receipt => receipt.source.id), [sourceId], 'its sources still decide who reads')
      }
      await receiptsOnly(await retainContextEvidence({ investigations: [], retirable: true,
        prisma, runId: run.id, payload: original('sixth', slice * 2),
        sourceReceipts: [receipt('source-sixth')] }), 'source-sixth')
      assert.equal(await prisma.runContextEvidence.count({ where: { runId: run.id, retiredAt: null } }),
        retainedBefore, 'no original was retired for one that is not kept')
      assert.deepEqual(await readContextEvidence({ prisma, runId: run.id, evidenceId: fifth, authorize: open }),
        original('fifth', slice))
      // One original larger than the whole allowance is kept as its receipts only, too.
      await receiptsOnly(await retainContextEvidence({ investigations: [], retirable: true,
        prisma, runId: run.id, payload: original('giant', MAX_RUN_EVIDENCE_BYTES + 1),
        sourceReceipts: [receipt('source-giant')] }), 'source-giant')

      // The archive of a group in the live view backs the working view, so it is kept even past the allowance.
      const live = await retainContextEvidence({ investigations: [],
        prisma, runId: run.id, payload: original('live-group', slice * 2),
        sourceReceipts: [receipt('source-live')] })
      assert.deepEqual(await readContextEvidence({ prisma, runId: run.id, evidenceId: live, authorize: open }),
        original('live-group', slice * 2))
    })
  } finally {
    try {
      if (organizationId) await prisma.organization.delete({ where: { id: organizationId } })
    } finally { await prisma.$disconnect() }
  }
})
