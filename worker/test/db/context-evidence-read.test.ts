import assert from 'node:assert/strict'
import { hashJsonValue } from '@deep/agent'
import { grantMessageDisclosure } from '@nessie/runtime'
import { listContextEvidencePage } from '../../src/run/execute/context-evidence-directory.js'
import { readInheritedContextEvidence } from '../../src/run/execute/inherited-context-evidence.js'
import { runContextScope } from '../../src/run/execute/context-assignment.js'
import { contextSourceReceiptHash } from '../../src/run/execute/context-source-receipt.js'
import { authorizeContextSources } from '../../src/run/execute/context-source-authority.js'
import { cleanupScope, seedRun, seedScope, startMockPipeline } from '../../test-harness/pipeline.js'
import { createIsolatedWorkerContextController } from '../../src/run/execute/isolated-worker-context.js'
import type { RunInference } from '../../src/run/execute/run-inference.js'
import { retainRunToolEvidence } from '../../src/run/execute/context-tool-evidence.js'
import { createRunContextController } from '../../src/run/execute/context-controller.js'
import { currentContextSourceReceipt } from '../../src/run/execute/context-source-authority.js'
import { readContextEvidence, readContextView, retainContextEvidence } from '../../src/run/execute/context-state-store.js'
import { claimRunForExecution, loadRunContext, withRunExecutorFence } from '../../src/run/execute/lifecycle.js'
import { coverProviderInputComponent as cover } from '../../src/run/execute/provenanced-provider-input.js'
import { runDatabaseTest } from './support.js'

process.env['NESSIE_MODEL_PROVIDER'] = 'openai'
process.env['NESSIE_MODEL_API_KEY'] = 'unavailable-controller-fixture'
process.env['OPENAI_API_KEY'] = 'unavailable-controller-fixture'
process.env['NESSIE_MODEL_BASE_URL'] = 'http://127.0.0.1:9/v1'
process.env['NESSIE_DB_URL'] = process.env['DATABASE_URL'] ?? ''

