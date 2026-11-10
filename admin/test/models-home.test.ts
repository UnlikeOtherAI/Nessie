import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

import type { ModelResidencySettings, ModelTierOffer } from '@nessie/schemas'

import {
  ownComputersSentence,
  residencyChoiceOf,
  residencyFixedSentence,
  residencyModels,
  residencyOptions,
  type ModelsScope,
} from '../src/components/features/inference-models/home/models-home-model.js'
import { ownComputersOf } from '../src/components/features/inference-models/home/models-home-read.js'
import { currentTeamScopes } from '../src/facades/admin-scope/entitlements.js'

// The English catalogue, read as the screens read it, so a sentence is asserted
// in the words a person sees rather than in key names.
const catalogue = JSON.parse(readFileSync(
  join(process.cwd(), 'src', 'i18n', 'locales', 'en-GB', 'aiModels.json'),
  'utf8',
)) as Record<string, unknown>
const lookup = (key: string): string | undefined =>
  key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], catalogue) as string | undefined
const t = (key: string, options: Record<string, unknown> = {}): string => {
  const count = options.count
  const plural = typeof count === 'number' ? lookup(`${key}_${count === 1 ? 'one' : 'other'}`) : undefined
  const template = plural ?? lookup(key)
  assert.ok(template !== undefined, `aiModels.${key} exists`)
  return template.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(options[name]))
}

const ORG: ModelsScope = { kind: 'organisation' }
const PRODUCT: ModelsScope = { kind: 'team', teamId: 'team-1', teamName: 'Product' }

test('the scope switch offers the current team and a team the address names, in the teams’ order', () => {
  const teams = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
  assert.deepEqual(currentTeamScopes(teams, 'b', null), [{ id: 'b' }])
  assert.deepEqual(currentTeamScopes(teams, 'b', 'c'), [{ id: 'b' }, { id: 'c' }])
  assert.deepEqual(currentTeamScopes(teams, 'b', 'b'), [{ id: 'b' }])
  // A team that is not the organisation's is not conjured up by the address.
  assert.deepEqual(currentTeamScopes(teams, 'b', 'zz'), [{ id: 'b' }])
  assert.deepEqual(currentTeamScopes(teams, null, null), [])
})

test('the own-computers row says what it does, then where it stands, for the standing that may read it', () => {
  assert.equal(
    ownComputersSentence({ canEdit: true, enabled: false, lockedForTeams: false, setAt: null, standing: 'allowed' }, ORG, t),
    'Lets people use an AI model installed on their own computer. Off',
  )
  assert.equal(
    ownComputersSentence({ canEdit: true, enabled: true, lockedForTeams: false, setAt: 'organisation', standing: 'allowed' }, PRODUCT, t),
    'Lets people use an AI model installed on their own computer. On for everyone',
  )
  assert.equal(
    ownComputersSentence({ canEdit: false, enabled: true, lockedForTeams: false, setAt: 'team', standing: 'allowed' }, PRODUCT, t),
    'Lets people use an AI model installed on their own computer. On for Product Locked by the organisation',
  )
  assert.equal(ownComputersSentence({ standing: 'forbidden' }, ORG, t), 'Only an organisation administrator sees or sets this.')
})

test('the own-computers policy is shown to the standing the server grants and no one else', () => {
  assert.deepEqual(ownComputersOf(undefined, undefined), { standing: 'checking' })
  assert.deepEqual(ownComputersOf('forbidden', undefined), { standing: 'forbidden' })
  assert.deepEqual(ownComputersOf('unavailable', undefined), { standing: 'unavailable' })
  assert.deepEqual(
    ownComputersOf('allowed', { canEdit: true, key: 'k', lockedAtScope: null, lockedHere: true, setAtScope: 'organization', value: true }),
    { canEdit: true, enabled: true, lockedForTeams: true, setAt: 'organisation', standing: 'allowed' },
  )
  // Absent means off: the UI never turns a missing setting into a reassuring green switch.
  assert.deepEqual(
    ownComputersOf('allowed', undefined),
    { canEdit: false, enabled: false, lockedForTeams: false, setAt: null, standing: 'allowed' },
  )
})

