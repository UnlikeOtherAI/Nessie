import assert from 'node:assert/strict'
import test from 'node:test'

import {
  draftFromInstallation,
  installationDraftProblem,
  installationDraftValue,
  installationDraftWrite,
  sameInstallationDraft,
  type InstallationDraft,
} from '../src/components/features/model-tiers/installation-tiers-draft.js'
import {
  canInherit,
  draftFromSettings,
  draftProblem,
  draftWrite,
  inheritedValue,
  sameDraft,
} from '../src/components/features/model-tiers/model-tiers-draft.js'
import type {
  InstallationModelTiersSettings,
  ModelTiersSettings,
} from '../src/facades/inference-models/model-tiers.js'

/**
 * Advanced › Default model levels, and an organisation choosing between the
 * installation's defaults and its own
 * (docs/plans/2026-10-05-agent-setup-modes.md → "Advanced › Default model
 * levels"; decisions 4 and 6). The page edits the levels, the amount an
 * estimate is stated for and credits per US dollar; the estimates themselves
 * are the server's and are never part of what is saved.
 */

const installation = (overrides: Partial<InstallationModelTiersSettings> = {}): InstallationModelTiersSettings => ({
  catalogueError: null,
  choices: [],
  locked: false,
  preview: [],
  value: {
    creditsPerUsd: 1300,
    enabled: true,
    referenceCredits: 10_000,
    tiers: [
      { label: null, level: 1, model: 'gpt-5-nano', provider: 'openai' },
      { label: 'Deep work', level: 4, model: 'gpt-5', provider: 'openai' },
    ],
  },
  ...overrides,
})

const withLevel = (draft: InstallationDraft, index: number, next: Partial<InstallationDraft['levels'][number]>) => ({
  ...draft,
  levels: draft.levels.map((level, at) => at === index ? { ...level, ...next } : level),
})

test('the stored setup is five rows to edit and the two numbers as typed', () => {
  const draft = draftFromInstallation(installation())
  assert.equal(draft.levels.length, 5)
  assert.equal(draft.enabled, true)
  assert.equal(draft.locked, false)
  assert.equal(draft.referenceCredits, '10000')
  assert.equal(draft.creditsPerUsd, '1300')
  assert.deepEqual(draft.levels.map((level) => [level.label, level.pair?.model ?? null]), [
    ['', 'gpt-5-nano'],
    ['', null],
    ['', null],
    ['Deep work', 'gpt-5'],
    ['', null],
  ])
})

test('before anything is saved the page starts empty, off, unlocked, on the default amount and no conversion', () => {
  const draft = draftFromInstallation(installation({ value: null }))
  assert.equal(draft.enabled, false)
  assert.equal(draft.locked, false)
  assert.equal(draft.referenceCredits, '1000')
  assert.equal(draft.creditsPerUsd, '')
  assert.ok(draft.levels.every((level) => level.pair === null && level.label === ''))
  assert.equal(installationDraftProblem(draft), null)
})

test('an installation that does not charge credits reads back with the conversion blank', () => {
  const free = installation()
  const draft = draftFromInstallation({ ...free, value: { ...free.value!, creditsPerUsd: null } })
  assert.equal(draft.creditsPerUsd, '')
})

test('the stored draft writes back exactly what was read, as one value with the lock', () => {
  const settings = installation({ locked: true })
  assert.deepEqual(installationDraftWrite(draftFromInstallation(settings)), { locked: true, value: settings.value })
})

test('only a level with a model is a level, at its own place, a blank name meaning the default', () => {
  let draft = draftFromInstallation(installation({ value: null }))
  draft = withLevel(draft, 0, { pair: { model: 'gpt-5-nano', provider: 'openai' } })
  draft = withLevel(draft, 2, { label: '  Thinking  ', pair: { model: 'claude-sonnet-5', provider: 'anthropic' } })
  draft = withLevel(draft, 3, { label: '   ', pair: { model: 'gpt-5', provider: 'openai' } })
  // A name on a level with no model is not saved.
  draft = withLevel(draft, 4, { label: 'Orphan' })
  draft = { ...draft, creditsPerUsd: ' 1300 ', referenceCredits: ' 2500 ' }
  assert.equal(installationDraftProblem(draft), null)
  // No estimate is ever part of what is saved.
  assert.deepEqual(installationDraftValue(draft), {
    creditsPerUsd: 1300,
    enabled: false,
    referenceCredits: 2500,
    tiers: [
      { label: null, level: 1, model: 'gpt-5-nano', provider: 'openai' },
      { label: 'Thinking', level: 3, model: 'claude-sonnet-5', provider: 'anthropic' },
      { label: null, level: 4, model: 'gpt-5', provider: 'openai' },
    ],
  })
})

