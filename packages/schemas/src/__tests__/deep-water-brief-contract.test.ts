import assert from 'node:assert/strict'
import test from 'node:test'

import {
  CreateDeepWaterBriefRequestSchema,
  DEEP_WATER_DEFAULT_BRIEF_SETTINGS,
  DEEP_WATER_LANGUAGE_CODES,
  DEEP_WATER_OUTPUT_LANGUAGES,
  DeepWaterBriefActionSchema,
  DeepWaterBriefInputSchema,
  DeepWaterBriefReplyRequestSchema,
  DeepWaterBriefSettingsEditSchema,
  DeepWaterBriefSettingsSchema,
  DeepWaterBriefSettingsSeedSchema,
  DeepWaterScopeStartToolArgsSchema,
  LedgerScopeBriefSchema,
  StartDeepWaterBriefRequestSchema,
  deepWaterScopeStartLedgerArgs,
  toLedgerBriefSettings,
} from '../index.js'

const actionId = '0b5f2f1e-6a1e-4c55-9d52-2a4b1e0c6a04'
const opening = { actionId, origin: { kind: 'personal' }, topic: 'Výzkum tepelných čerpadel' }

const wireBrief = (settings: Record<string, unknown>, lockedSettings: string[] = []) => ({
  state: 'drafting',
  revision: 1,
  topic: opening.topic,
  pillars: ['Náklady'],
  settings: { ...toLedgerBriefSettings(DEEP_WATER_DEFAULT_BRIEF_SETTINGS), ...settings },
  locked_settings: lockedSettings,
  open_questions: [],
  ready: true,
})

test('duplicate source languages fail before a person or agent can dispatch a brief', () => {
  const languages = ['cs', 'de', 'cs']
  assert.equal(CreateDeepWaterBriefRequestSchema.safeParse({ ...opening, settings: { languages } }).success, false)
  assert.equal(
    DeepWaterScopeStartToolArgsSchema.safeParse({ topic: opening.topic, settings: { languages } }).success, false,
  )
  assert.equal(DeepWaterBriefReplyRequestSchema.safeParse({
    actionId, message: 'Přidej německé zdroje', baseRevision: 1, settings: { languages },
  }).success, false)
  assert.equal(StartDeepWaterBriefRequestSchema.safeParse({
    actionId, revision: 1, settings: { languages },
  }).success, false)
  assert.equal(LedgerScopeBriefSchema.safeParse(wireBrief({ languages })).success, false)
})

test('all supported source languages round-trip without changing order or adding a report language', () => {
  const languages = [...DEEP_WATER_LANGUAGE_CODES].reverse()
  const person = CreateDeepWaterBriefRequestSchema.parse({ ...opening, settings: { languages } })
  const agent = DeepWaterScopeStartToolArgsSchema.parse({ topic: opening.topic, settings: { languages } })
  assert.deepEqual(person.settings, { languages })
  assert.deepEqual(agent.settings, { languages })
  assert.deepEqual(toLedgerBriefSettings(person.settings ?? {}), { languages })
  const brief = LedgerScopeBriefSchema.parse(wireBrief({ languages }, ['languages']))
  assert.deepEqual(brief.settings.languages, languages)
  assert.equal(brief.settings.outputLanguage, 'en')
  assert.deepEqual(brief.lockedSettings, ['languages'])
})

test('every report language is independent of the source languages', () => {
  for (const outputLanguage of DEEP_WATER_OUTPUT_LANGUAGES) {
    const person = CreateDeepWaterBriefRequestSchema.parse({ ...opening, settings: { outputLanguage } })
    const agent = DeepWaterScopeStartToolArgsSchema.parse({
      topic: opening.topic, settings: { output_language: outputLanguage },
    })
    assert.deepEqual(person.settings, { outputLanguage })
    assert.deepEqual(agent.settings, person.settings)
    const brief = LedgerScopeBriefSchema.parse(wireBrief({ output_language: outputLanguage }, ['output_language']))
    assert.equal(brief.settings.outputLanguage, outputLanguage)
    assert.deepEqual(brief.settings.languages, [])
    assert.deepEqual(brief.lockedSettings, ['outputLanguage'])
  }
  assert.equal(DeepWaterBriefSettingsSeedSchema.safeParse({ languages: ['fil', 'uk'] }).success, true)
  assert.equal(DeepWaterBriefSettingsSeedSchema.safeParse({ outputLanguage: 'uk' }).success, false)
})

