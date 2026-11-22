import assert from 'node:assert/strict'
import test from 'node:test'
import { claimCheckpointForRun } from '@nessie/team-admin'
import { parseRunId } from '@nessie/schemas'
import type { LoopResult } from '../agentic-loop.js'
import type { LoopResumeState } from '../loop-resume.js'
import { prepareApprovalSuspend } from './approval-suspend.js'
import { buildCheckpointInjection, loadClaimedNarrativeCheckpoint } from './checkpoint.js'
import { investigationFollowup } from './investigation-followup.js'
import { investigationReceipts, restoreInvestigations, revalidateInvestigation } from './investigation-receipts.js'
import { admitNarrativeInvestigations, readNarrativeAncestry, readNarrativeSources } from './narrative-investigation.js'
import { narrativeFixture } from './narrative-investigation.fixture.js'
import type { RunInference } from './run-inference.js'
import { handleRunLoopOutcome } from './run-outcome.js'
import { prepareRunPause, prepareRunStop } from './run-stop.js'

const summary = 'October orders were 623.'
const inference = { runUtility: async () => ({ invocations: [], outputText: '## State\n' + summary }) } as unknown as RunInference
const loopResult = { finalText: summary, messages: [{ role: 'assistant', content: summary }], iterations: 2,
  totalTokensUsed: 10, totalCostCents: 0, toolCallsUsed: 1, wallclockMs: 30 } as LoopResult
const stop = { goal: 'Explain orders', hadPartialText: true, priorGeneration: 0, loopResult, inference, invocationSink: [] }
const secondRun = '88888888-0000-4000-8000-000000000002'
const thirdRun = '88888888-0000-4000-8000-000000000003'

