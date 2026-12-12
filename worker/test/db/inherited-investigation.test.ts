import assert from 'node:assert/strict'
import { PrismaClient } from '@prisma/client'
import { runDatabaseTest } from './support.js'
import { seedRun, seedScope } from '../../test-harness/pipeline.js'
import { fixtureAtRestKeyRing } from '../../src/run/at-rest-key-ring.fixture.js'
import { parseRunId } from '@nessie/schemas'
import type { LoopResumeState } from '../../src/run/loop-resume.js'
import { createRunContextController } from '../../src/run/execute/context-controller.js'
import { assertSnapshotIncludesView, inheritedInvestigationsForRun,
  investigationsForBlocks } from '../../src/run/execute/context-investigations.js'
import { readContextEvidence, readContextView } from '../../src/run/execute/context-state-store.js'
import { retainRunToolEvidence } from '../../src/run/execute/context-tool-evidence.js'
import { createCrashCheckpointWriter, loadCrashCheckpoint } from '../../src/run/execute/crash-checkpoint.js'
import { investigationReceipts, revalidateInvestigation } from '../../src/run/execute/investigation-receipts.js'
import { createIsolatedWorkerContextController } from '../../src/run/execute/isolated-worker-context.js'
import { claimRunForExecution, updateRunStatus, withRunExecutorFence } from '../../src/run/execute/lifecycle.js'
import { admitNarrativeInvestigations } from '../../src/run/execute/narrative-investigation.js'
import { narrativeFixture } from '../../src/run/execute/narrative-investigation.fixture.js'
import { coverProviderInputComponent } from '../../src/run/execute/provenanced-provider-input.js'
import type { RunInference } from '../../src/run/execute/run-inference.js'
import type { ExecutionDependencies } from '../../src/run/execute/types.js'

