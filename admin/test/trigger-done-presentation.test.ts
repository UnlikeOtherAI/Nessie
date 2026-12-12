import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import type { AgentTriggerRecord } from '../src/lib/api-client'
import { buildSubmitPayload, getEditState } from '../src/components/features/triggers/trigger-config'
import {
  canRunTriggerNow,
  getScheduleSummary,
  getTriggerStatusColor,
  getTriggerTone,
} from '../src/components/features/triggers/trigger-presentation'
import { triggerStateSentence, triggerStatusSentence } from '../src/lib/status-sentences'

/**
 * A done one-off schedule, as the admin shows it
 * (docs/standards/done-schedules.md). The server says which triggers are done
 * (`AgentTriggerRecord.done`); these functions are the only place the admin
 * turns that into a word, a tone and the controls a row offers.
 */

const trigger = (overrides: Partial<AgentTriggerRecord>): AgentTriggerRecord => ({
  agentId: 'agent', config: {}, createdAt: '2026-10-30T10:00:00.000Z', enabled: true, id: 'trigger',
  name: 'Release reminder', status: 'active', type: 'scheduled', updatedAt: '2026-10-31T02:38:04.000Z',
  ...overrides,
} as AgentTriggerRecord)

// The two rows a one-off leaves behind, by the door that made it.
const fromAgent = trigger({ config: { mode: 'once', at: '2026-10-31T02:38:00.000Z' }, done: true,
  lastFiredAt: '2026-10-31T02:38:04.000Z', status: 'active' })
const fromEditor = trigger({ config: { prompt: 'Remind the team' }, done: true, status: 'paused' })

test('a done one-off reads as Done whatever status it is stored with', () => {
  for (const done of [fromAgent, fromEditor]) {
    const state = triggerStateSentence(done)
    assert.equal(state.label, 'Done')
    assert.equal(state.tone, 'muted')
    assert.match(state.sentence, /Give it a new time to run it again\.$/)
    assert.equal(getTriggerTone(done), 'muted')
    assert.equal(getTriggerStatusColor(done), 'var(--tx3)')
  }
  // The stored status still words every trigger that is not done.
  for (const status of ['active', 'paused', 'error', 'needs_reauthorization'] as const) {
    assert.deepEqual(triggerStateSentence(trigger({ status })), triggerStatusSentence(status))
  }
  assert.equal(triggerStateSentence(trigger({ status: 'active' })).label, 'On')
})

test('a done one-off offers no Run now, and has no time left to state', () => {
  assert.equal(canRunTriggerNow(fromAgent), false, 'the fire route takes only an enabled, active trigger')
  assert.equal(canRunTriggerNow(fromEditor), false)
  assert.equal(canRunTriggerNow(trigger({ nextRunAt: '2099-01-01T09:00:00.000Z' })), true)
  assert.equal(getScheduleSummary(fromAgent), 'One-off')
  assert.equal(getScheduleSummary(fromEditor), 'One-off')
  // A one-off that is not done but has no run left (stopped by a failure) keeps the fuller line.
  assert.equal(getScheduleSummary(trigger({ status: 'error' })), 'One-off (no run scheduled)')
})

test('editing a done one-off asks for a new time and saves it, which is what makes it live again', () => {
  const form = getEditState(fromEditor, [])
  assert.equal(form.scheduleMode, 'once')
  assert.equal(form.nextRunAt, '', 'no stale time is offered back')
  const untimed = buildSubmitPayload(form, 'edit', fromEditor)
  assert.ok('error' in untimed, 'a done one-off cannot be saved without a time')

  const retimed = buildSubmitPayload({ ...form, enabled: true, nextRunAt: '2099-01-01T09:00' }, 'edit', fromEditor)
  assert.ok('payload' in retimed)
  assert.equal(retimed.payload.enabled, true)
  assert.equal(retimed.payload.nextRunAt, new Date('2099-01-01T09:00').toISOString())
})

test('every surface that words a trigger\'s state reads the one sentence, and none works out done for itself', () => {
  const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')
  const surfaces = [
    '../src/components/features/agents/AgentTriggerRow.tsx',
    '../src/components/features/triggers/TriggersTable.tsx',
    '../src/pages/TriggerDetailPage.tsx',
    '../src/components/features/workflows/WorkflowInstallationDetail.tsx',
    '../src/components/features/agents/todos/ScheduledTodoTemplate.tsx',
  ]
  for (const surface of surfaces) assert.match(read(surface), /triggerStateSentence\(/, surface)
  // The rule lives on the server. Nothing in the admin may rebuild it from the
  // stored config and a missing next run.
  const sources = [...surfaces, '../src/components/features/agents/AgentTriggerPanel.tsx',
    '../src/components/features/agents/AgentDoneSchedules.tsx',
    '../src/components/features/triggers/trigger-presentation.ts', '../src/lib/status-sentences.ts']
  for (const source of sources) {
    assert.doesNotMatch(read(source), /mode\s*===?\s*'once'/, `${source} must not re-derive a done one-off`)
  }
})
