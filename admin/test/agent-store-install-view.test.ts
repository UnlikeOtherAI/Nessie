import assert from 'node:assert/strict'
import test from 'node:test'

import { AgentInstallBodySchema, type AgentInstallPlan } from '@nessie/schemas'

import {
  canSubmitInstall,
  initialInstallState,
  installBody,
  installGroups,
  planModelOption,
  toggled,
} from '../src/components/features/agent-store/install-view.js'
import type { AgentModelOption } from '../src/lib/api-client.js'

/**
 * Adding an agent from the store: the listing supplies what each choice starts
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
const OPTIONS: AgentModelOption[] = [
  option('openai', 'gpt-5-mini', { modelSubscriptionId: SUBSCRIPTION, source: 'subscription' }),
  option('openai', 'gpt-5-mini'),
  option('anthropic', 'claude-sonnet-5'),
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
  modelHint: { displayName: 'GPT-5 mini', model: 'gpt-5-mini', provider: 'openai', tierLevel: 2 },
  name: 'Refund Desk',
  teamName: 'Customer Support',
  tools: [{ id: 'web_search', name: 'Web search' }, { id: 'documents', name: 'Documents' }],
  ...overrides,
})

test('the recommended model is preselected from the shared purse, never a personal plan', () => {
  const chosen = planModelOption(plan(), OPTIONS)
  assert.equal(chosen?.source, 'ledger')
  assert.equal(chosen?.modelSubscriptionId, undefined)
})

test('a recommendation this team cannot choose leaves the model for the installer to pick', () => {
  assert.equal(planModelOption(plan({ model: { model: 'gpt-9', provider: 'openai' } }), OPTIONS), null)
  assert.equal(planModelOption(plan({ model: null }), OPTIONS), null)
  const state = initialInstallState(plan({ model: null }), OPTIONS)
  assert.equal(canSubmitInstall(state), false)
  assert.equal(installBody(state, plan({ model: null })), null)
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
