import assert from 'node:assert/strict'
import test from 'node:test'
import { PILOT_RELOAD_INTERVAL_MS, reloadPilot, waitForPilotAdmission } from './pilot.mjs'

const publicId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const response = (method = 'GET', path = '/api/site-agent/pilot') => ({
  url: () => `https://api.example.test${path}`, request: () => ({ method: () => method }),
  status: () => 200, headerValue: async () => null,
  json: async () => ({ data: { enabled: true, canTeach: true, installationPublicId: publicId,
    extra: 'PRIVATE_SENTINEL' } }),
})

test('a fast team control cannot outrun the pilot GET from the same reload', async () => {
  let deliver, match, completed = false
  const order = []
  const page = {
    waitForResponse: (predicate) => {
      order.push('listen'); match = predicate
      return new Promise((resolve) => { deliver = resolve })
    },
    reload: async () => { order.push('reload') },
  }
  const result = reloadPilot(page, async () => { order.push('team') })
    .then((value) => { completed = true; return value })
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(order, ['listen', 'reload', 'team'])
  assert.equal(completed, false)
  assert.equal(match(response('OPTIONS')), false)
  assert.equal(match(response('GET', '/api/site-agent/other')), false)
  assert.equal(match(response()), true)
  deliver(response())
  const receipt = await result
  assert.deepEqual(receipt.pilot, { enabled: true, canTeach: true, installationPublicId: publicId })
  assert.equal(JSON.stringify(receipt).includes('PRIVATE_SENTINEL'), false)
})

test('a missing pilot response cannot reuse an earlier admission', async () => {
  const result = await reloadPilot({ waitForResponse: async () => { throw new Error('timeout') },
    reload: async () => {} }, async () => {})
  assert.equal(result, null)
})

const pilotResponse = ({ status = 200, enabled = true, canTeach = true, installationPublicId = publicId,
  malformed = false } = {}) => ({
  ...response(), status: () => status,
  json: async () => {
    if (malformed) throw new Error('PRIVATE_SENTINEL')
    return { data: { enabled, canTeach, installationPublicId }, private: 'PRIVATE_SENTINEL' }
  },
})

const poll = (steps, timeoutMs) => {
  let time = 0, index = -1
  const attempts = [], starts = [], sleeps = []
  const page = {
    waitForResponse: async () => {
      const step = steps[index + 1]
      if (step.missing) throw new Error('PRIVATE_SENTINEL')
      return pilotResponse(step)
    },
    reload: async () => {
      starts.push(time); index++
      if (steps[index].reloadError) throw new Error('PRIVATE_SENTINEL')
    },
  }
  const run = () => waitForPilotAdmission({ page, installationPublicId: publicId, timeoutMs,
    now: () => time, sleep: async (ms) => { sleeps.push(ms); time += ms },
    verifyTeam: async () => { if (steps[index].teamError) throw steps[index].teamError },
    onAttempt: async (attempt) => { attempts.push(attempt) } })
  return { run, attempts, starts, sleeps }
}

test('pilot reload cadence stays below the unchanged 16-instance per ten-minute limit', async () => {
  const pending = poll([...Array.from({ length: 11 }, () => ({ enabled: false })), {}])
  await pending.run()
  assert.equal(PILOT_RELOAD_INTERVAL_MS, 60_000)
  assert.equal(pending.starts.length, 12)
  for (const start of pending.starts) assert.ok(pending.starts.filter((value) => value >= start && value <= start + 600_000)
    .length < 16)
  assert.ok(pending.sleeps.every((ms) => ms >= 60_000))
  assert.equal(JSON.stringify(pending.attempts).includes('PRIVATE_SENTINEL'), false)
})

test('bounded rollout interruptions recover only on a fresh HTTP-200 exact teacher admission', async () => {
  const pending = poll([{ reloadError: true }, { teamError: new Error('PRIVATE_SENTINEL') },
    { installationPublicId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' }, { missing: true }, { canTeach: false }, {}])
  await pending.run()
  assert.equal(pending.attempts.length, 6)
  assert.equal(pending.attempts[0].failureCode, 'PILOT_RELOAD_FAILED')
  assert.equal(pending.attempts[1].failureCode, 'PILOT_TEAM_CONTROL_UNAVAILABLE')
  assert.equal(pending.attempts[2].installationMatches, false)
  assert.equal(pending.attempts[3].enabled, false, 'An unavailable response cannot retain the preceding admission')
  assert.equal(pending.attempts[4].canTeach, false)
  assert.deepEqual(pending.attempts[5], { httpStatus: 200, enabled: true, canTeach: true, installationMatches: true })
  assert.equal(JSON.stringify(pending.attempts).includes('PRIVATE_SENTINEL'), false)
})

test('repeated transport or service failures stop after three consecutive attempts', async () => {
  for (const step of [{ reloadError: true }, { missing: true }, { status: 503 }]) {
    const pending = poll([step, step, step, {}])
    await assert.rejects(pending.run(), { code: 'PILOT_RELOAD_FAILURE_LIMIT' })
    assert.equal(pending.starts.length, 3)
    assert.equal(JSON.stringify(pending.attempts).includes('PRIVATE_SENTINEL'), false)
  }
})

test('a rendered different team and HTTP refusal stop without polling around authorization or quota', async () => {
  const mismatch = poll([{ teamError: Object.assign(new Error('SELECTED_TEAM_MISMATCH'),
    { code: 'SELECTED_TEAM_MISMATCH' }) }, {}])
  await assert.rejects(mismatch.run(), { code: 'SELECTED_TEAM_MISMATCH' })
  assert.equal(mismatch.starts.length, 1)
  assert.deepEqual(mismatch.attempts, [])
  for (const status of [401, 403, 429]) for (const malformed of [false, true]) {
    const pending = poll([{ status, malformed }, {}])
    await assert.rejects(pending.run(), { code: 'PILOT_ADMISSION_REFUSED' })
    assert.equal(pending.starts.length, 1)
  }
})

test('the existing admission deadline does not create an early final document', async () => {
  const pending = poll([{ enabled: false }, {}], 30_000)
  await assert.rejects(pending.run(), { code: 'PILOT_ADMISSION_TIMEOUT' })
  assert.deepEqual(pending.starts, [0])
  assert.deepEqual(pending.sleeps, [30_000])
})
