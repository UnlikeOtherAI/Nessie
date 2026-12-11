import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { releasePermissionStart, summarizePermissionOverlap } from './permission-joint-measurement.mjs'

const drive = `
import { runPermissionBatch } from ${JSON.stringify(new URL('./run-permission-batch.mjs', import.meta.url).href)}
import { joinPermissionStart } from ${JSON.stringify(new URL('./permission-joint-measurement.mjs', import.meta.url).href)}
const [fixture, address, width] = process.argv.slice(1)
const cases = Array.from({ length: Number(width) }, (_, index) => ({ key: fixture + '-' + index }))
await joinPermissionStart(fixture, 'a'.repeat(64), 'b'.repeat(64))
const result = await runPermissionBatch(cases, { concurrency: cases.length, async execute({ key }) {
  const response = await fetch(address + '/' + key)
  if (await response.text() !== key) throw new Error('Echo request mismatch')
}})
if (result.failed) throw new Error(JSON.stringify(result))
`

async function localEcho(t, expectedTogether = 0) {
  const intervals = []
  let release
  const allArrived = new Promise(resolve => { release = resolve })
  const server = createServer(async (request, reply) => {
    const key = request.url.slice(1)
    const interval = { key, requestId: 'echo-' + key, startEpochMs: performance.timeOrigin + performance.now() }
    intervals.push(interval)
    if (intervals.length === expectedTogether) release()
    if (expectedTogether) await allArrived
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

function child(t, fixture, address, dir, width = 2) {
  const environment = { ...process.env, NESSIE_PERMISSION_JOINT_DIR: dir ?? '', NESSIE_PERMISSION_JOINT_TIMEOUT_MS: '5000' }
  const task = spawn(process.execPath, ['--input-type=module', '-e', drive, fixture, address, String(width)], {
    env: environment, stdio: ['ignore', 'ignore', 'pipe'],
  })
  t.after(() => { if (task.exitCode === null) task.kill() })
  let error = ''
  task.stderr.on('data', output => { error += output })
  return once(task, 'exit').then(([code]) => assert.equal(code, 0, error))
}

test('isolated fixture pools release together and produce real overlapping loopback requests', { timeout: 10_000 }, async t => {
  const launched = performance.now()
  const width = 25
  const directory = await mkdtemp(join(tmpdir(), 'permission-joint-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const { intervals, address } = await localEcho(t, 2 * width)
  const [, , release] = await Promise.all([
    child(t, 'first', address, directory, width),
    child(t, 'second', address, directory, width),
    releasePermissionStart(directory, ['first', 'second'], 5000),
  ])
  const stats = summarizePermissionOverlap(intervals)
  const elapsedRequestWindowMs = Math.max(...intervals.map(row => row.endEpochMs)) -
    Math.min(...intervals.map(row => row.startEpochMs))
  t.diagnostic(JSON.stringify({ ...stats, elapsedRequestWindowMs, elapsedEndToEndMs: performance.now() - launched }))
  assert.deepEqual(stats, { requests: 50, distinctCases: 50, peakConcurrentRequests: 50, peakDistinctCases: 50 })
  const archives = await Promise.all(release.fixtures.map(async ({ fixture }) => {
    const path = join(directory, fixture + '-requests.json')
    const selected = intervals.filter(row => row.key.startsWith(fixture + '-'))
    await writeFile(path, JSON.stringify({ release, fixture, intervals: selected }))
    return path
  }))
  const cli = fileURLToPath(new URL('./permission-joint.mjs', import.meta.url))
  for (const minimum of [50, 51]) {
    const run = spawnSync(process.execPath, [cli, 'overlap', '--min-cases', String(minimum), ...archives], { encoding: 'utf8' })
    assert.equal(run.status, minimum === 50 ? 0 : 1, run.stderr)
    const report = JSON.parse(run.stdout)
    assert.deepEqual(report, summarizePermissionOverlap(intervals, minimum))
    assert.equal(report.reachedMinimum, minimum === 50)
    assert.equal(report.millisecondsAtMinimum > 0, minimum === 50)
    t.diagnostic(JSON.stringify(report))
  }
})

test('time at the requested width counts distinct simultaneous cases across disjoint windows', () => {
  const intervals = [
    ['a', 1, 5], ['a', 2, 4], ['b', 3, 6], ['a', 7, 11], ['b', 9, 12], ['c', 12, 13],
  ].map(([key, startEpochMs, endEpochMs], i) => ({ key, requestId: 'r' + i, startEpochMs, endEpochMs }))
  assert.equal(summarizePermissionOverlap(intervals, 2).millisecondsAtMinimum, 4)
  assert.equal(summarizePermissionOverlap(intervals, 3).reachedMinimum, false)
  assert.throws(() => summarizePermissionOverlap(intervals, 0), /positive integer/)
})

test('serial fixture pools have separate request windows and peaks are not added', { timeout: 10_000 }, async t => {
  const { intervals, address } = await localEcho(t)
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
