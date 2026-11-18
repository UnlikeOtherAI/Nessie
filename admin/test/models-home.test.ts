import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

import type { ModelResidencySettings, ModelTierOffer } from '@nessie/schemas'

import {
  accessAfter,
  accessChangeNeedsConfirm,
  agentsMoved,
  fallbackLevel,
  leavesNoLevel,
  teamAccessChoiceOf,
  teamAccessChoices,
} from '../src/components/features/inference-models/home/level-access-model.js'
import {
  decidedBySentence,
  inForceSentence,
  ownComputersSentence,
  placeDescription,
  placeInForce,
  regionPercent,
  requireDetail,
  residencyModels,
  teamChoiceOf,
  teamOwnComputersSentence,
  type ModelsTeam,
} from '../src/components/features/inference-models/home/models-home-model.js'
import {
  accessNoneConfirm,
  organisationPlaceConfirm,
  requireConfirm,
  teamPlaceConfirm,
} from '../src/components/features/inference-models/home/residency-confirm.js'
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

// The words for a place and a level come from the levels' catalogue, read the same way.
const tiersCatalogue = JSON.parse(readFileSync(
  join(process.cwd(), 'src', 'i18n', 'locales', 'en-GB', 'modelTiers.json'),
  'utf8',
)) as Record<string, unknown>
const tiersT = (key: string, options: Record<string, unknown> = {}): string => {
  const template = key.split('.').reduce<unknown>(
    (node, part) => (node as Record<string, unknown> | undefined)?.[part], tiersCatalogue,
  ) as string | undefined
  assert.ok(template !== undefined, `modelTiers.${key} exists`)
  return template.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(options[name]))
}

const offer = (tier: ModelTierOffer['tier'], displayName: string): ModelTierOffer => ({
  displayName, effort: 'high', estimate: null, model: displayName, provider: 'anthropic', providerDisplayName: 'Anthropic', tier,
})
const ladders: ModelResidencySettings['ladders'] = {
  eu: [offer('low', 'Claude Haiku 5.5'), offer('high', 'GPT-6.1 Terra'), offer('ultra', 'Claude Opus 5.5')],
  global: [offer('low', 'Claude Haiku 5.5'), offer('high', 'GPT-6.1 Terra'), offer('ultra', 'Claude Fable 5.2')],
  us: [offer('low', 'Claude Haiku 5.5'), offer('high', 'GPT-6.1 Terra')],
}
const everyone = { high: 'everyone', low: 'everyone', max: 'everyone', medium: 'everyone', ultra: 'everyone', xhigh: 'everyone' } as const
const settings = (overrides: {
  organisation?: Partial<ModelResidencySettings['organisation']>
  team?: Partial<NonNullable<ModelResidencySettings['team']>> | null
  impact?: Partial<NonNullable<ModelResidencySettings['impact']>>
} = {}): ModelResidencySettings => {
  const organisation = { chosen: true, levelAccess: everyone, required: false, value: 'global' as const, ...overrides.organisation }
  return {
    canEdit: { organisation: true, team: true },
    impact: {
      agentsOnLevel: { ultra: 4 }, teamsElsewhere: 0, teamsStricterLevels: 0, teamsWithOwnPlace: 0, ...overrides.impact,
    },
    ladders,
    organisation,
    referenceCredits: null,
    scope: 'team',
    surchargePercent: { eu: 10, global: 0, us: 10 },
    team: overrides.team === null ? null : {
      effective: organisation.value,
      effectiveLevelAccess: organisation.levelAccess,
      levelAccess: {},
      source: 'organisation_default',
      value: null,
      ...overrides.team,
    },
    teamAgentsOnLevel: { ultra: 1 },
    teamId: 'team-1',
  }
}

test('a place names the models people get there, each once, or why it cannot be chosen', () => {
  assert.deepEqual(residencyModels(ladders.global), ['Claude Haiku 5.5', 'GPT-6.1 Terra', 'Claude Fable 5.2'])
  assert.equal(placeDescription(settings(), 'us', t, tiersT),
    'Every request is processed in the United States. Models: Claude Haiku 5.5, GPT-6.1 Terra.')
  const empty = { ...settings(), ladders: { ...ladders, us: [] } }
  assert.equal(placeDescription(empty, 'us', t, tiersT),
    'Every request is processed in the United States. No models are set up for this place on this Nessie. Ask the people who run it.')
  // The 10% is the read's own figure, never typed into a sentence.
  assert.equal(regionPercent(settings()), 10)
})

