import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClientError } from '@nessie/client-core'
import {
  DeepCrmReadinessStateSchema,
  type DeepCrmReadiness,
  type IntegratedProductResponse,
} from '@nessie/schemas'

import i18n from '../src/i18n/i18n.js'
import { loadAllTestLanguages } from './support/localization-assertions.js'
import {
  crmSettingsReadinessCopy,
  readinessCopy,
  syncFailureCopy,
} from '../src/components/features/deep-crm/deep-crm-readiness-copy.js'
import { readDeepCrmReadiness } from '../src/facades/integrations/deep-crm-hooks.js'

await loadAllTestLanguages()
await i18n.changeLanguage('en-GB')

/**
 * Verification case 35 (docs/plans/2026-09-28-deepcrm-agent-tools/
 * waves-and-verification.md): `readinessCopy` has words for every `crm.state`
 * and throws on one it does not know — never a guessed sentence about access.
 */

const readiness = (overrides: Partial<DeepCrmReadiness> = {}): DeepCrmReadiness => ({
  crmSettingsPath: '/comms/crm-settings',
  explicitCount: 28,
  groupCount: 8,
  health: { at: '2026-09-29T08:00:00.000Z', reason: null, state: 'ok' },
  lastSyncedAt: '2026-09-29T08:00:00.000Z',
  state: 'ready',
  toolCount: 75,
  viewer: { canConfigure: true, role: 'owner', signedIn: true },
  ...overrides,
})

const context = {
  agentsTabHref: '/admin/apps/deep-crm?tab=agents',
  formatTime: () => '5 min ago',
  teamName: 'Sales',
}
const member = { canConfigure: false, role: 'member' as const, signedIn: true }

test('every readiness state has words, for someone who may configure and someone who may not', () => {
  for (const state of DeepCrmReadinessStateSchema.options) {
    for (const viewer of [readiness().viewer, member]) {
      const copy = readinessCopy(readiness({ state, viewer }), context)
      assert.ok(copy.headline.length > 0, `${state} has a headline`)
      assert.ok(!copy.headline.includes('readiness.'), `${state} headline is a key, not words`)
      if (!viewer.canConfigure) assert.deepEqual(copy.controls, [], `${state}: a member is offered nothing to press`)
    }
  }
})

test('an unknown state throws rather than guessing', () => {
  assert.throws(
    () => readinessCopy(readiness({ state: 'paused' as DeepCrmReadiness['state'] }), context),
    /no words for readiness state "paused"/,
  )
  assert.throws(
    () => crmSettingsReadinessCopy(readiness({ state: 'paused' as DeepCrmReadiness['state'] }), context),
    /paused/,
  )
})

test('ready: on for the team, its tools and groups, when it was synced — Refresh and the Agents tab', () => {
  const copy = readinessCopy(readiness(), context)
  assert.equal(copy.headline, 'On for Sales')
  assert.equal(copy.detail, '75 tools in 8 groups · synced 5 min ago')
  assert.deepEqual(copy.controls, ['refresh'])
  assert.deepEqual(copy.link, { href: '/admin/apps/deep-crm?tab=agents', label: 'Choose which tools each agent holds' })
})

test('not selected: the way to the one switch, or who to ask', () => {
  const owner = readinessCopy(readiness({ state: 'not_selected' }), context)
  assert.equal(owner.headline, "Not this team's CRM.")
  assert.deepEqual(owner.link, { href: '/comms/crm-settings', label: 'Choose DeepCRM in Clients › CRM settings' })
  const asked = readinessCopy(readiness({ state: 'not_selected', viewer: member }), context)
  assert.equal(asked.link, null)
  assert.equal(asked.note, "Ask a team owner or admin to choose DeepCRM as the team's CRM.")
})