test('with no level at all the value is still sent: the two numbers stand on their own', () => {
  const draft = {
    ...draftFromInstallation(installation({ value: null })),
    creditsPerUsd: '1300',
    locked: true,
    referenceCredits: '500',
  }
  assert.deepEqual(installationDraftWrite(draft), {
    locked: true,
    value: { creditsPerUsd: 1300, enabled: false, referenceCredits: 500, tiers: [] },
  })
  // Clearing every level of a saved ladder keeps the setup's numbers.
  const saved = draftFromInstallation(installation())
  const cleared = { ...saved, enabled: false, levels: saved.levels.map((level) => ({ ...level, pair: null })) }
  assert.deepEqual(installationDraftWrite(cleared).value, {
    creditsPerUsd: 1300,
    enabled: false,
    referenceCredits: 10_000,
    tiers: [],
  })
})

test('a blank conversion is null: this Nessie does not charge credits', () => {
  const draft = { ...draftFromInstallation(installation()), creditsPerUsd: '   ' }
  assert.equal(installationDraftProblem(draft), null)
  assert.equal(installationDraftValue(draft).creditsPerUsd, null)
})

test('the reference amount must be a whole number from 100 to 10,000,000', () => {
  const draft = draftFromInstallation(installation())
  for (const typed of ['', 'abc', '99', '10000001', '1.5', '-200', '1 000']) {
    assert.equal(installationDraftProblem({ ...draft, referenceCredits: typed }), 'reference', `"${typed}"`)
  }
  for (const typed of ['100', ' 2500 ', '10000000']) {
    assert.equal(installationDraftProblem({ ...draft, referenceCredits: typed }), null, `"${typed}"`)
  }
})

test('the conversion, when given, must be a whole number from 1 to 1,000,000', () => {
  const draft = draftFromInstallation(installation())
  for (const typed of ['0', '-5', '1.3', '1,300', 'lots', '1000001']) {
    assert.equal(installationDraftProblem({ ...draft, creditsPerUsd: typed }), 'rate', `"${typed}"`)
  }
  for (const typed of ['1', ' 1300 ', '1000000', '']) {
    assert.equal(installationDraftProblem({ ...draft, creditsPerUsd: typed }), null, `"${typed}"`)
  }
  // A bad reference amount is named first.
  assert.equal(installationDraftProblem({ ...draft, creditsPerUsd: '0', referenceCredits: '5' }), 'reference')
})

test('offering only the levels in the picker needs at least one level', () => {
  const empty = draftFromInstallation(installation({ value: null }))
  assert.equal(installationDraftProblem({ ...empty, enabled: true }), 'needsOne')
  assert.equal(installationDraftProblem(withLevel({ ...empty, enabled: true }, 2, {
    pair: { model: 'gpt-5', provider: 'openai' },
  })), null)
})

test('two drafts are the same when they would save the same thing', () => {
  const draft = draftFromInstallation(installation())
  assert.equal(sameInstallationDraft(draft, withLevel(draft, 1, { label: 'Unsaved' })), true)
  assert.equal(sameInstallationDraft(draft, withLevel(draft, 3, { label: ' Deep work ' })), true)
  assert.equal(sameInstallationDraft(draft, { ...draft, creditsPerUsd: ' 1300 ' }), true)
  assert.equal(sameInstallationDraft(draft, withLevel(draft, 3, { label: 'Deeper work' })), false)
  assert.equal(sameInstallationDraft(draft, withLevel(draft, 1, { pair: { model: 'gpt-5-mini', provider: 'openai' } })), false)
  assert.equal(sameInstallationDraft(draft, { ...draft, enabled: false }), false)
  assert.equal(sameInstallationDraft(draft, { ...draft, locked: true }), false)
  assert.equal(sameInstallationDraft(draft, { ...draft, referenceCredits: '1000' }), false)
  assert.equal(sameInstallationDraft(draft, { ...draft, creditsPerUsd: '' }), false)
})

