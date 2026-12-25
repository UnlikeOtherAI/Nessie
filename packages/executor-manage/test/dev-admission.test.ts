import assert from 'node:assert/strict'
import test from 'node:test'
import { defaultWorkingHours, EXECUTOR_HEARTBEAT_INTERVAL_MS, LOCAL_MCP_REFRESH_INTERVAL_MS,
  STANDALONE_T3_BRIDGE_VERSION } from '@nessie/schemas'
import { defaultDevSettings, evaluateDevAdmission, type DevAdmissionInput } from '../src/dev-admission.js'
import { standaloneT3Bridge } from '../src/dev-machine-state.js'

const now = new Date('2026-10-23T08:00:00Z')
const settings = defaultDevSettings(16, 32 * 1024 ** 3)
const machine: DevAdmissionInput = { settings, use: 'sessions', status: 'online', ownerPausedAt: null,
  pausedAt: null, pausedUntil: null, ownsWork: true, hasAccess: true, running: 0, platform: 'linux' }

test('Dev admission reports each structural refusal and keeps build capacity independent', () => {
  for (const [input, reason] of [
    [{ hasAccess: false }, 'no_access'], [{ status: 'offline' }, 'offline'], [{ status: 'paused' }, 'turned_off'],
    [{ ownerPausedAt: now }, 'owner_paused'], [{ requiredPlatform: 'windows' }, 'platform_mismatch'],
    [{ running: 4 }, 'slots_full'], [{ ownsWork: false }, 'not_lent'],
    [{ settings: { ...settings, sessions: { enabled: false, hours: null } } }, 'sessions_off'],
    [{ use: 'builds', settings: { ...settings, builds: { enabled: false, hours: null } } }, 'builds_off'],
  ] as const) assert.equal(evaluateDevAdmission({ ...machine, ...input }, now).reason, reason)
  assert.equal(evaluateDevAdmission({ ...machine, use: 'builds', running: 4 }, now).available, true)
})

test('the first read at a timed pause deadline admits starts', () => {
  const paused = { ...machine, pausedAt: new Date(0), pausedUntil: now }
  assert.deepEqual(evaluateDevAdmission(paused, new Date(+now - 1)),
    { available: false, reason: 'work_paused', changesAt: now.toISOString() })
  assert.equal(evaluateDevAdmission(paused, now).available, true)
})

test('within and outside invert at local boundaries across the London fall-back weekend', () => {
  for (const mode of ['within', 'outside'] as const) {
    const input = { ...machine, settings: { ...settings, sessions: { enabled: true,
      hours: { mode, hours: defaultWorkingHours('Europe/London') } } } }
    for (const [instant, inside, boundary] of [
      ['2026-10-23T08:00:00Z', true, '2026-10-23T16:00:00Z'],
      ['2026-10-23T16:00:00Z', false, '2026-10-26T09:00:00Z'],
      ['2026-10-25T01:30:00Z', false, '2026-10-26T09:00:00Z'],
    ] as const) {
      const allowed = inside === (mode === 'within')
      assert.deepEqual(evaluateDevAdmission(input, new Date(instant)), { available: allowed,
        reason: allowed ? null : 'outside_hours', changesAt: new Date(boundary).toISOString() })
    }
  }
})

test('overnight lending in Tokyo ends at the next local morning, including the UTC date boundary', () => {
  const hours = { mode: 'outside' as const, hours: defaultWorkingHours('Asia/Tokyo') }
  const input = { ...machine, settings: { ...settings, lendToTeam: true, sessions: { enabled: true, hours } },
    ownsWork: false }
  for (const instant of ['2026-12-07T14:59:00Z', '2026-12-07T15:00:00Z', '2026-12-07T23:59:59Z']) {
    assert.deepEqual(evaluateDevAdmission(input, new Date(instant)), {
      available: true, reason: null, changesAt: '2026-12-08T00:00:00.000Z',
    })
  }
  assert.equal(evaluateDevAdmission(input, new Date('2026-12-08T00:00:00Z')).reason, 'outside_hours')
})

test('the T3 bridge stays available between two sweeps of the local apps', () => {
  const bridge = (age: number) => standaloneT3Bridge({ localMcpObservedAt: now, localMcp: [{
    server: 't3-code', available: true, observedAt: new Date(+now - age).toISOString(),
    serverVersion: STANDALONE_T3_BRIDGE_VERSION,
  }] }, now)
  assert.equal(bridge(LOCAL_MCP_REFRESH_INTERVAL_MS), null)
  assert.equal(bridge(LOCAL_MCP_REFRESH_INTERVAL_MS + EXECUTOR_HEARTBEAT_INTERVAL_MS + 1), 't3_bridge_unavailable')
})