test('not synced and needs reauthorization offer Sync as me, and say it keeps the list current as you', () => {
  const notSynced = readinessCopy(readiness({ lastSyncedAt: null, state: 'not_synced' }), context)
  assert.equal(notSynced.headline, "DeepCRM is Sales's CRM, but its tools have not been read yet.")
  assert.deepEqual(notSynced.controls, ['sync_as_me'])
  assert.equal(notSynced.note, 'The list will be kept up to date as you.')

  const stale = readinessCopy(readiness({
    health: { at: '2026-09-29T08:00:00.000Z', reason: 'uoa_refused', state: 'needs_reauthorization' },
    state: 'needs_reauthorization',
  }), context)
  assert.equal(stale.headline, 'Needs attention.')
  assert.match(stale.detail ?? '', /has not been refreshed since 5 min ago/)
  assert.match(stale.detail ?? '', /Agents keep the tools they have\./)
  assert.deepEqual(stale.controls, ['sync_as_me'])
})

test('unavailable is two sentences: not configured (nothing to press) or unreachable (Refresh)', () => {
  const notConfigured = readinessCopy(readiness({
    health: { at: null, reason: 'not_configured', state: 'unavailable' },
    state: 'unavailable',
  }), context)
  assert.equal(notConfigured.headline, 'Not set up on this Nessie.')
  assert.deepEqual(notConfigured.controls, [])

  const unreachable = readinessCopy(readiness({
    health: { at: '2026-09-29T08:00:00.000Z', reason: 'deepcrm_unreachable', state: 'unavailable' },
    state: 'unavailable',
  }), context)
  assert.equal(unreachable.headline, 'DeepCRM could not be reached.')
  assert.deepEqual(unreachable.controls, ['refresh'])

  const unknownReason = readinessCopy(readiness({
    health: { at: null, reason: 'something_new', state: 'unavailable' },
    state: 'unavailable',
  }), context)
  assert.equal(unknownReason.headline, 'DeepCRM could not be reached.', 'an unknown reason still draws')
})

test('the Clients CRM settings line: agents and a link when ready, Sync as me when not synced, nothing when not chosen', () => {
  const ready = crmSettingsReadinessCopy(readiness(), context)
  assert.match(ready?.headline ?? '', /Agents use DeepCRM for this team as the person they act for\./)
  assert.equal(ready?.link?.href, '/admin/agents')
  const notSynced = crmSettingsReadinessCopy(readiness({ state: 'not_synced' }), context)
  assert.equal(notSynced?.headline, 'Agents can use DeepCRM once its tools are read.')
  assert.deepEqual(notSynced?.controls, ['sync_as_me'])
  assert.equal(crmSettingsReadinessCopy(readiness({ state: 'not_selected' }), context), null)
})

test('a refused Refresh or Sync as me is said in words for each code', () => {
  const refusal = (code: string, status: number, details?: unknown) =>
    syncFailureCopy(new ApiClientError('refused', code, status, details))
  assert.match(refusal('DEEP_CRM_NOT_TEAM_CRM', 409), /not this team's CRM any more/)
  assert.match(refusal('DEEPCRM_SIGN_IN_REQUIRED', 403), /Sign in with UnlikeOtherAI/)
  assert.match(refusal('DEEP_CRM_SYNC_FORBIDDEN', 403), /Only a team owner or admin/)
  assert.equal(refusal('DEEP_CRM_UNAVAILABLE', 503, { reason: 'not_configured' }), 'DeepCRM is not set up on this Nessie.')
  assert.match(refusal('DEEP_CRM_UNAVAILABLE', 503, { reason: 'deepcrm_unreachable' }), /could not be reached/)
  assert.match(syncFailureCopy(new Error('network')), /could not be read/)
})

test('the products list: a verdict read through its schema, a broken one an error, none outside a team', () => {
  const product = (crm: unknown) => ({ crm, slug: 'deep-crm' }) as unknown as IntegratedProductResponse
  const read = readDeepCrmReadiness({ data: [product(readiness())], isError: false, isPending: false })
  assert.equal(read.readiness?.state, 'ready')
  assert.equal(read.isError, false)

  const broken = readDeepCrmReadiness({ data: [product({ state: 'ready' })], isError: false, isPending: false })
  assert.equal(broken.readiness, null)
  assert.equal(broken.isError, true)

  const absent = readDeepCrmReadiness({ data: [product(undefined)], isError: false, isPending: false })
  assert.equal(absent.readiness, null)
  assert.equal(absent.isError, false)
  assert.equal(readDeepCrmReadiness({ data: [], isError: false, isPending: false }).product, null)
})
