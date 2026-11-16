import assert from 'node:assert/strict'
import test from 'node:test'

import { AgentInstallBodySchema, type AgentInstallPlan } from '@nessie/schemas'

import {
  canSubmitInstall,
  initialInstallState,
  installBody,
  installedMessage,
  installGroups,
  planModelOption,
  toggled,
} from '../src/components/features/agent-store/install-view.js'
import { TIER_OPTION_PROVIDER } from '../src/components/features/model-tiers/tier-options.js'
import type { AgentModelOption } from '../src/lib/api-client.js'
import i18n from '../src/i18n/i18n.js'

/**
 * Hiring an agent from the store: the listing supplies what each choice starts
 * as, and every choice — the model above all — is the installer's.
 */

const option = (provider: string, model: string, extra: Partial<AgentModelOption> = {}): AgentModelOption => ({
  displayName: model,
  model,
  provider,
  providerDisplayName: provider,
  source: 'ledger',
  ...extra,
})

const SUBSCRIPTION = '40000000-0000-4000-8000-000000000001'
// The installer's own plan, and the levels the team is offered.
const OPTIONS: AgentModelOption[] = [
  option('openai', 'gpt-5-mini', { modelSubscriptionId: SUBSCRIPTION, source: 'subscription' }),
  option(TIER_OPTION_PROVIDER, 'low'),
  option(TIER_OPTION_PROVIDER, 'medium'),
  option(TIER_OPTION_PROVIDER, 'high'),
]

const plan = (overrides: Partial<AgentInstallPlan> = {}): AgentInstallPlan => ({
  apps: [
    { appSlug: 'stripe', catalogueKey: 'stripe', name: 'Stripe', state: 'connected' },
    { appSlug: 'zendesk', catalogueKey: 'zendesk', name: 'Zendesk', state: 'connectable' },
    { appSlug: null, catalogueKey: 'erp', name: 'ERP', state: 'unavailable' },
  ],
  counts: { checklists: 1, documents: 3, examples: 1, lessons: 2, procedures: 3, schedules: 0 },
  grants: ['mailbox'],
  model: { model: 'gpt-5-mini', provider: 'openai' },
  modelHint: { displayName: 'GPT-5 mini', model: 'gpt-5-mini', provider: 'openai', tier: 'medium' },
  modelTier: 'medium',
  name: 'Refund Desk',
  teamName: 'Customer Support',
  tools: [{ id: 'web_search', name: 'Web search' }, { id: 'documents', name: 'Documents' }],
  ...overrides,
})

test('the recommended level is preselected from the shared purse, never a personal plan', () => {
  const chosen = planModelOption(plan(), OPTIONS)
  assert.equal(chosen?.model, 'medium')
  assert.equal(chosen?.source, 'ledger')
  assert.equal(chosen?.modelSubscriptionId, undefined)
})

test('a level this team is not offered starts on the nearest one it is, and no recommendation starts on none', () => {
  // Ultra is not offered here: a run would use High, so the dialog starts there.
  assert.equal(planModelOption(plan({ modelTier: 'ultra' }), OPTIONS)?.model, 'high')
  const none = plan({ modelHint: null, modelTier: null })
  assert.equal(planModelOption(none, OPTIONS), null)
  const state = initialInstallState(none, OPTIONS)
  assert.equal(canSubmitInstall(state), false)
  assert.equal(installBody(state, none), null)
})

test('the dialog opens with everything on that can be on, and only connected apps', () => {
  const state = initialInstallState(plan(), OPTIONS)
  assert.equal(state.name, 'Refund Desk')
  assert.equal(state.visibility, 'team')
  assert.deepEqual([...state.apps], ['stripe'])
  assert.deepEqual([...state.tools], ['web_search', 'documents'])
  assert.deepEqual(state.include, { checklists: true, documents: true, learned: true, schedules: true })
})

test('a kind the listing has nothing of is not offered and never posted as included', () => {
  assert.deepEqual(installGroups(plan().counts), { checklists: 1, documents: 3, learned: 6, schedules: 0 })
  const body = installBody(initialInstallState(plan(), OPTIONS), plan())
  assert.deepEqual(body?.include, { checklists: true, documents: true, learned: true, schedules: false })
})