test('the switch says what it means now', () => {
  assert.match(requireDetail(settings(), t, tiersT), /^Off: these are the defaults/)
  assert.equal(requireDetail(settings({ organisation: { required: true, value: 'eu' } }), t, tiersT),
    'On: every team runs in European Union only with the organisation’s level settings, and no team can change them.')
})

test('a team follows the organisation until it chooses, and the levels shown are its own place’s', () => {
  assert.equal(teamChoiceOf(settings()), 'follow')
  const own = settings({ team: { effective: 'eu', source: 'team', value: 'eu' } })
  assert.equal(teamChoiceOf(own), 'eu')
  assert.equal(placeInForce(own), 'eu')
  assert.equal(placeInForce(settings({ team: null })), 'global')
})

test('somebody who reads it is told where their team runs, what it costs and who decided', () => {
  assert.equal(inForceSentence('global', 0, PRODUCT, t, tiersT),
    'Product runs Anywhere. Each provider processes a request in whichever of its regions it chooses.')
  assert.equal(inForceSentence('eu', 10, PRODUCT, t, tiersT),
    'Product runs in European Union only. Every request is processed in the European Union. '
      + 'This costs 10% more than Anywhere; the model providers charge it, not Nessie.')
  assert.equal(decidedBySentence('organisation_required', PRODUCT, t), 'Your organisation requires this place for every team.')
  assert.equal(decidedBySentence('organisation_default', PRODUCT, t),
    'This is your organisation’s default. Product has not chosen its own.')
  assert.equal(decidedBySentence('team', PRODUCT, t), 'Chosen for Product.')
})

test('changing the organisation’s place lists only what the move changes, worked out from the ladders', () => {
  const toEu = organisationPlaceConfirm(settings(), 'eu', t, tiersT)
  assert.equal(toEu.title, 'Use European Union only?')
  assert.equal(toEu.confirmLabel, 'Use European Union only')
  assert.deepEqual(toEu.lines, [
    'Requests are processed in the European Union.',
    'Teams that follow the organisation move with it. Teams that chose their own place keep it.',
    'A team that runs in one region costs 10% more than Anywhere. The model providers charge it for processing in one region. It goes to them, not to Nessie.',
    'In European Union only, Ultra runs on Claude Opus 5.5 instead of Claude Fable 5.2.',
    'Each agent changes on its next run. Runs in progress finish where they started.',
    'Agents on a person’s own model are not affected.',
  ])
  // Widening says first that requests may leave the region; a level with no model there says where its agents go.
  const back = organisationPlaceConfirm(settings({ organisation: { required: true, value: 'eu' } }), 'global', t, tiersT)
  assert.equal(back.lines[0], 'Requests may be processed outside the European Union.')
  assert.equal(back.lines[1], 'Every team moves to Anywhere.')
  assert.equal(back.lines[2], 'Teams that move no longer pay the 10% region charge.')
  const toUs = organisationPlaceConfirm(settings({ organisation: { value: 'eu' } }), 'us', t, tiersT)
  assert.ok(toUs.lines.includes('The price stays the same: 10% more than Anywhere.'))
  assert.ok(toUs.lines.includes('In United States only, Ultra is not offered. Agents on Ultra will run on High.'))
})

test('a team’s own place says only that team changes', () => {
  const copy = teamPlaceConfirm(settings(), 'us', PRODUCT, t, tiersT)
  assert.equal(copy.title, 'Use United States only for Product?')
  assert.ok(copy.lines.includes('Only Product changes. Other teams are not affected.'))
  assert.ok(copy.lines.includes('Every request from Product is processed in the United States.'))
  const follow = teamPlaceConfirm(settings({ team: { effective: 'us', source: 'team', value: 'us' } }), 'follow', PRODUCT, t, tiersT)
  assert.equal(follow.title, 'Follow the organisation in Product?')
  assert.equal(follow.confirmLabel, 'Follow the organisation')
  assert.ok(follow.lines.includes('Product will change whenever the organisation changes its place.'))
  assert.ok(follow.lines.includes('The 10% region charge no longer applies to Product.'))
})

