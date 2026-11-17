import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

import type { ModelResidencySettings, ModelTierOffer } from '@nessie/schemas'

import {
  ownComputersSentence,
  residencyChoiceOf,
  residencyModels,
  residencyOptions,
  teamHasResidencyChoice,
  teamOwnComputersSentence,
  type ModelsTeam,
} from '../src/components/features/inference-models/home/models-home-model.js'
import { ownComputersOf, policyReadStatus } from '../src/components/features/inference-models/home/models-home-read.js'
import { administratorContactNames } from '../src/facades/users/administrator-contacts.js'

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

const PRODUCT: ModelsTeam = { id: 'team-1', name: 'Product' }

test('the organisation’s own-computers row says what it does, then where it stands', () => {
  assert.equal(
    ownComputersSentence({ canEdit: true, enabled: false, lockedForTeams: false, setAt: null, standing: 'allowed' }, t),
    'Lets people use an AI model installed on their own computer. Off',
  )
  assert.equal(
    ownComputersSentence({ canEdit: true, enabled: true, lockedForTeams: false, setAt: 'organisation', standing: 'allowed' }, t),
    'Lets people use an AI model installed on their own computer. On for everyone',
  )
  assert.equal(ownComputersSentence({ standing: 'forbidden' }, t), 'Only an organisation administrator sees or sets this.')
})

test('the working team’s row says whether it follows the organisation or answers for itself', () => {
  const follows = { canEdit: true, enabled: true, lockedForTeams: false, setAt: 'organisation', standing: 'allowed' } as const
  assert.equal(teamOwnComputersSentence(follows, PRODUCT, t), 'Same as the organisation')
  assert.equal(teamOwnComputersSentence({ ...follows, setAt: null }, PRODUCT, t), 'Same as the organisation')
  assert.equal(teamOwnComputersSentence({ ...follows, setAt: 'team' }, PRODUCT, t), 'On for Product')
  assert.equal(teamOwnComputersSentence({ ...follows, enabled: false, setAt: 'team' }, PRODUCT, t), 'Off for Product')
  assert.equal(teamOwnComputersSentence({ standing: 'forbidden' }, PRODUCT, t), 'Only an organisation administrator sees or sets this.')
})

test('who to ask is the owners and admins the reader can see, never themselves', () => {
  const person = (id: string, role: string, displayName: string | null, extra: Record<string, unknown> = {}) =>
    ({ displayName, email: `${id}@example.test`, id, role, ...extra })
  const people = [
    person('me', 'admin', 'Me'),
    person('olivia', 'owner', 'Olivia Owner'),
    person('mia', 'member', 'Mia Member'),
    person('adam', 'admin', null),
    person('gone', 'admin', 'Gone Admin', { deactivatedAt: '2026-01-01T00:00:00.000Z' }),
  ]
  // A person with no name is asked for by address; a deactivated one is not asked at all.
  assert.deepEqual(administratorContactNames(people, 'me'), ['Olivia Owner', 'adam@example.test'])
  assert.deepEqual(administratorContactNames([person('mia', 'member', 'Mia Member')], 'me'), [])
  // A handful of names is an answer; more is a roster.
  const many = ['a', 'b', 'c', 'd', 'e'].map((id) => person(id, 'admin', id.toUpperCase()))
  assert.deepEqual(administratorContactNames(many, 'me'), ['A', 'B', 'C'])
})

test('the own-computers policy is shown to the standing the server grants and no one else', () => {
  assert.deepEqual(ownComputersOf(undefined, undefined), { standing: 'checking' })
  assert.deepEqual(ownComputersOf('forbidden', undefined), { standing: 'forbidden' })
  assert.deepEqual(ownComputersOf('unavailable', undefined), { standing: 'unavailable' })
  assert.deepEqual(
    ownComputersOf('allowed', { canEdit: true, key: 'k', lockedAtScope: null, lockedHere: true, setAtScope: 'organization', value: true }),
    { canEdit: true, enabled: true, lockedForTeams: true, setAt: 'organisation', standing: 'allowed' },
  )
  // A successful response without the requested row still cannot authorize a write.
  assert.deepEqual(
    ownComputersOf('allowed', undefined),
    { standing: 'unavailable' },
  )
})

test('a pending refresh or previous team placeholder cannot authorize policy writes', () => {
  const success = { error: null, fetchStatus: 'idle', isPlaceholderData: false, status: 'success' } as const
  assert.equal(policyReadStatus(success), 'allowed')
  assert.equal(policyReadStatus({ ...success, fetchStatus: 'fetching' }), undefined)
  assert.equal(policyReadStatus({ ...success, fetchStatus: 'paused' }), undefined)
  assert.equal(policyReadStatus({ ...success, isPlaceholderData: true }), undefined)
  assert.equal(policyReadStatus({ ...success, status: 'error', error: new Error('read failed') }), 'unavailable')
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
})

test('a team follows its organisation or chooses somewhere narrower, never wider', () => {
  const anywhere = team({ locked: false, value: 'global' })
  assert.deepEqual(residencyOptions(anywhere, t, tiersT).map((option) => option.value), ['inherit', 'eu', 'eu_us'])
  assert.equal(residencyOptions(anywhere, t, tiersT)[0]?.label, 'Same as the organisation (residency.global.name)')
  assert.equal(residencyChoiceOf(anywhere), 'inherit', 'a team with no choice of its own follows its organisation')

  const narrowed = team({ locked: false, value: 'eu_us' }, 'eu')
  assert.deepEqual(residencyOptions(narrowed, t, tiersT).map((option) => option.value), ['inherit', 'eu'])
  assert.equal(residencyChoiceOf(narrowed), 'eu')
  assert.equal(teamHasResidencyChoice(narrowed), true)
})

test('a team with nothing to choose has no section of its own', () => {
  const narrowest = team({ locked: false, value: 'eu' })
  assert.deepEqual(residencyOptions(narrowest, t, tiersT), [])
  assert.equal(teamHasResidencyChoice(narrowest), false)

  const fixed = team({ locked: true, value: 'eu_us' })
  assert.deepEqual(residencyOptions(fixed, t, tiersT), [])
  assert.equal(teamHasResidencyChoice(fixed), false)

  // The organisation's own choice is never the team's section.
  assert.equal(teamHasResidencyChoice(organisation()), false)
})