test('English-only, planner choice and an omitted setting remain three distinct edits', () => {
  assert.deepEqual(toLedgerBriefSettings(DeepWaterBriefSettingsEditSchema.parse({ languages: [] })), { languages: [] })
  assert.deepEqual(
    toLedgerBriefSettings(DeepWaterBriefSettingsEditSchema.parse({ languages: null })), { languages: null },
  )
  assert.deepEqual(toLedgerBriefSettings(DeepWaterBriefSettingsSeedSchema.parse({})), {})
  assert.equal(DeepWaterBriefSettingsSeedSchema.safeParse({ languages: null }).success, false)
  assert.equal(DeepWaterBriefSettingsEditSchema.safeParse({ languages: undefined }).success, false)
  assert.equal(
    DeepWaterBriefSettingsEditSchema.safeParse({ depth: undefined, outputLanguage: undefined }).success, false,
  )
  assert.deepEqual(
    toLedgerBriefSettings(DeepWaterBriefSettingsEditSchema.parse({ languages: undefined, depth: null })),
    { depth: null },
  )
})

test('research effort, chapter length and output tier can be chosen independently', () => {
  for (const depth of ['light', 'standard', 'deep', 'heavy'] as const) {
    for (const chapterDepth of ['brief', 'standard', 'detailed', 'exhaustive'] as const) {
      const settings = { depth, chapterDepth }
      const person = CreateDeepWaterBriefRequestSchema.parse({ ...opening, settings })
      const agent = DeepWaterScopeStartToolArgsSchema.parse({
        topic: opening.topic, settings: { depth, chapter_depth: chapterDepth },
      })
      assert.deepEqual(agent.settings, person.settings)
      for (const outputTier of ['full', 'summary']) {
        const launch = StartDeepWaterBriefRequestSchema.parse({ actionId, revision: 0, settings, outputTier })
        assert.deepEqual(launch.settings, settings)
        assert.equal(launch.outputTier, outputTier)
        assert.deepEqual(
          DeepWaterBriefActionSchema.parse({ kind: 'launch', revision: 0, settings, outputTier, public: false }),
          { kind: 'launch', revision: 0, settings, outputTier, public: false },
        )
      }
    }
  }
  assert.equal(StartDeepWaterBriefRequestSchema.parse({ actionId, revision: 0 }).outputTier, undefined)
})

test('hosted-only modes and launch choices cannot become brief settings or silent defaults', () => {
  for (const settings of [
    { depth: 'thesis' }, { depth: 'dissertation' }, { depth: 'custom' },
    { category: 'SCIENTIFIC_RESEARCH' }, { subcategory: 'Medicine' },
    { outputTier: 'summary' }, { output_tier: 'summary' },
    { include_hypotheses: true }, { reader_locale: { region: 'CZ', currency: 'CZK', measurement_system: 'metric' } },
    { languages: ['CS'] }, { languages: ['cs-CZ'] }, { outputLanguage: 'cs-CZ' },
  ]) {
    assert.equal(DeepWaterBriefSettingsSeedSchema.safeParse(settings).success, false, JSON.stringify(settings))
    assert.equal(DeepWaterScopeStartToolArgsSchema.safeParse({ topic: opening.topic, settings }).success, false)
  }
})

test('background is trimmed before its length limit and stays stable through persisted replay', () => {
  const context = `  ${'x'.repeat(50_000)}  `
  const person = CreateDeepWaterBriefRequestSchema.parse({ ...opening, context })
  const agent = DeepWaterScopeStartToolArgsSchema.parse({ topic: opening.topic, context })
  assert.equal(person.context, agent.context)
  assert.equal(person.context?.length, 50_000)
  const stored = DeepWaterBriefInputSchema.parse({
    schemaVersion: 1, topic: person.topic, context: person.context,
    pillars: null, settings: null, originRootMessageId: null,
  })
  const replay = DeepWaterBriefInputSchema.parse(JSON.parse(JSON.stringify(stored)))
  assert.deepEqual(deepWaterScopeStartLedgerArgs(replay), { topic: agent.topic, context: agent.context })
  assert.equal(CreateDeepWaterBriefRequestSchema.safeParse({ ...opening, context: 'x'.repeat(50_001) }).success, false)
  assert.equal(
    DeepWaterScopeStartToolArgsSchema.safeParse({ topic: opening.topic, context: 'x'.repeat(50_001) }).success, false,
  )
})