runDatabaseTest('ranged archived evidence reaches its tail and supplies an exact revocable span', async () => {
  const pipeline = await startMockPipeline({ workers: 0 })
  const scope = await seedScope(pipeline.prisma, 'evidence-range')
  const seeded = await seedRun(pipeline.prisma, scope, 'Preserve this assignment.')
  const runIds = [seeded.runId]
  try {
    await pipeline.prisma.run.update({ where: { id: seeded.runId }, data: { contextStrategy: 'agent_managed' } })
    await pipeline.enqueueRun(seeded.payload)
    await withRunExecutorFence(seeded.runId, async () => {
      assert.equal((await claimRunForExecution(pipeline.prisma, seeded.runId)).claimed, true)
      const context = await loadRunContext(pipeline.prisma, seeded.payload)
      assert(context)
      context.consumedSources.recordAdmittedVersion!({ kind: 'message', id: seeded.messageId, version: '1',
        hash: hashJsonValue('Preserve this assignment.') })
      const controller = await createRunContextController(pipeline.deps, seeded.payload, context)
      await controller.prepare([cover({ role: 'user', content: 'Preserve this assignment.' }, 'direct_prompt')])
      const evidence = { output: 'available text 🍎 '.repeat(5000) + 'TAIL Ω-009' }
      const evidenceId = await retainContextEvidence({ investigations: [], prisma: pipeline.prisma, runId: seeded.runId,
        payload: evidence, sourceReceipts: [currentContextSourceReceipt(context)] })
      const content = JSON.stringify(evidence)
      const pastEnd = { action: 'evidence', evidenceId, offset: content.length + 1 }
      const before = await readContextView(pipeline.prisma, seeded.runId)
      const miss = await controller.execute(pastEnd, 'bad-page')
      assert.equal(miss.success, false)
      const failure = JSON.parse(miss.output)
      assert.equal(failure.code, 'evidence_range_past_end')
      assert.equal(failure.totalLength, content.length)
      assert.equal('nextOffset' in failure || 'text' in failure, false)
      assert.deepEqual(await readContextView(pipeline.prisma, seeded.runId), before)
      const [bad, eof] = await Promise.all([
        controller.execute(pastEnd, 'stale-cursor'),
        controller.execute({ ...pastEnd, offset: content.length }, 'exact-end'),
      ])
      assert.equal(bad.success, false)
      assert.equal(eof.success, true)
      assert.equal(JSON.parse(eof.output).nextOffset, null)
      assert.equal(JSON.parse(eof.output).text, '')
      const head = JSON.parse((await controller.execute({ action: 'evidence', evidenceId }, 'head')).output)
      assert.equal(head.text, content.slice(0, 16_000))
      assert.equal(head.nextOffset, 16_000)
      const oversized = JSON.parse((await controller.execute({ action: 'evidence', evidenceId, limit: 40_000 },
        'oversized')).output)
      assert.deepEqual([oversized.text, oversized.nextOffset], [head.text, 16_000],
        'a page asked larger than its bound is read at the bound instead of failing')
      const start = content.indexOf('TAIL Ω-009')
      const tail = JSON.parse((await controller.execute({ action: 'evidence', evidenceId, offset: start }, 'tail')).output)
      assert.equal(tail.nextOffset, null)
      assert(tail.text.includes('TAIL Ω-009'))
      const revision = (await readContextView(pipeline.prisma, seeded.runId))!.manifest.revision
      await controller.execute({ action: 'edit', expectedRevision: revision,
        blocks: [{ type: 'span', sourceId: head.sourceId, start, end: start + 'TAIL Ω-009'.length }] }, 'span')
      const stored = (await readContextView(pipeline.prisma, seeded.runId))!
      assert(stored.manifest.blocks.some(block => block.messages.some(message => message.content?.includes('TAIL Ω-009'))))
      const workerKey = 'inline-outer-tool'
      const inline = await createIsolatedWorkerContextController(pipeline.deps, seeded.payload, context, {
        workerKey, inference: {} as RunInference,
      })
      await inline.controller.prepare([cover({ role: 'user', content: 'Inspect the archive.' }, 'direct_prompt')])
      const child = await inline.retainResult('inner-read', { output: evidence.output, success: true, inputSummary: 'read' })
      for (let i = 0; i < 18; i += 1) await inline.retainResult(`later-${i}`,
        { output: `Later available result ${i}.`, success: true, inputSummary: 'later' })
      const workerEvidence = await inline.evidenceReceipt()
      const archive = retainRunToolEvidence(pipeline.deps, context, { executeTool: () => Promise.resolve({
        output: 'Worker completed with exact archive references.', success: true, inputSummary: 'worker', workerEvidence,
      }) })
      const parent = await archive.executeTool('delegate', {}, workerKey)
      assert(parent.evidenceRef)
      assert(!workerEvidence.refs.includes(child.evidenceRef), 'the early original is outside the compact latest hint')
      const directory = JSON.parse((await controller.execute({ action: 'evidence_directory',
        parentEvidenceId: parent.evidenceRef }, 'directory')).output)
      assert.equal(directory.refs.length, 16)
      assert.equal(directory.count, directory.refs.length)
      assert.equal(directory.countScope, 'page')
      assert.equal(directory.hasMore, undefined)
      assert(directory.nextCursor)
      const nextPage = JSON.parse((await controller.execute({ action: 'evidence_directory',
        parentEvidenceId: parent.evidenceRef, cursor: directory.nextCursor }, 'next-directory')).output)
      assert([...directory.refs, ...nextPage.refs].includes(child.evidenceRef))

      await assert.rejects(controller.execute({ action: 'evidence', evidenceId: child.evidenceRef }, 'wrong-scope'), /absent/)
      const routed = { ...pastEnd, evidenceId: child.evidenceRef, offset: 1_000_000 }
      await assert.rejects(controller.execute(routed, 'wrong-scope-range'), /absent/)
      for (const action of ['evidence', 'evidence_directory']) {
        const ambiguous = await controller.execute({ ...routed, action, assignmentId: seeded.runId,
          parentEvidenceId: parent.evidenceRef }, 'ambiguous-' + action)
        assert.equal(ambiguous.success, false)
      }
      const innerMiss = await inline.executeContextView(routed, 'inner-past-end')
      assert.equal(innerMiss.success, false)
      assert.equal(JSON.parse(innerMiss.output).code, 'evidence_range_past_end')
      const outerMiss = await controller.execute({ ...routed, parentEvidenceId: parent.evidenceRef }, 'past-end')
      assert.equal(outerMiss.success, false)
      const returned = JSON.parse((await controller.execute({ action: 'evidence', evidenceId: child.evidenceRef,
        parentEvidenceId: parent.evidenceRef, offset: start }, 'returned-tail')).output)
      assert(returned.text.includes('TAIL Ω-009'))
      const wrong = await retainContextEvidence({ investigations: [], prisma: pipeline.prisma, runId: seeded.runId,
        payload: { toolCallId: 'different-outer-tool', workerEvidence },
        sourceReceipts: [currentContextSourceReceipt(context)] })
      await assert.rejects(controller.execute({ action: 'evidence', evidenceId: child.evidenceRef,
        parentEvidenceId: wrong }, 'wrong-call'), /another|not returned/)
      // Interrupted inline worker (or ordinary tool call) with no workerEvidence receipt:
      // evidence_directory confirms no archive cleanly instead of throwing a raw ZodError for workerEvidence.
      const interruptedArchive = retainRunToolEvidence(pipeline.deps, context, { executeTool: () => Promise.resolve({
        output: 'Tool error: inline research worker interrupted before returning.', success: false,
        inputSummary: 'interrupted-worker',
      }) })
      const interrupted = await interruptedArchive.executeTool('delegate', {}, 'interrupted-outer-tool')
      assert(interrupted.evidenceRef)
      const emptyDirRes = await controller.execute({ action: 'evidence_directory',
        parentEvidenceId: interrupted.evidenceRef }, 'interrupted-directory')
      assert.equal(emptyDirRes.success, true)
      const emptyDir = JSON.parse(emptyDirRes.output)
      assert.deepEqual(emptyDir.refs, [])
      assert.equal(emptyDir.count, 0)
      assert.equal(emptyDir.countScope, 'page')
      assert.equal(emptyDir.nextCursor, null)
      assert.equal(emptyDir.archiveAvailable, false)
      assert.match(emptyDir.notice, /retained no inline worker evidence archive/i)
      await assert.rejects(controller.execute({ action: 'evidence_directory',
        parentEvidenceId: interrupted.evidenceRef, cursor: child.evidenceRef }, 'interrupted-cursor'),
      /outside this admitted archive scope/)
      await assert.rejects(controller.execute({ action: 'evidence', evidenceId: child.evidenceRef,
        parentEvidenceId: interrupted.evidenceRef }, 'interrupted-evidence'),
      /retained no inline worker evidence archive/)
      const malformed = await retainContextEvidence({ investigations: [], prisma: pipeline.prisma, runId: seeded.runId,
        payload: { toolCallId: 'malformed-outer', workerEvidence: 'bad' },
        sourceReceipts: [currentContextSourceReceipt(context)] })
      await assert.rejects(controller.execute({ action: 'evidence_directory',
        parentEvidenceId: malformed }, 'malformed-worker-evidence'), /not returned/)
      await pipeline.prisma.run.update({ where: { id: seeded.runId }, data: { goalBudgetRootRunId: seeded.runId } })
      const next = await seedRun(pipeline.prisma, scope, 'Continue the exact admitted work.', 'owner',
        { threadId: seeded.threadId })
      const peer = await seedRun(pipeline.prisma, scope, 'A separate assignment under the same technical root.')
      runIds.push(next.runId, peer.runId)
      await pipeline.prisma.run.update({ where: { id: next.runId }, data: {
        continuationOfRunId: seeded.runId, goalBudgetRootRunId: seeded.runId,
      } })
      await pipeline.prisma.run.update({ where: { id: peer.runId }, data: { goalBudgetRootRunId: seeded.runId } })
      await pipeline.enqueueRun(next.payload)
      await withRunExecutorFence(next.runId, async () => {
        assert.equal((await claimRunForExecution(pipeline.prisma, next.runId)).claimed, true)
        const continued = await loadRunContext(pipeline.prisma, next.payload)
        assert(continued)
        const successor = await createRunContextController(pipeline.deps, next.payload, continued)
        await successor.prepare([cover({ role: 'user', content: 'Continue the exact admitted work.' }, 'direct_prompt')])
        const oldTail = JSON.parse((await successor.execute({ action: 'evidence', evidenceId, offset: start },
          'inherited-original')).output)
        assert(oldTail.text.includes('TAIL Ω-009'))
        const oldDirectory = JSON.parse((await successor.execute({ action: 'evidence_directory' }, 'old-directory')).output)
        assert(oldDirectory.refs.length > 0)
        assert.equal(oldDirectory.count, oldDirectory.refs.length)
        const inheritedInline = JSON.parse((await successor.execute({ action: 'evidence',
          evidenceId: child.evidenceRef, parentEvidenceId: parent.evidenceRef, offset: start },
        'inherited-inline')).output)
        assert(inheritedInline.text.includes('TAIL Ω-009'))
        const inheritedDirectory = JSON.parse((await successor.execute({ action: 'evidence_directory',
          parentEvidenceId: parent.evidenceRef }, 'inherited-inline-directory')).output)
        assert.deepEqual(inheritedDirectory, directory)
        const forged = await retainContextEvidence({ investigations: [], prisma: pipeline.prisma, runId: next.runId,
          payload: { toolCallId: workerKey, workerEvidence },
          sourceReceipts: [currentContextSourceReceipt(continued)] })
        await assert.rejects(successor.execute({ action: 'evidence', evidenceId: child.evidenceRef,
          parentEvidenceId: forged }, 'forged-origin'), /not returned/)
        await assert.rejects(successor.execute({ action: 'evidence', evidenceId: child.evidenceRef,
          parentEvidenceId: wrong }, 'inherited-wrong-key'), /not returned/)
        const otherProject = await pipeline.prisma.project.create({ data: {
          organizationId: scope.organizationId, name: 'Moved source team' } })
        const otherTeam = await pipeline.prisma.team.create({ data: { projectId: otherProject.id, name: 'Other team' } })
        const otherChannel = await pipeline.prisma.channel.create({ data: { organizationId: scope.organizationId,
          projectId: otherProject.id, teamId: otherTeam.id, slug: `other-${otherTeam.id}`, label: 'Other room' } })
        const otherThread = await pipeline.prisma.thread.create({ data: { channelId: otherChannel.id } })
        const original = await pipeline.prisma.message.findUniqueOrThrow({ where: { id: seeded.messageId } })
        const moved = await pipeline.prisma.message.update({ where: { id: seeded.messageId },
          data: { threadId: otherThread.id } })
        assert.equal(moved.content, original.content, 'source bytes and their hash did not change')
        const authorize = (receipts: Parameters<typeof authorizeContextSources>[3]) =>
          authorizeContextSources(pipeline.deps, next.payload, continued, receipts)
        await assert.rejects(readContextEvidence({ prisma: pipeline.prisma, runId: seeded.runId,
          evidenceId, authorize }), /revoked/)
        await assert.rejects(readInheritedContextEvidence({ prisma: pipeline.prisma, runId: next.runId,
          contextKey: 'root', scope: runContextScope(next.payload, continued), evidenceId, authorize }), /revoked/)
        await assert.rejects(successor.prepare([cover({ role: 'user', content: 'Continue the exact admitted work.' },
          'direct_prompt')]), /revoked/)
        await assert.rejects(context.admitProviderContext!([cover({ role: 'user', content: original.content },
          'direct_prompt')]), /revoked/)
        await pipeline.prisma.message.update({ where: { id: seeded.messageId }, data: { threadId: original.threadId } })
        assert.equal(typeof await readInheritedContextEvidence({ prisma: pipeline.prisma, runId: next.runId,
          contextKey: 'root', scope: runContextScope(next.payload, continued), evidenceId, authorize }), 'object')
      })
      await withRunExecutorFence(peer.runId, async () => {
        assert.equal((await claimRunForExecution(pipeline.prisma, peer.runId)).claimed, true)
        const separate = await loadRunContext(pipeline.prisma, peer.payload)
        assert(separate)
        const sibling = await createRunContextController(pipeline.deps, peer.payload, separate)
        await sibling.prepare([cover({ role: 'user', content: 'A separate assignment under the same technical root.' },
          'direct_prompt')])
        await assert.rejects(sibling.execute({ action: 'evidence', evidenceId }, 'peer-original'), /absent/)
        await assert.rejects(sibling.execute({ action: 'evidence', evidenceId: child.evidenceRef,
          parentEvidenceId: parent.evidenceRef }, 'peer-inline'), /absent/)
      })
      await pipeline.prisma.message.update({ where: { id: seeded.messageId }, data: { deletedAt: new Date() } })
      await assert.rejects(controller.execute(pastEnd, 'revoked-range'), /revoked/)
      await assert.rejects(controller.execute({ action: 'evidence', evidenceId, offset: start }, 'revoked'), /revoked/)
    })
  } finally {
    try { await cleanupScope(pipeline.prisma, pipeline.pool, scope, runIds) }
    finally { await pipeline.stop() }
  }
})

