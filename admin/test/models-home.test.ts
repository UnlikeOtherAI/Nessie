import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

import {
  choicesSentence,
  inUseSentence,
  ownComputersSentence,
  profilesSentence,
  testSentence,
  type ModelsScope,
} from '../src/components/features/inference-models/home/models-home-model.js'
import {
  choicesSummaryOf,
  ownComputersOf,
  profilesSummaryOf,
} from '../src/components/features/inference-models/home/models-home-read.js'
import type { ModelTiersSettings } from '../src/facades/inference-models/model-tiers.js'
import type { CuratedProfile } from '../src/facades/inference-profiles/hooks.js'
import { toChoicesSettings } from '../src/pages/admin/choices-settings.js'
import { currentTeamScopes } from '../src/pages/admin/scope-entitlements.js'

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

test('the Simple choices row states the names, whose they are and whether people may still pick by name', () => {
  assert.equal(choicesSentence({ kind: 'none' }, ORG, t), 'Not set up · people pick models by name')
  assert.equal(
    choicesSentence({ kind: 'only', locked: false, names: ['Basic', 'Premium'], source: 'organisation' }, ORG, t),
    'Basic, Premium · people choose only from these',
  )
  assert.equal(
    choicesSentence({ kind: 'any', locked: false, names: ['Basic', 'Premium'], source: 'installation' }, ORG, t),
    'Basic, Premium · Nessie’s defaults · people can also pick any model by name',
  )
  assert.equal(
    choicesSentence({ kind: 'only', locked: true, names: ['Basic'], source: 'organisation' }, PRODUCT, t),
    'Basic · set by the organisation · people choose only from these · locked',
  )
  assert.equal(choicesSentence({ kind: 'loading' }, ORG, t), 'Loading…')
})

test('the Model profiles row counts what is offered, waiting and hidden, leaving zeros unsaid', () => {
  assert.equal(profilesSentence({ hidden: 0, offered: 0, waiting: 0 }, t), 'None yet · a model named for one kind of work, such as writing')
  assert.equal(profilesSentence({ hidden: 1, offered: 3, waiting: 1 }, t), '3 offered · 1 needs your approval · 1 hidden')
  assert.equal(profilesSentence({ hidden: 0, offered: 1, waiting: 2 }, t), '1 offered · 2 need your approval')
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

test('In use says who still depends on a row, and nothing for a row nobody uses', () => {
  assert.equal(inUseSentence({ agentCount: 0, enabled: true }, t), null)
  assert.equal(inUseSentence({ agentCount: 3, enabled: true }, t), '3 agents')
  assert.equal(inUseSentence({ agentCount: 1, enabled: false }, t), '1 agent still uses it')
})

test('a test’s answer is one sentence named by its model, with the provider’s own words kept', () => {
  const row = {
    agentCount: 0, displayName: 'GPT-5 mini', enabled: true, model: 'gpt-5-mini', provider: 'openai', providerDisplayName: 'OpenAI',
  }
  assert.equal(
    testSentence(row, { kind: 'result', latencyMs: 812, message: 'Hello!', ok: true }, t),
    'GPT-5 mini works. It replied in 0.8 s: “Hello!”',
  )
  assert.equal(
    testSentence(row, { kind: 'result', latencyMs: 40, message: 'The model `gpt-5-mini` does not exist.', ok: false }, t),
    'GPT-5 mini didn’t reply. OpenAI said: The model `gpt-5-mini` does not exist.',
  )
  assert.equal(
    testSentence(row, { kind: 'result', latencyMs: 40, message: '', ok: false }, t),
    'GPT-5 mini didn’t reply, and OpenAI gave no reason.',
  )
})

const settings = (overrides: Partial<ModelTiersSettings>): ModelTiersSettings => ({
  above: { setAtScope: null, value: null },
  catalogueError: null,
  choices: [],
  own: { locked: false, value: null },
  resolved: { lockedAtScope: null, setAtScope: null, value: null },
  scope: 'organization',
  teamId: null,
  ...overrides,
})
const tiers = [
  { label: null, level: 1, model: 'gpt-5-nano', provider: 'openai' },
  { label: 'Deep work', level: 3, model: 'claude-sonnet-5', provider: 'anthropic' },
]
const tierT = (key: string): string => ({ 'levels.1.name': 'Basic', 'levels.3.name': 'Advanced' })[key] ?? key

test('the home’s Simple choices summary is read from the same settings its page edits', () => {
  assert.deepEqual(choicesSummaryOf(undefined, true, tierT), { kind: 'loading' })
  assert.deepEqual(choicesSummaryOf(settings({}), false, tierT), { kind: 'none' })
  assert.deepEqual(
    choicesSummaryOf(settings({
      resolved: { lockedAtScope: 'organization', setAtScope: 'organization', value: { enabled: true, tiers: [tiers[1]!, tiers[0]!] } },
    }), false, tierT),
    { kind: 'only', locked: true, names: ['Basic', 'Deep work'], source: 'organisation' },
  )
  assert.deepEqual(
    choicesSummaryOf(settings({
      resolved: { lockedAtScope: null, setAtScope: 'installation', value: { enabled: false, tiers } },
    }), false, tierT),
    { kind: 'any', locked: false, names: ['Basic', 'Deep work'], source: 'installation' },
  )
})

test('the choices page starts from the stored ladder, names what it inherits and who locked it', () => {
  const team = toChoicesSettings(settings({
    above: { setAtScope: 'organization', value: { enabled: true, tiers } },
    resolved: { lockedAtScope: 'organization', setAtScope: 'organization', value: { enabled: true, tiers } },
    scope: 'team',
    teamId: 'team-1',
  }))
  assert.equal(team.lockedAbove, 'organisation')
  assert.equal(team.above?.source, 'organisation')
  assert.equal(team.above?.enabled, true)
  assert.equal(team.draft.source, 'inherit')
  assert.equal(team.lockedLevels.filter((level) => level.pair !== null).length, 2)

  const organisation = toChoicesSettings(settings({
    above: { setAtScope: 'installation', value: { enabled: false, tiers: [tiers[0]!] } },
    own: { locked: true, value: { enabled: true, tiers } },
    resolved: { lockedAtScope: 'organization', setAtScope: 'organization', value: { enabled: true, tiers } },
  }))
  // An organisation's own lock is its own to change; only a lock above is a lock here.
  assert.equal(organisation.lockedAbove, null)
  assert.equal(organisation.above?.source, 'installation')
  assert.equal(organisation.draft.source, 'own')
  assert.equal(organisation.draft.locked, true)

  const alone = toChoicesSettings(settings({}))
  assert.equal(alone.above, null, 'nothing above the organisation to inherit')
})

const profile = (lifecycleStatus: CuratedProfile['lifecycleStatus'], enabled: boolean): CuratedProfile => ({
  enabled, id: `${lifecycleStatus}-${enabled}`, label: 'x', lifecycleStatus, mode: 'single',
  routeGraph: { stages: [{ id: 'answer', model: 'm', provider: 'p', role: 'executor' }] },
})

test('the profiles summary counts offered, waiting and hidden, and retired ones are none of those', () => {
  assert.deepEqual(profilesSummaryOf(undefined, true), { loading: true })
  assert.deepEqual(profilesSummaryOf(undefined, false), { hidden: 0, offered: 0, waiting: 0 })
  assert.deepEqual(
    profilesSummaryOf([profile('approved', true), profile('approved', false), profile('draft', true), profile('deprecated', true)], false),
    { hidden: 1, offered: 1, waiting: 1 },
  )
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