test('the switch asks first only when it moves somebody, and says how many', () => {
  assert.equal(requireConfirm(settings(), true, t, tiersT), null, 'nothing moves: it saves as pressed')
  const on = requireConfirm(settings({ impact: { teamsElsewhere: 2, teamsStricterLevels: 1 }, organisation: { value: 'us' } }), true, t, tiersT)
  assert.deepEqual(on?.lines.slice(0, 4), [
    '2 teams run somewhere else and will move to United States only.',
    '1 team has made levels stricter and will go back to the organisation’s level settings.',
    'No team will be able to choose its own place or change who can choose a level.',
    'A team that runs in one region costs 10% more than Anywhere. The model providers charge it. It goes to them, not to Nessie.',
  ])
  assert.equal(requireConfirm(settings({ organisation: { required: true } }), false, t, tiersT), null)
  const released = settings({ impact: { teamsWithOwnPlace: 3 }, organisation: { required: true } })
  const off = requireConfirm(released, false, t, tiersT)
  assert.equal(off?.title, 'Let teams choose their own place?')
  assert.equal(off?.lines[0], '3 teams go back to the place they chose before.')
  // A team's own admin is shown no counts, so the switch is not theirs to ask about.
  assert.equal(requireConfirm({ ...settings({ impact: { teamsElsewhere: 2 } }), impact: null }, true, t, tiersT), null)
})

test('a team may only make a level stricter, and No one asks first when agents are on it', () => {
  assert.deepEqual(teamAccessChoices('everyone'), ['follow', 'admins', 'no_one'])
  assert.deepEqual(teamAccessChoices('admins'), ['follow', 'no_one'])
  assert.deepEqual(teamAccessChoices('no_one'), ['follow'])
  const stricter = settings({ team: { levelAccess: { high: 'admins' } } })
  assert.equal(teamAccessChoiceOf(stricter, 'high'), 'admins')
  assert.equal(teamAccessChoiceOf(stricter, 'low'), 'follow')

  const ultraOff = { access: 'no_one' as const, level: 'organisation' as const, tier: 'ultra' as const }
  assert.equal(agentsMoved(settings(), ultraOff), 4, 'the organisation’s count for its own select')
  assert.equal(agentsMoved(settings(), { ...ultraOff, level: 'team' }), 1, 'the team’s for the team’s')
  assert.equal(accessChangeNeedsConfirm(settings(), ultraOff), true)
  assert.equal(accessChangeNeedsConfirm(settings(), { ...ultraOff, access: 'admins' }), false, 'nobody moves')
  assert.equal(accessChangeNeedsConfirm(settings(), { ...ultraOff, tier: 'low' }), false, 'no agent is on it')
  assert.equal(fallbackLevel(ladders.global, accessAfter(settings(), ultraOff), 'ultra'), 'high')
  const copy = accessNoneConfirm(settings(), ultraOff, PRODUCT, t, tiersT)
  assert.equal(copy.title, 'Stop offering Ultra?')
  assert.equal(copy.lines[0], '4 agents are on Ultra. They will run on High from their next run.')
  assert.equal(accessNoneConfirm(settings(), { ...ultraOff, level: 'team' }, PRODUCT, t, tiersT).title,
    'Stop offering Ultra in Product?')
})

test('the last level open to anybody cannot be closed', () => {
  const mostlyClosed = settings({
    organisation: { levelAccess: { ...everyone, high: 'no_one', low: 'no_one', max: 'no_one', medium: 'no_one', xhigh: 'no_one' } },
  })
  const last = { access: 'no_one' as const, level: 'organisation' as const, tier: 'ultra' as const }
  assert.equal(leavesNoLevel(mostlyClosed, last), true)
  assert.equal(leavesNoLevel(mostlyClosed, { ...last, access: 'admins' }), false)
  assert.equal(leavesNoLevel(settings(), last), false)
  assert.equal(leavesNoLevel(mostlyClosed, { ...last, level: 'team' }), true, 'the team’s values in force count too')
})
