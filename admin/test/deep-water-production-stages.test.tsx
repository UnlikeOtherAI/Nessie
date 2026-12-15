import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import type { DeepWaterResearchRunView, DeepWaterResearchStage } from '@nessie/schemas'
import { ResearchRunOutcome } from '../src/components/features/deep-water/ResearchRunOutcome.js'
import { researchStatusLabel } from '../src/components/features/deep-water/research-presentation.js'
import { completedRun, REQUESTER, researchRun } from './deep-water-research-fixtures.js'
import { render, texts } from './deep-water-render-fixture.js'

const stages = (states: DeepWaterResearchStage['state'][]): DeepWaterResearchStage[] =>
  (['setup', 'search', 'research', 'summary', 'final_report'] as const)
    .map((id, index) => ({ id, state: states[index]! }))
const summary = { spaceId: '50000000-0000-4000-8000-000000000001', pageId: '50000000-0000-4000-8000-000000000003' }
const outcome = (run: DeepWaterResearchRunView, actionsOnly = false) => render(createElement(ResearchRunOutcome, {
  actionsOnly, meUserId: REQUESTER, onStartAgain: null, run, shownIn: 'its_conversation',
}))

test('the production outcome renders actual overlapping stages and opens a saved summary during final compilation', () => {
  const run = researchRun({ status: 'running', summary,
    stages: stages(['completed', 'completed', 'completed', 'active', 'active']) })
  const doc = outcome(run)
  assert.deepEqual(texts(doc, '[data-stage] > span:nth-child(2)').map((text) => text.split(':')[0]),
    ['Setup', 'Search', 'Research', 'Compile summary', 'Compile final report'])
  assert.deepEqual([...doc.querySelectorAll('[aria-current="step"]')].map((node) => node.getAttribute('data-stage')),
    ['summary', 'final_report'])
  assert.equal(doc.querySelectorAll('[data-state="completed"]').length, 3)
  assert.equal(researchStatusLabel(run.status, run.stages), 'Compiling final report')
  const link = doc.querySelector('[data-stage="summary"] a')
  assert.equal(link?.textContent, 'Open summary')
  assert.equal(link?.getAttribute('href'), `/knowledge-base?spaceId=${summary.spaceId}&pageId=${summary.pageId}`)
})

test('saved summary survives later failure or cancellation, including actions beside a notice', () => {
  for (const status of ['failed', 'cancelled'] as const) {
    const run = researchRun({ status, summary,
      stages: stages(['completed', 'completed', 'completed', 'completed', status === 'failed' ? 'failed' : 'stopped']) })
    for (const actionsOnly of [false, true]) {
      const doc = outcome(run, actionsOnly)
      assert.deepEqual(texts(doc, 'a'), ['Open summary'])
      assert.equal(doc.querySelectorAll('[aria-current="step"]').length, 0)
      assert.equal(doc.querySelectorAll('[data-testid="research-stages"]').length, actionsOnly ? 0 : 1)
    }
    assert.equal(researchStatusLabel(status, run.stages), status === 'failed' ? 'Didn’t finish' : 'Cancelled')
  }
})

test('summary-only completion has four stages, one document doorway and no claim of a failed full report', () => {
  const run = completedRun({ outputTier: 'summary', reportKind: 'summary', summary, report: summary,
    stages: stages(['completed', 'completed', 'completed', 'completed', 'skipped']) })
  const doc = outcome(run)
  assert.equal(doc.querySelectorAll('[data-stage]').length, 4)
  assert.equal(doc.querySelector('[data-stage="final_report"]'), null)
  assert.deepEqual(texts(doc, 'a'), ['Open summary'])
  assert.doesNotMatch(doc.body.textContent ?? '', /full report could not be written/)
})

test('a completed full report keeps both saved documents beside their respective stages', () => {
  const doc = outcome(completedRun({ summary,
    stages: stages(['completed', 'completed', 'completed', 'completed', 'completed']) }))
  assert.deepEqual(texts(doc, '[data-stage="summary"] a'), ['Open summary'])
  assert.deepEqual(texts(doc, '[data-stage="final_report"] a'), ['Open the full report in Documents'])
  assert.equal(doc.querySelectorAll('a').length, 2)
})

test('stage rows retain the provider step note, count and measured percentage', () => {
  const progress = { at: '2026-09-23T09:30:00.000Z', note: 'Finished chapter 3 of 8',
    percent: 38, phase: 'writing_report' as const, sourcesFound: 31 }
  const doc = outcome(researchRun({ status: 'running', progress,
    stages: stages(['completed', 'completed', 'completed', 'completed', 'active']) }))
  assert.match(doc.querySelector('[aria-live="polite"]')?.textContent ?? '', /Finished chapter 3 of 8/)
  assert.equal(doc.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow'), '38')
  assert.match(doc.querySelector('[data-testid="research-progress-facts"]')?.textContent ?? '', /31 sources found/)
  const done = outcome(completedRun({ progress, stages: stages(['completed', 'completed', 'completed', 'completed', 'completed']) }))
  assert.equal(done.querySelector('[role="progressbar"]'), null)
  assert.doesNotMatch(done.body.textContent ?? '', /Finished chapter 3 of 8/)
})

test('result notices retain both document doorways and empty stages cannot hide them', () => {
  for (const stageList of [null, [], stages(['completed', 'completed', 'completed', 'completed', 'completed'])]) {
    const run = { ...completedRun({ summary }), stages: stageList }
    const doc = outcome(run, true)
    assert.deepEqual(texts(doc, 'a'), ['Open summary', 'Open the full report in Documents'])
    if (!stageList?.length) assert.deepEqual(texts(outcome(run), 'a'), ['Open summary', 'Open the full report in Documents'])
  }
})
