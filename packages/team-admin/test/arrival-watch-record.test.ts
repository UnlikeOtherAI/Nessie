import assert from 'node:assert/strict'
import test from 'node:test'

import { mapTriggerRecord } from '../src/trigger-core.js'
import { mergeTriggerConfigPreservingIdentity, stripServerOwnedTriggerConfig } from '../src/trigger-config-identity.js'

/**
 * An arrival watch on the trigger record (docs/standards/arrival-watches.md):
 * the server says its state once, and no generic trigger write can make or
 * change a watch.
 */

const watch = { version: 1, source: 'email', label: 'Montage DDR5 replies', from: ['@montage-tech.cn'],
  until: '2999-01-16T10:00:00.000Z', repeat: false }

const row = (fields: Partial<Parameters<typeof mapTriggerRecord>[0]> = {}): Parameters<typeof mapTriggerRecord>[0] => ({
  agentId: null, config: { events: ['comms.email.received'], filter: { connectionId: 'account' }, watch },
  createdAt: new Date('2026-12-17T00:00:00.000Z'), description: null, enabled: true,
  id: '4f7d1c00-0e64-4d10-a517-0d0b69c1d010', lastFiredAt: null, name: 'Montage DDR5 replies', nextRunAt: null,
  status: 'active', targetChannelId: null, targetThreadId: null, reportThreadId: null, type: 'event',
  updatedAt: new Date('2026-12-17T00:00:00.000Z'), workflowInstallationId: null, ...fields,
})

test('a watch reads as watching, arrived once it ended on its arrival, and ended when stopped or out of time', () => {
  assert.equal(mapTriggerRecord(row()).watchState, 'watching')
  assert.equal(mapTriggerRecord(row({ lastFiredAt: new Date() })).watchState, 'watching',
    'a wake alone is not an arrival: it may be deciding, or have found it was not the awaited one')
  assert.equal(mapTriggerRecord(row({ enabled: false, lastFiredAt: new Date(), config: { ...row().config as object,
    watch: { ...watch, endedAt: '2026-12-18T00:00:00.000Z', arrivedAt: '2026-12-18T00:00:00.000Z' } } })).watchState,
  'arrived')
  const paused = mapTriggerRecord(row({ enabled: false, status: 'paused' }))
  assert.equal(paused.watchState, 'watching', 'a paused watch can be resumed; its status says it is paused')
  assert.equal(paused.status, 'paused')
  assert.equal(mapTriggerRecord(row({ enabled: false,
    config: { ...row().config as object, watch: { ...watch, endedAt: '2026-12-18T00:00:00.000Z' } } })).watchState, 'ended')
  assert.equal(mapTriggerRecord(row({ config: { ...row().config as object, watch: { ...watch, until: '2020-01-01T00:00:00.000Z' } } }))
    .watchState, 'ended')
})

test('an ordinary event trigger has no watch state', () => {
  const record = mapTriggerRecord(row({ config: { events: ['comms.email.received'] } }))
  assert.equal(Object.hasOwn(record, 'watchState'), false)
})

test('a generic trigger write can neither add a watch nor change one', () => {
  assert.deepEqual(stripServerOwnedTriggerConfig({ events: ['comms.slack.message'], watch }),
    { events: ['comms.slack.message'] })
  const existing = { events: ['comms.email.received'], filter: { connectionId: 'account' }, watch, prompt: 'Tell me' }
  assert.deepEqual(mergeTriggerConfigPreservingIdentity(existing, { prompt: 'Tell me in English', watch: { ...watch, until: '3000-01-01T00:00:00.000Z' } }),
    { ...existing, prompt: 'Tell me in English' })
})