test('a steered chart survives Pause, approval and budget handoffs only while its value and room audience match', async t => {
  const h = await narrativeFixture(t)
  const { context, deps, payload } = h
  context.assertInvestigationCurrent = () => revalidateInvestigation(deps, payload, context)
  const turns = await h.arrivals.deliver(messages => ({ messages } as LoopResumeState))
  assert.ok(turns.some(turn => turn.content?.includes('623')))
  const evidence = investigationReceipts(context.investigationCitations)
  assert.deepEqual(evidence.map(r => r.questionId), [h.steer])
  const pause = await prepareRunPause(deps, payload, context, stop)
  assert.ok(pause.runStopMetadata.continuable)
  const first = h.checkpoints.get(context.run.id)!
  assert.match(first.note, /623/)
  assert.deepEqual(first.sources, { version: 1, links: [], investigationReceipts: evidence })

  const continueFrom = async (runId: string) => {
    const parent = context.run.id
    assert.ok(await claimCheckpointForRun(deps.prisma, h.checkpoints.get(parent)!, runId, async receipts => {
      await revalidateInvestigation(deps, payload, context, receipts)
      return true
    }))
    context.run = { ...context.run, continuationOfRunId: parent, id: runId }
    payload.runId = parseRunId(runId)
    delete context.investigationCitations
    delete context.inheritedInvestigationReceipts
  }
  const load = () => loadClaimedNarrativeCheckpoint(deps, payload, context)
  await continueFrom(secondRun)
  h.chart.audienceGrant = false
  await assert.rejects(load, /no longer readable/)
  assert.equal(context.investigationCitations, undefined)
  h.chart.audienceGrant = true
  await h.setValue(624)
  await assert.rejects(load, /changed/)
  await h.setValue(623)
  const paused = await load()
  assert.ok(paused)
  assert.match(buildCheckpointInjection(paused), /October orders were 623/)
  assert.deepEqual(context.inheritedInvestigationReceipts, evidence)
  assert.deepEqual(investigationReceipts(context.investigationCitations), evidence)
  const mark = h.activity.length
  await h.callbacks.onTextDelta(summary)
  assert.equal(h.activity.length, mark)

  // The successor has no steering claims of its own. Its snapshot must still contain the inherited question.
  Object.assign(deps.prisma.taskEvent, { findMany: async () => [] })
  await restoreInvestigations(deps, payload, context, { investigationReceipts: evidence })
  for (const snapshot of [undefined, { investigationReceipts: [] },
    { investigationReceipts: [{ ...evidence[0]!, evidenceHash: 'a'.repeat(64) }] }]) {
    await assert.rejects(restoreInvestigations(deps, payload, context, snapshot), /could not be verified/)
  }
  const plan = await prepareApprovalSuspend(deps, context, { ...stop, lastAssistantText: summary,
    messages: loopResult.messages, approval: { id: 'approval', toolName: 'send',
      notice: { version: 1, key: 'approval_tool', partial: false, toolName: 'send' } } })
  const approved = h.checkpoints.get(plan.checkpointId)!
  assert.equal(approved.reason, 'approval_required')
  assert.deepEqual(readNarrativeSources(approved.sources).investigationReceipts, evidence)
  await continueFrom(thirdRun)
  h.chart.audienceGrant = false
  await assert.rejects(load, /no longer readable/)
  h.chart.audienceGrant = true
  const inherited = await readNarrativeAncestry(deps, context)
  await admitNarrativeInvestigations(deps, payload, context, inherited)
  assert.deepEqual(inherited, evidence)
  assert.match(buildCheckpointInjection((await load())!), /623/)
  const budget = await prepareRunStop(deps, payload, context, { ...stop, priorGeneration: 2,
    loopResult: { ...loopResult, exhaustedBudget: 'root_allowance' } })
  const stopped = h.checkpoints.get(budget.checkpointId!)!
  assert.deepEqual(readNarrativeSources(stopped.sources).investigationReceipts, evidence)
  await h.setValue(700)
  await assert.rejects(handleRunLoopOutcome(deps, payload, context, {
    loopResult,
  } as Parameters<typeof handleRunLoopOutcome>[3]), /changed/)
  await assert.rejects(prepareApprovalSuspend(deps, context, { ...stop, lastAssistantText: summary,
    messages: loopResult.messages, approval: { id: 'later', toolName: 'send',
      notice: { version: 1, key: 'approval_tool', partial: false, toolName: 'send' } } }), /changed/)
  assert.equal(h.checkpoints.get(thirdRun)!.reason, stopped.reason)
  const completedAt = new Date().toISOString()
  const followup = await investigationFollowup(deps, {
    source: payload, responseText: summary, completedAt, iterations: 2, toolCallsUsed: 1,
    planId: secondRun, rootStepId: thirdRun, investigationReceipts: [],
    delivery: { kind: 'message', content: summary, restricted: false, role: 'assistant',
      messageId: payload.messageId, createdAt: completedAt, authoredByOwner: false },
  }, context)
  assert.equal(await followup.currentAnswer(), '')
  assert.ok(followup.delivery.kind === 'message' && followup.delivery.restricted && !followup.delivery.content)
  // Restarting a successor that stopped before writing a note still carries its parent's narrative evidence.
  context.run.continuationOfRunId = null
  context.run.restartOfRunId = thirdRun
  context.run.id = 'restart'
  h.checkpoints.delete(thirdRun)
  assert.deepEqual(await readNarrativeAncestry(deps, context), evidence)
  approved.consumedByRunId = null
  await assert.rejects(readNarrativeAncestry(deps, context), /could not be verified/)
  approved.consumedByRunId = thirdRun
  context.run.id = thirdRun
  context.run.continuationOfRunId = secondRun
  context.run.restartOfRunId = null
  approved.sources = [] // Legacy URL arrays cannot attest that the note or its working context used no selection.
  await assert.rejects(load, /could not be verified/)
  await assert.rejects(readNarrativeAncestry(deps, context), /could not be verified/)
})

test('legacy, oversized and malformed narrative provenance cannot attest an empty selection', () => {
  const receipt = { questionId: secondRun, sourceMessageId: thirdRun, evidenceHash: 'a'.repeat(64) }
  for (const sources of [null, [], { version: 1, links: [] }, { version: 1, links: [], investigationReceipts: null },
    ...[[receipt, receipt], Array(65).fill(receipt), [{ ...receipt, url: 'https://forged.example' }]]
      .map(investigationReceipts => ({ version: 1, links: [], investigationReceipts }))]) {
    assert.throws(() => readNarrativeSources(sources), /could not be verified/)
  }
})
