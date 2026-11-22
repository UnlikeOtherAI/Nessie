import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { BriefWorkspace } from '../src/components/features/deep-water/BriefWorkspace.js'
import { editsPayload, effectiveBrief, withSettingEdit } from '../src/components/features/deep-water/brief-edits.js'
import { briefPlans, reviveBriefPlans } from '../src/components/features/deep-water/brief-plans.js'
import { render } from './deep-water-render-fixture.js'
import { REQUESTER, researchBrief } from './deep-water-research-fixtures.js'

const pendingLaunch = {
  actionId: '80000000-0000-4000-8000-000000000003',
  error: null,
  kind: 'launch',
  since: '2026-09-23T09:05:00.000Z',
} as const

const workspace = (brief: ReturnType<typeof researchBrief>) => render(createElement(BriefWorkspace, {
  brief, meUserId: REQUESTER, onStartAgain: null, shownIn: 'its_conversation',
}))

test('a persisted pending launch blocks edits and another start despite stale draft permissions', () => {
  const doc = workspace(researchBrief({ pendingAction: pendingLaunch }))
  assert.equal(doc.querySelector('textarea'), null)
  assert.equal(doc.querySelector('[data-testid="research-brief-plans"]'), null)
  assert.equal(doc.querySelector('[data-testid="research-brief-pillars"] input'), null)
  assert.equal(doc.querySelector('[data-setting="chapterDepth"] select'), null)
  assert.ok([...doc.querySelectorAll('[data-testid="research-brief-questions"] button')]
    .every((button) => button.hasAttribute('disabled')))
  const start = [...doc.querySelectorAll('button')].find((button) => button.textContent === 'Starting…')
  assert.ok(start)
  assert.equal(start.hasAttribute('disabled'), true)
})

test('plan options use the current sections, source settings and forecast from the planner', () => {
  const brief = researchBrief()
  const doc = workspace(brief)
  const comparison = doc.querySelector('[data-testid="research-brief-plans"]')!
  assert.equal(comparison.querySelectorAll('input[type="radio"]').length, 3)
  assert.match(comparison.textContent!, /Field trials, Government statistics/)
  const plans = briefPlans(brief, {})!
  assert.deepEqual(editsPayload(brief, plans.options.working), {})
  assert.deepEqual(effectiveBrief(brief, plans.options.section).pillars, [brief.pillars[0]])
  assert.equal(effectiveBrief(brief, plans.options.dates).settings.recency, 'month')
  const readOnly = workspace({ ...brief, viewer: { ...brief.viewer, canEdit: false, canStart: false } })
  assert.equal(readOnly.querySelector('[data-testid="research-brief-plans"]'), null)
})

test('three distinct, launchable choices are available even for a single chapter and restricted dates', () => {
  const brief = researchBrief({ pillars: ['First-hand accounts'] })
  const edits = withSettingEdit(brief, {}, 'recency', 'day')
  const plans = briefPlans(brief, edits)!
  const choices = Object.values(plans.options).map(option => editsPayload(brief, option))
  assert.equal(new Set(choices.map(choice => JSON.stringify(choice))).size, 3)
  assert.equal(effectiveBrief(brief, plans.options.dates).settings.recency, 'any')
  assert.equal(briefPlans(brief, { pillars: ['  '] }), null)
  assert.equal(briefPlans({ ...brief, revision: null }, edits), null)
})

test('reload keeps independent edits and a newer revision uses the new plan data', () => {
  const brief = researchBrief()
  const plans = briefPlans(brief, {})!
  const selected = { ...plans, selected: 'section' as const }
  const edited = { ...selected.options.section, pillars: ['Operating costs'] }
  const updated = briefPlans(brief, edited, reviveBriefPlans(JSON.parse(JSON.stringify(selected))))!
  assert.deepEqual(updated.options.section.pillars, ['Operating costs'])
  assert.deepEqual(effectiveBrief(brief, updated.options.working).pillars, brief.pillars)
  assert.equal(reviveBriefPlans({ ...selected, selected: 'elsewhere' }), undefined)
  const newer = { ...brief, revision: 3, pillars: ['Maintenance', 'Repair'] }
  const fresh = briefPlans(newer, {}, updated)!
  assert.equal(fresh.revision, 3)
  assert.deepEqual(fresh.options.section.pillars, ['Maintenance'])
})

test('a refused launch restores the reply and settings controls', () => {
  const doc = workspace(researchBrief({
    pendingAction: { ...pendingLaunch, error: { code: 'unavailable', message: 'Try again in a moment.' } },
  }))
  assert.ok(doc.querySelector('textarea'))
  assert.ok(doc.querySelector('[data-testid="research-brief-pillars"] input'))
  assert.ok(doc.querySelector('[data-setting="chapterDepth"] select'))
  assert.equal([...doc.querySelectorAll('button')].some((button) => button.textContent === 'Starting…'), false)
})