test('the body carries the installer\'s own choices and passes the contract', () => {
  const start = initialInstallState(plan(), OPTIONS)
  const state = {
    ...start,
    // An app that is not connected cannot be switched on, whatever the set holds.
    apps: toggled(toggled(start.apps, 'zendesk', true), 'erp', true),
    include: { ...start.include, learned: false },
    model: OPTIONS[0] ?? null,
    name: '  Refunds  ',
    tools: toggled(start.tools, 'web_search', false),
    visibility: 'private' as const,
  }
  const body = installBody(state, plan())
  assert.deepEqual(body, {
    apps: ['stripe'],
    include: { checklists: true, documents: true, learned: false, schedules: false },
    model: 'gpt-5-mini',
    modelSubscriptionId: SUBSCRIPTION,
    name: 'Refunds',
    provider: 'openai',
    tools: ['documents'],
    visibility: 'private',
  })
  assert.equal(AgentInstallBodySchema.safeParse(body).success, true)

  // A level is posted as the level alone: never a model the installer did not name.
  const onLevel = installBody({ ...state, model: OPTIONS[3] ?? null }, plan())
  assert.equal(onLevel && 'modelTier' in onLevel ? onLevel.modelTier : null, 'high')
  assert.equal(onLevel && 'model' in onLevel, false)
  assert.equal(onLevel && 'provider' in onLevel, false)
})

test('a name of spaces cannot be submitted', () => {
  const state = { ...initialInstallState(plan(), OPTIONS), name: '   ' }
  assert.equal(canSubmitInstall(state), false)
  assert.equal(installBody(state, plan()), null)
})

test('toggling returns a new set and leaves the one it was given alone', () => {
  const before: ReadonlySet<string> = new Set(['a'])
  const after = toggled(before, 'b', true)
  assert.deepEqual([...before], ['a'])
  assert.deepEqual([...after], ['a', 'b'])
  assert.deepEqual([...toggled(after, 'a', false)], ['b'])
})


test('install drafts retain choices while current plan and model availability remain authoritative', async () => {
  const { installChoices, installChoicesSchema, resolveInstallChoices } = await import(
    '../src/components/features/agent-store/install-draft.js'
  )
  const state = { ...initialInstallState(plan(), OPTIONS), name: '', model: OPTIONS[0] ?? null,
    visibility: 'private' as const }
  const stored = JSON.parse(JSON.stringify(installChoices(state))) as unknown
  const parsed = installChoicesSchema.parse(stored)
  assert.equal(parsed.name, '', 'an unfinished empty name is still a restorable choice')
  assert.equal('model' in parsed, false, 'model availability records are not persisted')
  const restored = resolveInstallChoices(parsed, plan({ apps: [], tools: [] }), OPTIONS.slice(1))
  assert.equal(restored.visibility, 'private')
  assert.equal(restored.model, null, 'a missing personal subscription must not select a shared model')
  assert.deepEqual([...restored.apps], [])
  assert.deepEqual([...restored.tools], [])
  assert.equal(installBody(restored, plan()), null)
  assert.equal(installChoicesSchema.safeParse({ ...parsed, visibility: 'owner' }).success, false)
})

test('the hired toast says who the agent now works for, as the person chose', () => {
  const t = i18n.getFixedT('en-GB', 'agentStore')
  assert.equal(installedMessage(t, { name: 'Refund Desk', team: 'Customer Support', visibility: 'team' }),
    'Refund Desk now works for Customer Support.')
  assert.equal(installedMessage(t, { name: 'Refund Desk', team: 'Customer Support', visibility: 'private' }),
    'Refund Desk now works just for you.')
  // A plan with no team name still names who, never an empty team.
  assert.equal(installedMessage(t, { name: 'Refund Desk', team: null, visibility: 'team' }),
    'Refund Desk now works for your team.')
  const cs = i18n.getFixedT('cs', 'agentStore')
  assert.equal(installedMessage(cs, { name: 'Refund Desk', team: null, visibility: 'private' }),
    'Refund Desk teď pracuje jen pro vás.')
})
