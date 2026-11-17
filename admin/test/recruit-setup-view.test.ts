import assert from 'node:assert/strict'
import test from 'node:test'

import type { NessieRecruitSetup } from '@nessie/schemas'

import {
  agentToolControlPath,
  NESSIE_RECRUITS_SHELF_PATH,
  recruitHiredChannelPath,
  recruitParamId,
  recruitSetupView,
  recruitShelfPath,
} from '../src/components/features/recruits/recruit-setup-view.js'

/**
 * A hired recruit's setup list: each row says whether its step is done and,
 * for a reader who can do it, opens the exact control; a reader who cannot
 * gets no link. Nothing shows for another agent; one ready line replaces the
 * rows once every step is done. The doorways carry the channel there and back.
 */

const AGENT = '11111111-1111-4111-8111-111111111111'
const CHANNEL = '22222222-2222-4222-8222-222222222222'
const ENDPOINT = '33333333-3333-4333-8333-333333333333'
const SKILL = '44444444-4444-4444-8444-444444444444'

const pending = (canAct: boolean): NessieRecruitSetup => ({
  items: [
    { canAct, channelId: null, done: false, kind: 'project_channel' },
    { canAct, done: false, endpointId: null, kind: 'clients_role', needsRenewal: false },
    { available: false, canAct, done: false, kind: 'research' },
    { canAct, done: false, kind: 'client_records_connected' },
    { canAct, done: false, kind: 'client_records' },
    { done: false, kind: 'skill_published', skillId: null },
  ],
  recruitKey: 'sales-director',
})

const rowsOf = (setup: NessieRecruitSetup) => {
  const view = recruitSetupView(setup, AGENT)
  assert.equal(view.kind, 'rows')
  return view.kind === 'rows' ? view.rows : []
}

test('a step this reader can do opens its exact control', () => {
  assert.deepEqual(rowsOf(pending(true)).map((row) => [row.kind, row.href]), [
    ['project_channel', '/projects'],
    ['clients_role', '/comms/accounts'],
    ['research', '/admin/apps/deep-water?tab=connect'],
    ['client_records_connected', '/comms/crm-settings'],
    ['client_records', `/admin/agents/${AGENT}?tab=access#agent-tool-clients_crm_read`],
    ['skill_published', '/admin/advanced/skills'],
  ])
  assert.equal(agentToolControlPath(AGENT, 'clients_crm_read'),
    `/admin/agents/${AGENT}?tab=access#agent-tool-clients_crm_read`)
})

test('a step this reader cannot do has no link, so the row names who can', () => {
  const rows = rowsOf(pending(false))
  assert.deepEqual(rows.filter((row) => row.kind !== 'skill_published').map((row) => [row.canAct, row.href]),
    [[false, null], [false, null], [false, null], [false, null], [false, null]])
})

test('research for a team that has it opens the agents with access; a lapsed role opens its channel', () => {
  const rows = rowsOf({
    items: [
      { canAct: true, channelId: CHANNEL, done: true, kind: 'project_channel' },
      { canAct: true, done: false, endpointId: ENDPOINT, kind: 'clients_role', needsRenewal: true },
      { available: true, canAct: true, done: false, kind: 'research' },
      { done: false, kind: 'skill_published', skillId: SKILL },
    ],
    recruitKey: 'sales-director',
  })
  assert.deepEqual(rows.map((row) => [row.kind, row.done, row.href, row.unavailable, row.needsRenewal]), [
    ['project_channel', true, `/channels/${CHANNEL}`, false, false],
    ['clients_role', false, `/comms/accounts/${ENDPOINT}`, false, true],
    ['research', false, '/admin/apps/deep-water?tab=agents', false, false],
    ['skill_published', false, `/admin/advanced/skills/${SKILL}`, false, false],
  ])
})

test('nothing for another agent or before it loads; one ready line once every step is done', () => {
  assert.deepEqual(recruitSetupView(undefined, AGENT), { kind: 'none' })
  assert.deepEqual(recruitSetupView({ items: [], recruitKey: null }, AGENT), { kind: 'none' })
  assert.deepEqual(recruitSetupView({
    items: [
      { canAct: false, channelId: CHANNEL, done: true, kind: 'project_channel' },
      { canAct: false, done: true, endpointId: ENDPOINT, kind: 'clients_role', needsRenewal: false },
      { available: true, canAct: false, done: true, kind: 'research' },
      { canAct: false, done: true, kind: 'client_records_connected' },
      { canAct: false, done: true, kind: 'client_records' },
    ],
    recruitKey: 'sales-director',
  }, AGENT), { channelId: CHANNEL, kind: 'ready' })
})

test('a doorway carries its channel to the shelf, and the hire returns there with the new agent', () => {
  assert.equal(recruitShelfPath(), NESSIE_RECRUITS_SHELF_PATH)
  assert.equal(recruitShelfPath(ENDPOINT), `/admin/agent-store?forChannel=${ENDPOINT}`)
  assert.equal(recruitHiredChannelPath(ENDPOINT, AGENT), `/comms/accounts/${ENDPOINT}?hired=${AGENT}`)
  assert.equal(recruitParamId(ENDPOINT), ENDPOINT)
  assert.equal(recruitParamId('../../admin'), null, 'only an id-shaped value is read at all')
  assert.equal(recruitParamId(null), null)
})