// The words for a place come from the levels' catalogue; echoing the key keeps
// these assertions about which place is named, not how it is spelt.
const tiersT = (key: string): string => key

const offer = (tier: ModelTierOffer['tier'], displayName: string): ModelTierOffer => ({
  displayName, effort: 'medium', estimate: null, model: displayName, provider: 'mistral', providerDisplayName: 'Mistral', tier,
})
const ladders: ModelResidencySettings['ladders'] = {
  eu: [offer('low', 'Ministral 3 8B'), offer('medium', 'Mistral Small 4'), offer('high', 'Mistral Small 4')],
  eu_us: [offer('low', 'GPT-5 nano'), offer('max', 'Claude Opus 5.5')],
  global: [offer('medium', 'DeepSeek V4 Flash')],
}
const organisation = (overrides: Partial<ModelResidencySettings> = {}): ModelResidencySettings => ({
  effective: 'global',
  ladders,
  organisation: null,
  own: { locked: false, value: null },
  referenceCredits: null,
  scope: 'organization',
  teamId: null,
  ...overrides,
})
const team = (
  above: NonNullable<ModelResidencySettings['organisation']>,
  own: ModelResidencySettings['own']['value'] = null,
): ModelResidencySettings => organisation({
  effective: own ?? above.value, organisation: above, own: { locked: false, value: own }, scope: 'team', teamId: 'team-1',
})

test('a place names the models people get there, each once', () => {
  assert.deepEqual(residencyModels(ladders.eu), ['Ministral 3 8B', 'Mistral Small 4'])
  assert.deepEqual(residencyModels([]), [])
})

test('an organisation chooses among all three places, and one with no model cannot be chosen', () => {
  const options = residencyOptions(organisation({ ladders: { ...ladders, eu_us: [] } }), t, tiersT)
  assert.deepEqual(options.map((option) => [option.value, option.disabled]),
    [['eu', false], ['eu_us', true], ['global', false]])
  assert.equal(options[0]?.label, 'residency.eu.name')
  assert.equal(options[0]?.description, 'residency.eu.description Models: Ministral 3 8B, Mistral Small 4.')
  assert.equal(options[1]?.description,
    'residency.eu_us.description No model is set up for this on this Nessie. Ask whoever runs it.')
  // An organisation that has chosen nothing may use every host.
  assert.equal(residencyChoiceOf(organisation()), 'global')
  assert.equal(residencyChoiceOf(organisation({ effective: 'eu', own: { locked: true, value: 'eu' } })), 'eu')
  assert.equal(residencyFixedSentence(organisation(), t, tiersT), null)
})

test('a team follows its organisation or chooses somewhere narrower, never wider', () => {
  const anywhere = team({ locked: false, value: 'global' })
  assert.deepEqual(residencyOptions(anywhere, t, tiersT).map((option) => option.value), ['inherit', 'eu', 'eu_us'])
  assert.equal(residencyOptions(anywhere, t, tiersT)[0]?.label, 'Same as the organisation (residency.global.name)')
  assert.equal(residencyChoiceOf(anywhere), 'inherit', 'a team with no choice of its own follows its organisation')

  const narrowed = team({ locked: false, value: 'eu_us' }, 'eu')
  assert.deepEqual(residencyOptions(narrowed, t, tiersT).map((option) => option.value), ['inherit', 'eu'])
  assert.equal(residencyChoiceOf(narrowed), 'eu')
  assert.equal(residencyFixedSentence(narrowed, t, tiersT), null)
})

test('a team with nothing to choose is told why instead of shown a choice', () => {
  const narrowest = team({ locked: false, value: 'eu' })
  assert.deepEqual(residencyOptions(narrowest, t, tiersT), [])
  assert.equal(residencyFixedSentence(narrowest, t, tiersT),
    'The organisation allows residency.eu.name, which is already the narrowest choice.')

  const fixed = team({ locked: true, value: 'eu_us' })
  assert.deepEqual(residencyOptions(fixed, t, tiersT), [])
  assert.equal(residencyFixedSentence(fixed, t, tiersT), 'The organisation has set residency.eu_us.name for every team.')
})