runDatabaseTest('Restart rechecks a steered chart after terminal cleanup deletes the failed run snapshot', async t => {
  const db = new PrismaClient()
  const scope = await seedScope(db, 'chart-restart')
  t.after(async () => {
    try {
      await db.organization.delete({ where: { id: scope.organizationId } })
      await db.user.delete({ where: { id: scope.userId } })
    } finally { await db.$disconnect() }
  })
  const run = await seedRun(db, scope, 'Review the monthly orders')
  const parentId = run.runId
  const h = await narrativeFixture(t, { ...scope, ...run })
  const { context } = h
  const payload = run.payload
  const chart = h.deps.prisma
  // The dashboard fixture owns the dataset and editable room grant. Run storage,
  // executor fencing, actor admission and terminal cleanup use PostgreSQL.
  const deps = { ...h.deps, atRestEncryptionKeyRing: fixtureAtRestKeyRing,
    prisma: { ...db, ...chart, $transaction: db.$transaction.bind(db),
    run: db.run, runContextEvidence: db.runContextEvidence, runWorkerContext: db.runWorkerContext,
    organization: db.organization, user: db.user, organizationMember: db.organizationMember,
    team: db.team, project: { ...chart.project, findMany: db.project.findMany.bind(db.project) },
    projectMember: db.projectMember, teamMember: db.teamMember, agent: db.agent,
    channelMember: db.channelMember,
  } } as unknown as ExecutionDependencies
  const request = coverProviderInputComponent({ role: 'user', content: 'Review the monthly orders' }, 'direct_prompt')
  const originalTool = await withRunExecutorFence(parentId, async () => {
    const claim = await claimRunForExecution(db, parentId)
    assert.ok(claim.claimed)
    const controller = await createRunContextController(deps, payload, context)
    const initial = await controller.prepare([request])
    const steered = await h.arrivals.deliver(messages => ({ messages, iterations: 1 } as LoopResumeState))
    assert.ok(steered.some(m => m.content?.includes('623')))
    const tools = retainRunToolEvidence(deps, context, {
      executeTool: async () => ({ success: true, inputSummary: 'Summarize October', output: 'October total: 623' }),
    })
    const result = await tools.executeTool('summarize', { orders: 623 }, 'october')
    assert.ok(result.evidenceRef)
    await controller.prepare([...initial, ...steered,
      coverProviderInputComponent({ role: 'assistant', content: null, toolCalls: [
        { toolName: 'summarize', toolCallId: 'october', arguments: { orders: 623 } },
      ] }, 'assistant_output'),
      coverProviderInputComponent({ role: 'tool', content: result.output, toolCallId: 'october' }, 'tool_result')])
    const snapshot = h.writes.at(-1)!
    assert.deepEqual(snapshot.investigationReceipts?.map(r => r.questionId), [h.steer])
    const writer = createCrashCheckpointWriter(db, { agentId: scope.agentId, organizationId: scope.organizationId,
      rootMessageId: null, runId: parentId, threadId: run.threadId, taskId: run.taskId },
    claim.token, fixtureAtRestKeyRing)
    assert.ok(await writer.write(snapshot))
    assert.ok(await loadCrashCheckpoint(db, parentId, fixtureAtRestKeyRing))
    await updateRunStatus(db, parentId, 'failed', null)
    assert.equal((await db.run.findUniqueOrThrow({ where: { id: parentId } })).status, 'failed')
    assert.equal(await db.runCheckpoint.count({ where: { runId: parentId } }), 0)
    assert.equal(await loadCrashCheckpoint(db, parentId, fixtureAtRestKeyRing), null)
    return result.evidenceRef
  })
  const view = (await readContextView(db, parentId))!
  const amendment = view.manifest.blocks.find(b => b.kind === 'amendment' && b.messages.some(m => m.content?.includes('623')))!
  const tool = view.manifest.blocks.find(b => b.messages.some(m => m.role === 'tool'))!
  const ordinary = view.manifest.blocks.find(b => b.kind === 'request')!
  const expected = investigationReceipts(context.investigationCitations)
  assert.deepEqual(investigationsForBlocks(view, [amendment]), expected)
  assert.deepEqual(investigationsForBlocks(view, [tool]), expected)
  assert.deepEqual(investigationsForBlocks(view, [ordinary]), [])
  assert.deepEqual(inheritedInvestigationsForRun(view), [], 'a working view cannot supply a missing local steering claim')
  assert.throws(() => assertSnapshotIncludesView(view, []), /could not be verified/)
  for (const investigations of [undefined, { ...view.investigations!, revision: 0 }]) {
    assert.throws(() => investigationsForBlocks({ ...view, investigations }, [tool]), /could not be verified/)
  }
  const { id: childId } = await db.run.create({ data: { agentId: scope.agentId,
    threadId: run.threadId, restartOfRunId: parentId } })
  context.run = { ...context.run, id: childId, restartOfRunId: parentId }
  payload.runId = parseRunId(childId)
  delete context.investigationCitations
  delete context.inheritedInvestigationReceipts
  const restart = () => createRunContextController(deps, payload, context)
  const archive = (evidenceId: string) => readContextEvidence({ prisma: db, runId: parentId,
    evidenceId, authorize: async () => {},
    authorizeInvestigations: refs => admitNarrativeInvestigations(deps, payload, context, refs) })
  h.chart.audienceGrant = false
  await assert.rejects(restart, /no longer readable/)
  await assert.rejects(() => archive(tool.evidenceRef!), /no longer readable/)
  await assert.rejects(() => archive(originalTool), /no longer readable/)
  assert.match(JSON.stringify(await archive(ordinary.evidenceRef!)), /Review the monthly orders/)
  h.chart.audienceGrant = true
  await h.setValue(624)
  await assert.rejects(restart, /changed/)
  assert.equal(context.investigationCitations, undefined)
  assert.equal(await readContextView(deps.prisma, childId), null)
  await h.setValue(623)
  await withRunExecutorFence(childId, async () => {
    assert.ok((await claimRunForExecution(db, childId)).claimed)
    const successor = await restart()
    const admitted = await successor.prepare([request])
    assert.ok(admitted.some(m => m.role === 'tool' && m.content?.includes('623')))
    assert.deepEqual(investigationReceipts(context.investigationCitations), expected)
    const successorView = (await readContextView(db, childId))!
    assert.deepEqual(inheritedInvestigationsForRun(successorView), expected)
    assertSnapshotIncludesView(successorView, expected)
    const inline = () => createIsolatedWorkerContextController(deps, payload, context,
      { workerKey: 'inspect-october', inference: {} as RunInference })
    const worker = await inline()
    const messages = await worker.controller.prepare([request])
    await worker.onCheckpoint({ messages, invocations: [], iterations: 1 } as LoopResumeState)
    assert.deepEqual((await inline()).resume?.investigationReceipts, expected)
    const mark = h.activity.length
    await h.callbacks.onTextDelta('October total: 623')
    assert.equal(h.activity.length, mark)
    h.chart.audienceGrant = false
    await assert.rejects(inline, /no longer readable/)
    await assert.rejects(() => successor.restore(), /no longer readable/)
    await assert.rejects(() => revalidateInvestigation(deps, payload, context), /no longer readable/)
  })
})
