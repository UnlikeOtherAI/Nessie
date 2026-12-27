import assert from 'node:assert/strict'
import test from 'node:test'
import type { AgentTriggerRecord } from '../src/lib/api-client'
import { buildSubmitPayload, getEditState } from '../src/components/features/triggers/trigger-config'
import { toDatetimeLocalValue, withCurrentFirstRun } from '../src/components/features/triggers/trigger-timing'

const saved = (type: 'interval' | 'scheduled', config: Record<string, unknown>): AgentTriggerRecord => ({
  id: 'saved-watch', name: 'Email watch', enabled: true, type,
  nextRunAt: '2026-10-13T22:04:25.789Z', config: { prompt: 'Read only the allowed sender.',
    handledUids: [173], launchOrigin: { userId: 'requester', teamId: 'team' }, ...config },
}) as unknown as AgentTriggerRecord

test('settings-only interval and cron edits omit every unchanged timing field', () => {
  for (const trigger of [saved('interval', { interval_minutes: 1, until: '2026-10-14T22:04:25.789Z' }),
    saved('scheduled', { cron: '* * * * *', timezone: 'UTC' })]) {
    const form = { ...getEditState(trigger, []), rollingStatus: true, name: 'Quieter email watch' }
    const result = buildSubmitPayload(form, 'edit', trigger)
    assert.ok('payload' in result)
    assert.equal(Object.hasOwn(result.payload, 'nextRunAt'), false)
    assert.deepEqual(result.payload.config, { rollingStatus: true })
    assert.deepEqual(trigger.config.handledUids, [173])
  }
})

test('explicit cadence and first-run changes remain timing patches; create keeps its timing', () => {
  const trigger = saved('interval', { interval_minutes: 1 })
  const form = getEditState(trigger, [])
  const cadence = buildSubmitPayload({ ...form, intervalMinutes: '2' }, 'edit', trigger)
  assert.ok('payload' in cadence)
  assert.deepEqual(cadence.payload.config, { interval_minutes: 2, rollingStatus: false })
  const first = buildSubmitPayload({ ...form, nextRunAt: '2026-10-14T10:15' }, 'edit', trigger)
  assert.ok('payload' in first)
  assert.equal(first.payload.nextRunAt, new Date('2026-10-14T10:15').toISOString())
  const create = buildSubmitPayload(form, 'create')
  assert.ok('payload' in create)
  assert.equal(create.payload.config?.interval_minutes, 1)
  assert.ok(create.payload.nextRunAt)
})

test('queued edits follow the recalculated interval clock unless First run was edited again', () => {
  const opened = saved('interval', { interval_minutes: 1 })
  const form = { ...getEditState(opened, []), intervalMinutes: '30', description: 'Queued notes' }
  const updated = { ...saved('interval', { interval_minutes: 30 }), nextRunAt: '2026-10-13T22:35:18.047Z' }
  const queued = withCurrentFirstRun(form, updated)
  assert.equal(queued.nextRunAt, toDatetimeLocalValue(updated.nextRunAt))
  const result = buildSubmitPayload(queued, 'edit', updated)
  assert.ok('payload' in result)
  assert.equal(Object.hasOwn(result.payload, 'nextRunAt'), false)
  const later = { ...form, firstRunEdit: 2 }
  assert.equal(withCurrentFirstRun(later, updated, 1), later, 'a newer choice survives the previous save')
  const ended = { ...updated, nextRunAt: undefined }
  assert.equal(withCurrentFirstRun(later, ended, 2).nextRunAt, '', 'stop time left no next run')
  assert.equal(withCurrentFirstRun(later, undefined), later, 'create keeps the chosen start')
})

test('creating and editing an interval use the complete number of minutes', () => {
  const trigger = saved('interval', { interval_minutes: 1 })
  const form = getEditState(trigger, [])
  for (const mode of ['create', 'edit'] as const) {
    const submit = (intervalMinutes: string) =>
      buildSubmitPayload({ ...form, intervalMinutes }, mode, mode === 'edit' ? trigger : undefined)
    for (const value of ['', '0', '-2', '1.9', '2x', '9007199254740992']) {
      const result = submit(value)
      assert.ok('error' in result, `${mode} must reject "${value}"`)
      assert.equal(result.field, 'intervalMinutes')
    }
    const changed = submit('1e2')
    assert.ok('payload' in changed)
    assert.equal(changed.payload.config?.interval_minutes, 100)
  }
  const same = buildSubmitPayload({ ...form, intervalMinutes: '1.0' }, 'edit', trigger)
  assert.ok('payload' in same)
  assert.equal(Object.hasOwn(same.payload.config ?? {}, 'interval_minutes'), false)
})
