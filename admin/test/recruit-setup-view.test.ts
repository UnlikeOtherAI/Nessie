import assert from 'node:assert/strict'
import test from 'node:test'

import type { NessieRecruitSetup } from '@nessie/schemas'

import {
  NESSIE_RECRUITS_SHELF_PATH,
  recruitSetupRows,
} from '../src/components/features/recruits/recruit-setup-view.js'

/**
 * A hired recruit's setup list: each row says whether its step is done and
 * opens the control that does it. Nothing shows for another agent, or once
 * every step is done.
 */

const AGENT = '11111111-1111-4111-8111-111111111111'
const CHANNEL = '22222222-2222-4222-8222-222222222222'
const ENDPOINT = '33333333-3333-4333-8333-333333333333'
const SKILL = '44444444-4444-4444-8444-444444444444'

const pending: NessieRecruitSetup = {
  items: [
    { channelId: null, done: false, kind: 'project_channel' },
    { done: false, endpointId: null, kind: 'clients_role' },
    { available: false, done: false, kind: 'research' },
    { done: false, kind: 'client_records' },
    { done: false, kind: 'skill_published', skillId: null },
  ],
  recruitKey: 'sales-director',
}

test('a step not done yet opens the place where it is set', () => {
  assert.deepEqual(recruitSetupRows(pending, AGENT), [
    { done: false, href: '/projects', kind: 'project_channel', unavailable: false },
    { done: false, href: '/comms/accounts', kind: 'clients_role', unavailable: false },
    { done: false, href: '/admin/apps/deep-water?tab=agents', kind: 'research', unavailable: true },
    { done: false, href: `/admin/agents/${AGENT}?tab=access`, kind: 'client_records', unavailable: false },
    { done: false, href: '/admin/advanced/skills', kind: 'skill_published', unavailable: false },
  ])
})

test('a step done opens what it is done on', () => {
  const rows = recruitSetupRows({
    items: [
      { channelId: CHANNEL, done: true, kind: 'project_channel' },
      { done: true, endpointId: ENDPOINT, kind: 'clients_role' },
      { available: true, done: false, kind: 'research' },
      { done: false, kind: 'skill_published', skillId: SKILL },
    ],
    recruitKey: 'sales-director',
  }, AGENT)
  assert.deepEqual(rows.map((row) => [row.kind, row.done, row.href, row.unavailable]), [
    ['project_channel', true, `/channels/${CHANNEL}`, false],
    ['clients_role', true, `/comms/accounts/${ENDPOINT}`, false],
    ['research', false, '/admin/apps/deep-water?tab=agents', false],
    ['skill_published', false, `/admin/advanced/skills/${SKILL}`, false],
  ])
})

test('no list for an agent that is not a recruit, before it loads, or once every step is done', () => {
  assert.deepEqual(recruitSetupRows(undefined, AGENT), [])
  assert.deepEqual(recruitSetupRows({ items: [], recruitKey: null }, AGENT), [])
  assert.deepEqual(recruitSetupRows({
    items: [
      { channelId: CHANNEL, done: true, kind: 'project_channel' },
      { done: true, endpointId: ENDPOINT, kind: 'clients_role' },
      { available: true, done: true, kind: 'research' },
      { done: true, kind: 'client_records' },
    ],
    recruitKey: 'sales-director',
  }, AGENT), [])
})

test('the doorways open the Agent Store, where the shelf is', () => {
  assert.equal(NESSIE_RECRUITS_SHELF_PATH, '/admin/agent-store')
})
