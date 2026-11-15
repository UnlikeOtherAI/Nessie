import assert from 'node:assert/strict'
import test from 'node:test'
import { DEEP_WATER_DEFAULT_BRIEF_SETTINGS, toLedgerBriefSettings } from '@nessie/schemas'
import {
  briefAfterEdits, editsPayload, effectiveBrief, rebaseEdits, reviveBriefEdits, subtractEdits,
  withReportDetailEdit, withSettingEdit,
} from '../src/components/features/deep-water/brief-edits.js'
import { REPORT_DETAIL_OPTIONS, reportDetail } from '../src/components/features/deep-water/report-detail.js'
import { createIntentActionIds, type HeldActionId } from '../src/components/features/deep-water/intent-action-ids.js'

const brief = { lockedSettings: [], pillars: ['Evidence'], settings: DEEP_WATER_DEFAULT_BRIEF_SETTINGS }

test('Dissertation is highest detail and explicitly chooses both keys independently of acquisition', () => {
  assert.equal(REPORT_DETAIL_OPTIONS.at(-1), 'dissertation')
  for (const depth of ['light', 'standard', 'deep', 'heavy'] as const) {
    const current = { ...brief, settings: { ...brief.settings, depth, chapterDepth: 'exhaustive' as const } }
    const edits = withReportDetailEdit(current, {}, 'dissertation')
    assert.deepEqual(editsPayload(current, edits), {
      settings: { chapterDepth: 'exhaustive', reportLength: 'dissertation' },
    })
    const effective = effectiveBrief(current, edits)
    assert.equal(effective.settings.depth, depth)
    assert.equal(reportDetail(effective.settings), 'dissertation')
    assert.deepEqual([...effective.locked], ['chapterDepth', 'reportLength'])
  }
})

test('stored edits reload, survive planner conflicts and keep newer unsent choices', () => {
  const sent = withReportDetailEdit(brief, {}, 'dissertation')
  const restored = reviveBriefEdits(JSON.parse(JSON.stringify(sent)))
  assert.deepEqual(restored, sent)
  const next = { ...brief, settings: { ...brief.settings, chapterDepth: 'brief' as const } }
  const rebased = rebaseEdits(brief, next, restored)
  assert.deepEqual(rebased.edits, sent)
  assert.deepEqual(rebased.changed, ['report detail'])
  const newChoice = withReportDetailEdit(brief, restored, 'detailed')
  assert.deepEqual(subtractEdits(newChoice, sent), newChoice)
  const applied = briefAfterEdits(brief, sent)
  assert.deepEqual(rebaseEdits(brief, applied, restored).edits, {})
  const planner = { ...applied, settings: { ...applied.settings!, reportLength: 'standard' as const } }
  // Report length has no row of its own: the row a person sees change is Report detail.
  assert.deepEqual(rebaseEdits(applied, planner, {}).changed, ['report detail'])
  assert.equal(reportDetail(effectiveBrief(planner, {}).settings), 'exhaustive')
  const both = { ...planner, settings: { ...planner.settings!, chapterDepth: 'brief' as const } }
  assert.deepEqual(rebaseEdits(applied, both, {}).changed, ['report detail'])
})

test('returning to the preset DeepWater holds and still decides is not a choice', () => {
  const own = reportDetail(brief.settings)
  assert.deepEqual(withReportDetailEdit(brief, {}, own), {})
  assert.deepEqual(withReportDetailEdit(brief, withReportDetailEdit(brief, {}, 'dissertation'), own), {})
})

test('other presets reset composition; release clears both locks and keeps unrelated local changes', () => {
  const dissertation = briefAfterEdits(brief, withReportDetailEdit(brief, {}, 'dissertation'))
  for (const value of ['brief', 'standard', 'detailed', 'exhaustive'] as const) {
    const edits = withReportDetailEdit(dissertation, {}, value)
    assert.equal(effectiveBrief(dissertation, edits).settings.reportLength, 'standard')
    assert.equal(reportDetail(effectiveBrief(dissertation, edits).settings), value)
  }
  const unsent = withSettingEdit(dissertation, {}, 'depth', 'light')
  const released = withReportDetailEdit(dissertation, unsent, null)
  assert.deepEqual(editsPayload(dissertation, released), {
    settings: { depth: 'light', chapterDepth: null, reportLength: null },
  })
  assert.deepEqual([...effectiveBrief(dissertation, released).locked], ['depth'])
  assert.deepEqual(withReportDetailEdit(brief, withReportDetailEdit(brief, {}, 'dissertation'), null), {})
  for (const key of ['chapterDepth', 'reportLength'] as const) {
    const partial = { ...dissertation, lockedSettings: [key] }
    assert.deepEqual(editsPayload(partial, withReportDetailEdit(partial, {}, null)), { settings: { [key]: null } })
  }
})

test('launch and retry identity include composition while summary remains a separate launch choice', () => {
  let held: HeldActionId | null = null
  let serial = 0
  const store = { get: () => held, set: (value: HeldActionId | null) => { held = value } }
  const mint = () => String(++serial)
  const edits = withReportDetailEdit(brief, {}, 'dissertation')
  const full = { revision: 2, ...editsPayload(brief, edits) }
  const ids = createIntentActionIds(mint, store)
  const first = ids.take(full)
  ids.settle(true)
  const restored = createIntentActionIds(mint, store)
  assert.equal(restored.take(JSON.parse(JSON.stringify(full))), first)
  const summary = { ...full, outputTier: 'summary' }
  assert.notEqual(restored.take(summary), first)
  assert.deepEqual(toLedgerBriefSettings(summary.settings!), {
    chapter_depth: 'exhaustive', report_length: 'dissertation',
  })
  const next = { revision: 2, ...editsPayload(brief, withReportDetailEdit(brief, edits, 'exhaustive')) }
  assert.notEqual(restored.take(next), first)
})
