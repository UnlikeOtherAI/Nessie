import test from 'node:test'
import assert from 'node:assert/strict'
import type { DevWorkSession } from '@nessie/schemas'
import { devWorkStage } from '../src/services/dev-work-stage.js'

test('delivery, holds and requests take precedence over running work', () => {
  const active = { taskStatus: 'in_progress', status: 'active', sessions: [], awaitsAnswer: false,
    answeredByViewer: false, hold: false, pullRequest: null }
  assert.equal(devWorkStage(active).stage, 'working')
  assert.equal(devWorkStage({ ...active, awaitsAnswer: true }).stage, 'waiting')
  assert.equal(devWorkStage({ ...active, answeredByViewer: true }).stage, 'needs_you')
  assert.deepEqual(devWorkStage({ ...active, answeredByViewer: true, hold: true }), { stage: 'blocked', stageReason: 'hold' })
  assert.equal(devWorkStage({ ...active, taskStatus: 'done' }).stage, 'done')
  assert.equal(devWorkStage({ ...active, taskStatus: 'review' }).stage, 'review')
  const session: DevWorkSession = { source: 't3', id: 'link', role: 'implementer', title: 'Build',
    state: 'waiting', waiting: null, machine: null, provider: null, model: null, parentId: null,
    startedAt: null, updatedAt: '2026-12-07T12:00:00.000Z', openUrl: null, watchPath: null }
  const paused = { ...session, machine: { id: 'host', label: 'Host' } }
  const onPause = { ...active, sessions: [paused], pausedMachines: new Set(['host']) }
  assert.deepEqual(devWorkStage(onPause), { stage: 'paused', stageReason: 'work_paused' })
  assert.equal(devWorkStage({ ...onPause, sessions: [paused, session] }).stage, 'waiting')
  assert.deepEqual(devWorkStage({ ...active, refusal: 'pinned_elsewhere' }), { stage: 'waiting', stageReason: 'pinned_elsewhere' })
  assert.deepEqual(devWorkStage({ ...active, sessions: [session] }), { stage: 'waiting', stageReason: null })
  assert.equal(devWorkStage({ ...active, sessions: [{ ...session, role: 'reviewer' }] }).stage, 'review')
  assert.equal(devWorkStage({ ...active, pullRequest: { number: 1, state: 'merged', checks: null,
    url: 'https://example.org/pulls/1' } }).stageReason, 'awaiting_delivery')
})