runDatabaseTest('retained explicitly shared posts require their original live room grant', async () => {
  const pipeline = await startMockPipeline({ workers: 0 })
  const scope = await seedScope(pipeline.prisma, 'shared-archive')
  const seeded = await seedRun(pipeline.prisma, scope, 'Use the shared post.')
  const sharer = await pipeline.prisma.user.create({ data: { displayName: 'Archive sharer',
    email: `archive-${seeded.runId}@example.test` } })
  try {
    await pipeline.prisma.organizationMember.create({ data: { organizationId: scope.organizationId,
      userId: sharer.id, role: 'member' } })
    await pipeline.prisma.teamMember.create({ data: { teamId: scope.teamId, userId: sharer.id, role: 'member' } })
    const privateRoom = await pipeline.prisma.channel.create({ data: { organizationId: scope.organizationId,
      projectId: scope.projectId, teamId: scope.teamId, label: 'Private source', slug: `private-${seeded.runId}`,
      visibility: 'private', members: { create: { userId: sharer.id } } } })
    const basis = [{ scopeType: 'channel' as const, scopeId: privateRoom.id }]
    const privateSources = [{ sourceAuthorUserId: sharer.id, sourceChannelId: privateRoom.id }]
    const post = await pipeline.prisma.message.create({ data: { threadId: seeded.threadId, role: 'assistant',
      agentId: scope.agentId, content: 'An explicitly shared original.',
      basisScopes: { create: { organizationId: scope.organizationId, ...basis[0]! } },
      disclosureSources: { create: { organizationId: scope.organizationId, ...privateSources[0]! } } } })
    await grantMessageDisclosure(pipeline.prisma, { messageId: post.id, expectedContent: post.content,
      organizationId: scope.organizationId, userId: sharer.id })
    await withRunExecutorFence(seeded.runId, async () => {
      assert.equal((await claimRunForExecution(pipeline.prisma, seeded.runId)).claimed, true)
      const context = await loadRunContext(pipeline.prisma, seeded.payload)
      assert(context)
      const receipt = { ...currentContextSourceReceipt(context), basis, privateSources, sharedScopes: basis,
        versions: [{ kind: 'message' as const, id: post.id, version: '1', hash: hashJsonValue(post.content),
          sharedIntoChannelId: scope.channelId, sharedByUserId: sharer.id }] }
      receipt.source = { id: `shared-post:${post.id}`, version: '1', hash: contextSourceReceiptHash(receipt) }
      const evidenceId = await retainContextEvidence({ investigations: [], prisma: pipeline.prisma, runId: seeded.runId,
        payload: { content: post.content }, sourceReceipts: [receipt] })
      const read = () => readContextEvidence({ prisma: pipeline.prisma, runId: seeded.runId, evidenceId,
        authorize: receipts => authorizeContextSources(pipeline.deps, seeded.payload, context, receipts) })
      assert.deepEqual(await read(), { content: post.content })
      await pipeline.prisma.disclosureGrant.deleteMany({ where: { messageId: post.id } })
      await assert.rejects(read(), /share was revoked/)
    })
  } finally {
    try {
      await cleanupScope(pipeline.prisma, pipeline.pool, scope, [seeded.runId])
      await pipeline.prisma.user.delete({ where: { id: sharer.id } })
    } finally { await pipeline.stop() }
  }
})