test('revision-bearing requests and queued actions refuse values Ledger cannot represent exactly', () => {
  for (const revision of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1, Number.POSITIVE_INFINITY, Number.NaN]) {
    assert.equal(StartDeepWaterBriefRequestSchema.safeParse({ actionId, revision }).success, false)
    assert.equal(DeepWaterBriefReplyRequestSchema.safeParse({
      actionId, message: 'Jen české zdroje', baseRevision: revision, settings: { languages: ['cs'] },
    }).success, false)
    assert.equal(DeepWaterBriefActionSchema.safeParse({ kind: 'launch', revision, public: false }).success, false)
    assert.equal(DeepWaterBriefActionSchema.safeParse({
      kind: 'reply', message: 'Only Czech sources', baseRevision: revision, settings: { languages: ['cs'] },
    }).success, false)
  }
  for (const revision of [0, Number.MAX_SAFE_INTEGER]) {
    assert.equal(StartDeepWaterBriefRequestSchema.safeParse({ actionId, revision }).success, true)
    assert.equal(DeepWaterBriefReplyRequestSchema.safeParse({
      actionId, message: 'Proceed', baseRevision: revision,
    }).success, true)
  }
})


test('Dissertation is the eighth setting; old snapshots default without injecting outgoing locks', () => {
  const legacy: Record<string, unknown> = { ...DEEP_WATER_DEFAULT_BRIEF_SETTINGS }
  delete legacy.reportLength
  assert.equal(DeepWaterBriefSettingsSchema.parse(legacy).reportLength, 'standard')
  const oldWire = wireBrief({})
  delete oldWire.settings.report_length
  assert.equal(LedgerScopeBriefSchema.parse(oldWire).settings.reportLength, 'standard')
  assert.deepEqual(LedgerScopeBriefSchema.parse(oldWire).lockedSettings, [])
  assert.deepEqual(DeepWaterBriefSettingsSeedSchema.parse({ depth: 'light' }), { depth: 'light' })
  assert.deepEqual(DeepWaterBriefSettingsEditSchema.parse({ depth: null }), { depth: null })
  for (const reportLength of ['standard', 'dissertation'] as const) {
    const settings = { chapterDepth: 'exhaustive' as const, reportLength }
    const wire = toLedgerBriefSettings(settings)
    assert.deepEqual(wire, { chapter_depth: 'exhaustive', report_length: reportLength })
    const read = LedgerScopeBriefSchema.parse(wireBrief(wire, ['chapter_depth', 'report_length']))
    assert.equal(read.settings.reportLength, reportLength)
    assert.deepEqual(read.lockedSettings, ['chapterDepth', 'reportLength'])
    const person = CreateDeepWaterBriefRequestSchema.parse({ ...opening, settings })
    const agent = DeepWaterScopeStartToolArgsSchema.parse({ topic: opening.topic, settings: wire })
    assert.deepEqual(person.settings, agent.settings)
    for (const outputTier of ['full', 'summary'] as const) {
      const launch = StartDeepWaterBriefRequestSchema.parse({ actionId, revision: 1, settings, outputTier })
      assert.deepEqual(launch.settings, settings)
      assert.equal(launch.outputTier, outputTier)
    }
    const stored = DeepWaterBriefInputSchema.parse({ schemaVersion: 1, topic: opening.topic,
      context: null, pillars: null, settings, originRootMessageId: null })
    assert.deepEqual(deepWaterScopeStartLedgerArgs(JSON.parse(JSON.stringify(stored))),
      { topic: opening.topic, settings: wire })
  }
  assert.deepEqual(toLedgerBriefSettings(DeepWaterBriefSettingsEditSchema.parse({ reportLength: null })),
    { report_length: null })
  for (const reportLength of [null, 'thesis', 'long', '']) {
    assert.equal(DeepWaterBriefSettingsSeedSchema.safeParse({ reportLength }).success, false)
    assert.equal(DeepWaterScopeStartToolArgsSchema.safeParse({
      topic: opening.topic, settings: { report_length: reportLength },
    }).success, false)
  }
})
