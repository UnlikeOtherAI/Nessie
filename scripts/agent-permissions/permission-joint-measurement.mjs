import { link, readFile, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { setTimeout as sleep } from 'node:timers/promises'

const epochNow = () => performance.timeOrigin + performance.now()
const identifier = /^[a-z][a-z0-9-]{0,63}$/
const hash = /^[a-f0-9]{64}$/

async function publish(directory, name, record) {
  const temporary = join(directory, name + '.pending')
  await writeFile(temporary, JSON.stringify(record) + '\n', { flag: 'wx', mode: 0o600 })
  try {
    await link(temporary, join(directory, name))
  } finally {
    await unlink(temporary)
  }
}

async function read(directory, name) {
  try {
    return JSON.parse(await readFile(join(directory, name), 'utf8'))
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    return null
  }
}

async function wait(directory, timeoutMs, inspect) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120_000) {
    throw new RangeError('Expected a bounded joint start timeout')
  }
  const deadline = performance.now() + timeoutMs
  do {
    const abandoned = await read(directory, 'abandon.json')
    if (abandoned) throw new Error('Joint measurement abandoned: ' + abandoned.reason)
    const result = await inspect()
    if (result) return result
    await sleep(20)
  } while (performance.now() < deadline)
  throw new Error('Timed out waiting for joint measurement readiness')
}

async function abandon(directory, error) {
  try {
    await publish(directory, 'abandon.json', { reason: String(error) })
  } catch (publishError) {
    if (publishError.code !== 'EEXIST') throw publishError
  }
}

export function jointMeasurementEnabled() {
  return Boolean(process.env.NESSIE_PERMISSION_JOINT_DIR)
}

export async function joinPermissionStart(fixture, planSha256, calibrationSha256) {
  const directory = process.env.NESSIE_PERMISSION_JOINT_DIR
  if (!directory) return
  if (!identifier.test(fixture) || !hash.test(planSha256) || !hash.test(calibrationSha256)) {
    throw new Error('Joint measurement needs a fixture ID and frozen plan and calibration hashes')
  }
  const ready = { fixture, planSha256, calibrationSha256 }
  const timeoutMs = Number(process.env.NESSIE_PERMISSION_JOINT_TIMEOUT_MS ?? 90_000)
  await publish(directory, fixture + '-ready.json', ready)
  try {
    return await wait(directory, timeoutMs, async () => {
      const release = await read(directory, 'release.json')
      if (!release) return
      const enrolled = release.fixtures?.find(entry => entry.fixture === fixture)
      if (enrolled?.planSha256 !== planSha256 || enrolled?.calibrationSha256 !== calibrationSha256 ||
          !Number.isFinite(release.startEpochMs)) throw new Error('Joint release does not match calibrated fixture')
      if (epochNow() < release.startEpochMs) return
      return release
    })
  } catch (error) {
    await abandon(directory, error)
    throw error
  }
}

export async function releasePermissionStart(directory, fixtures, timeoutMs = 90_000) {
  if (!Array.isArray(fixtures) || fixtures.length < 2 || new Set(fixtures).size !== fixtures.length ||
      fixtures.some(fixture => !identifier.test(fixture))) throw new Error('Expected distinct fixture IDs')
  try {
    const enrolled = await wait(directory, timeoutMs, async () => {
      const ready = await Promise.all(fixtures.map(fixture => read(directory, fixture + '-ready.json')))
      return ready.every((entry, index) => entry?.fixture === fixtures[index] &&
        hash.test(entry.planSha256) && hash.test(entry.calibrationSha256)) ? ready : null
    })
    const release = { fixtures: enrolled, startEpochMs: epochNow() + 350 }
    await publish(directory, 'release.json', release)
    return release
  } catch (error) {
    await abandon(directory, error)
    throw error
  }
}

/** @typedef {{ key: string, attempt: string, requestId: string, startEpochMs: number, endEpochMs: number }} PermissionRequestInterval */

export function createPermissionRequestTimings() {
  const active = new Map()
  const complete = new Map()
  return {
    observe(phase, transportId, attempt, requestId) {
      if (!attempt) return
      if (phase === 'request') {
        active.set(transportId, { attempt, startEpochMs: epochNow() })
      } else {
        const interval = active.get(transportId)
        active.delete(transportId)
        if (interval?.attempt === attempt && requestId) {
          complete.set(requestId, { ...interval, requestId, endEpochMs: epochNow() })
        }
      }
    },
    /**
     * @param {string} key
     * @param {string} attempt
     * @param {string} requestId
     * @returns {PermissionRequestInterval}
     */
    validated(key, attempt, requestId) {
      const interval = complete.get(requestId)
      if (interval?.attempt !== attempt) throw new Error('Missing validated request interval: ' + attempt)
      complete.delete(requestId)
      return { key, ...interval }
    },
  }
}

export function summarizePermissionOverlap(intervals, minimumCases) {
  if (minimumCases !== undefined && (!Number.isSafeInteger(minimumCases) || minimumCases < 1)) {
    throw new RangeError('Expected a positive integer for the minimum concurrent cases')
  }
  const requests = new Set()
  const events = intervals.flatMap(({ key, requestId, startEpochMs, endEpochMs }) => {
    if (!key || !requestId || requests.has(requestId) ||
        !Number.isFinite(startEpochMs) || !Number.isFinite(endEpochMs) || endEpochMs <= startEpochMs) {
      throw new Error('Invalid or repeated measured request interval')
    }
    requests.add(requestId)
    return [[startEpochMs, 1, key], [endEpochMs, -1, key]]
  }).sort(([at, delta], [bt, other]) => at - bt || delta - other)
  const active = new Map()
  let activeRequests = 0
  let peakConcurrentRequests = 0
  let peakDistinctCases = 0
  let previousTime
  let millisecondsAtMinimum = 0
  for (const [time, delta, key] of events) {
    if (previousTime !== undefined && minimumCases !== undefined && active.size >= minimumCases) {
      millisecondsAtMinimum += time - previousTime
    }
    previousTime = time
    activeRequests += delta
    peakConcurrentRequests = Math.max(peakConcurrentRequests, activeRequests)
    const count = (active.get(key) ?? 0) + delta
    if (count) active.set(key, count)
    else active.delete(key)
    peakDistinctCases = Math.max(peakDistinctCases, active.size)
  }
  const summary = {
    requests: requests.size, distinctCases: new Set(intervals.map(row => row.key)).size, peakConcurrentRequests, peakDistinctCases,
  }
  if (minimumCases === undefined) return summary
  return { ...summary, minimumCases, millisecondsAtMinimum, reachedMinimum: millisecondsAtMinimum > 0 }
}
