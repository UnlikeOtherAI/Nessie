import assert from 'node:assert/strict'
import test from 'node:test'
import type { AgentTriggerRecord } from '../src/lib/api-client'
import { buildSubmitPayload, getEditState } from '../src/components/features/triggers/trigger-config'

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