const orgValue = { enabled: true, tiers: [{ label: null, level: 2, model: 'gpt-5-mini', provider: 'openai' }] }
const installationValue = {
  enabled: false,
  tiers: [
    { label: null, level: 1, model: 'gpt-5-nano', provider: 'openai' },
    { label: null, level: 3, model: 'claude-sonnet-5', provider: 'anthropic' },
  ],
}

const organisation = (overrides: Partial<ModelTiersSettings>): ModelTiersSettings => ({
  above: { setAtScope: null, value: null },
  catalogueError: null,
  choices: [],
  own: { locked: false, value: null },
  resolved: { lockedAtScope: null, setAtScope: null, value: null },
  scope: 'organization',
  teamId: null,
  ...overrides,
})

test('an organisation may inherit only when the installation has defaults; a team always may', () => {
  assert.equal(canInherit(organisation({})), false)
  assert.equal(canInherit(organisation({ above: { setAtScope: 'installation', value: installationValue } })), true)
  assert.equal(canInherit(organisation({ scope: 'team', teamId: '33333333-3333-4333-8333-333333333333' })), true)
})

test('what a scope inherits is what is above it, or — from a server before `above` — what it resolves to', () => {
  const above = { setAtScope: 'installation' as const, value: installationValue }
  assert.deepEqual(inheritedValue(organisation({ above })), installationValue)
  // An organisation with its own ladder still sees the installation's beneath it.
  assert.deepEqual(inheritedValue(organisation({ above, own: { locked: false, value: orgValue } })), installationValue)
  const older = organisation({
    resolved: { lockedAtScope: null, setAtScope: 'organization', value: orgValue },
    scope: 'team',
    teamId: '33333333-3333-4333-8333-333333333333',
  })
  assert.deepEqual(inheritedValue(older), orgValue)
  assert.equal(inheritedValue(organisation({ own: { locked: false, value: orgValue } })), null)
})

test('an organisation using the installation\'s defaults sends value null, and its lock with it', () => {
  const inheriting = organisation({
    above: { setAtScope: 'installation', value: installationValue },
    resolved: { lockedAtScope: null, setAtScope: 'installation', value: installationValue },
  })
  const draft = draftFromSettings(inheriting)
  assert.equal(draft.source, 'inherit')
  // Its own ladder, when chosen, starts as a copy of the installation's.
  assert.deepEqual(draft.levels.map((level) => level.pair?.model ?? null), ['gpt-5-nano', null, 'claude-sonnet-5', null, null])
  assert.deepEqual(draftWrite(draft, 'organization', undefined), { locked: false, scope: 'organization', value: null })
  assert.deepEqual(draftWrite({ ...draft, locked: true }, 'organization', undefined), {
    locked: true,
    scope: 'organization',
    value: null,
  })
  // Inheriting has nothing to fill in, even with the picker switch left on.
  const emptied = draft.levels.map((level) => ({ ...level, pair: null }))
  assert.equal(draftProblem({ ...draft, enabled: true, levels: emptied }), null)
})

test('an organisation with its own ladder starts on it and goes back to the installation\'s with value null', () => {
  const own = organisation({
    above: { setAtScope: 'installation', value: installationValue },
    own: { locked: false, value: orgValue },
    resolved: { lockedAtScope: null, setAtScope: 'organization', value: orgValue },
  })
  const draft = draftFromSettings(own)
  assert.equal(draft.source, 'own')
  assert.deepEqual(draftWrite(draft, 'organization', undefined), { locked: false, scope: 'organization', value: orgValue })
  const back = { ...draft, source: 'inherit' as const }
  assert.equal(sameDraft(back, draft), false)
  assert.deepEqual(draftWrite(back, 'organization', undefined), { locked: false, scope: 'organization', value: null })
})

test('with no installation defaults an organisation edits its own ladder, as before', () => {
  const draft = draftFromSettings(organisation({}))
  assert.equal(draft.source, 'own')
  assert.deepEqual(draftWrite(draft, 'organization', undefined).value, { enabled: false, tiers: [] })
})