runDatabaseTest('archive pages disclose only validated rows and revalidate replayed cursors', async () => {
  const pipeline = await startMockPipeline({ workers: 0 })
  const scope = await seedScope(pipeline.prisma, 'directory-authority')
  const seeded = await seedRun(pipeline.prisma, scope, 'Inspect only readable evidence.')
  try {
    await withRunExecutorFence(seeded.runId, async () => {
      assert.equal((await claimRunForExecution(pipeline.prisma, seeded.runId)).claimed, true)
      const context = await loadRunContext(pipeline.prisma, seeded.payload)
      assert(context)
      const records = []
      for (const content of ['First original.', 'Second original.']) {
        const message = await pipeline.prisma.message.create({ data: { threadId: seeded.threadId,
          role: 'user', userId: scope.userId, content } })
        const receipt = { ...currentContextSourceReceipt(context), versions: [{ kind: 'message' as const,
          id: message.id, version: '1', hash: hashJsonValue(content) }] }
        receipt.source = { id: `directory-source:${message.id}`, version: '1', hash: contextSourceReceiptHash(receipt) }
        const id = await retainContextEvidence({ investigations: [], prisma: pipeline.prisma, runId: seeded.runId,
          contextKey: 'directory-fixture', payload: { content }, sourceReceipts: [receipt] })
        records.push({ id, messageId: message.id })
      }
      records.sort((left, right) => left.id < right.id ? -1 : 1)
      const first = records[0]!
      const second = records[1]!
      const input = { prisma: pipeline.prisma, where: { runId: seeded.runId, contextKey: 'directory-fixture' },
        limit: 1, authorize: (receipts: Parameters<typeof authorizeContextSources>[3]) =>
          authorizeContextSources(pipeline.deps, seeded.payload, context, receipts) }
      const page = await listContextEvidencePage(input)
      assert.deepEqual(page, { refs: [first.id], count: 1, countScope: 'page', nextCursor: first.id })
      await pipeline.prisma.message.update({ where: { id: second.messageId }, data: { deletedAt: new Date() } })
      assert.deepEqual(await listContextEvidencePage(input), page,
        'unreadable later evidence cannot affect the disclosed count or continuation probe')
      await assert.rejects(listContextEvidencePage({ ...input, cursor: first.id }), /revoked/)
      await pipeline.prisma.message.update({ where: { id: first.messageId }, data: { deletedAt: new Date() } })
      await assert.rejects(listContextEvidencePage({ ...input, cursor: first.id }), /revoked/)
      await pipeline.prisma.message.updateMany({ where: { id: { in: records.map(row => row.messageId) } },
        data: { deletedAt: null } })
      await pipeline.prisma.runContextEvidence.update({ where: { id: first.id },
        data: { contentHash: '0'.repeat(64) } })
      await assert.rejects(listContextEvidencePage({ ...input, cursor: first.id }), /hash changed/)
      await assert.rejects(listContextEvidencePage(input), /hash changed/)
    })
  } finally {
    try { await cleanupScope(pipeline.prisma, pipeline.pool, scope, [seeded.runId]) }
    finally { await pipeline.stop() }
  }
})
