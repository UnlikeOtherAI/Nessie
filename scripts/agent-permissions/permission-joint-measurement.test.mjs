import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { releasePermissionStart, summarizePermissionOverlap } from './permission-joint-measurement.mjs'

const drive = `
import { runPermissionBatch } from ${JSON.stringify(new URL('./run-permission-batch.mjs', import.meta.url).href)}
import { joinPermissionStart } from ${JSON.stringify(new URL('./permission-joint-measurement.mjs', import.meta.url).href)}
const [fixture, address] = process.argv.slice(1)
const cases = [1, 2].map(index => ({ key: fixture + '-' + index }))
await joinPermissionStart(fixture, 'a'.repeat(64), 'b'.repeat(64))
const result = await runPermissionBatch(cases, { concurrency: 2, async execute({ key }) {
  const response = await fetch(address + '/' + key)
  if (await response.text() !== key) throw new Error('Echo request mismatch')
}})
if (result.failed) throw new Error(JSON.stringify(result))
`

async function localEcho(t, holdTogether) {
  const intervals = []
  let release
  const allArrived = new Promise(resolve => { release = resolve })
  const server = createServer(async (request, reply) => {
    const key = request.url.slice(1)
    const interval = { key, requestId: 'echo-' + key, startEpochMs: performance.timeOrigin + performance.now() }
    intervals.push(interval)
    if (intervals.length === 4) release()
    if (holdTogether) await allArrived
    await sleep(30)
    interval.endEpochMs = performance.timeOrigin + performance.now()
    reply.end(key)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    release()
    server.closeAllConnections()
    return new Promise(resolve => server.close(resolve))
  })
  return { intervals, address: 'http://127.0.0.1:' + server.address().port }
}

function child(t, fixture, address, dir) {
  const environment = { ...process.env, NESSIE_PERMISSION_JOINT_DIR: dir ?? '', NESSIE_PERMISSION_JOINT_TIMEOUT_MS: '5000' }
  const task = spawn(process.execPath, ['--input-type=module', '-e', drive, fixture, address], {
    env: environment, stdio: ['ignore', 'ignore', 'pipe'],
  })
  t.after(() => { if (task.exitCode === null) task.kill() })
  let error = ''
  task.stderr.on('data', output => { error += output })
  return once(task, 'exit').then(([code]) => assert.equal(code, 0, error))
}

test('isolated fixture pools release together and produce real overlapping loopback requests', { timeout: 10_000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'permission-joint-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const { intervals, address } = await localEcho(t, true)
  await Promise.all([
    child(t, 'first', address, directory),
    child(t, 'second', address, directory),
    releasePermissionStart(directory, ['first', 'second'], 5000),
  ])
  assert.deepEqual(summarizePermissionOverlap(intervals), { requests: 4, distinctCases: 4, peakConcurrentRequests: 4, peakDistinctCases: 4 })
})

test('serial fixture pools have separate request windows and peaks are not added', { timeout: 10_000 }, async t => {
  const { intervals, address } = await localEcho(t, false)
  await child(t, 'first', address)
  await child(t, 'second', address)
  assert.deepEqual(summarizePermissionOverlap(intervals), { requests: 4, distinctCases: 4, peakConcurrentRequests: 2, peakDistinctCases: 2 })
  // Concurrent repeats of one case remain one live case.
  assert.deepEqual(summarizePermissionOverlap(intervals.map(row => ({ ...row, key: 'same-case' }))),
    { requests: 4, distinctCases: 1, peakConcurrentRequests: 2, peakDistinctCases: 1 })
})

test('an unprepared fixture produces a bounded abandon without release', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'permission-abandon-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  await assert.rejects(releasePermissionStart(directory, ['first', 'missing'], 40), /Timed out/)
  await assert.rejects(releasePermissionStart(directory, ['first', 'missing']), /abandoned/)
})
