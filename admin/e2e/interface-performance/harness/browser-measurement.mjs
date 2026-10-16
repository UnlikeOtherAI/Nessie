import { cpus, freemem, hostname, loadavg, platform, release, totalmem } from 'node:os'
import { RequestLedger } from './request-ledger.mjs'

export const profiles = {
  standard: { cpuRate: 1, latency: 0, downloadThroughput: -1, uploadThroughput: -1 },
  constrained: { cpuRate: 4, latency: 80, downloadThroughput: 200_000, uploadThroughput: 93_750 },
}

let previousCpu = null
export const hostSnapshot = () => {
  const processors = cpus()
  const current = processors.reduce((sum, cpu) => ({ idle: sum.idle + cpu.times.idle,
    total: sum.total + Object.values(cpu.times).reduce((total, value) => total + value, 0) }), { idle: 0, total: 0 })
  const intervalMs = current.total - (previousCpu?.total ?? current.total)
  const cpuPercent = intervalMs > 0 ? 100 * (1 - (current.idle - previousCpu.idle) / intervalMs) : null
  previousCpu = current
  return { hostname: hostname(), platform: platform(), release: release(),
    cpuModel: processors[0]?.model ?? null, logicalCores: processors.length,
    freeMemoryBytes: freemem(), totalMemoryBytes: totalmem(),
    loadAverage: platform() === 'win32' ? null : loadavg(), cpuPercent,
    cpuMethod: 'Host CPU counter delta since previous snapshot; includes preceding browser work.',
    loadNote: platform() === 'win32' ? 'Load averages unavailable; retain the Windows CPU/process probe too.' : null }
}

export const installLongTaskObserver = async (context) => context.addInitScript(() => {
  window.__interfacePerformanceLongTasks = []
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      window.__interfacePerformanceLongTasks.push({ startTime: entry.startTime, duration: entry.duration })
    }
  }).observe({ type: 'longtask', buffered: true })
})

export const measureScenario = async ({ page, context, scenario, fixture, baseURL, profile, viewport }) => {
  const cdp = await context.newCDPSession(page)
  await cdp.send('Performance.enable')
  await cdp.send('Network.enable')
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: profiles[profile].cpuRate })
  const { latency, downloadThroughput, uploadThroughput } = profiles[profile]
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency, downloadThroughput, uploadThroughput })
  const metric = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics
    .map(({ name, value }) => [name, value]))
  const before = await metric()
  const boundary = await page.evaluate(() => ({ timeOrigin: performance.timeOrigin, now: performance.now() }))
  const ledger = new RequestLedger()
  const detach = ledger.attach(page)
  let readyMs
  let idleStartMs
  let failure
  const payloadBytes = (payload) => typeof payload === 'string'
    ? Buffer.byteLength(payload, 'utf8') : payload.byteLength
  const frames = { websocketSent: 0, websocketReceived: 0, websocketBytes: 0, eventSourceMessages: 0 }
  const observedSockets = []
  const observeSocket = (socket) => {
    const sent = ({ payload }) => {
      frames.websocketSent += 1; frames.websocketBytes += payloadBytes(payload)
    }
    const received = ({ payload }) => {
      frames.websocketReceived += 1; frames.websocketBytes += payloadBytes(payload)
    }
    socket.on('framesent', sent)
    socket.on('framereceived', received)
    observedSockets.push({ socket, sent, received })
  }
  page.on('websocket', observeSocket)
  cdp.on('Network.eventSourceMessageReceived', () => { frames.eventSourceMessages += 1 })
  try {
    await scenario.run({ page, context, baseURL, fixture, profile, viewport })
    readyMs = ledger.clock() - ledger.startedAt
    // Explicit observation window; readiness is the scenario's content assertion.
    await page.waitForTimeout(scenario.settleMs ?? 300)
    if (scenario.idleMs) {
      idleStartMs = ledger.clock() - ledger.startedAt
      await page.waitForTimeout(scenario.idleMs)
    }
  } catch (error) { failure = error } finally { await detach() }
  const after = await metric()
  const longTasks = await page.evaluate((start) => (window.__interfacePerformanceLongTasks ?? [])
    .filter((entry) => performance.timeOrigin !== start.timeOrigin || entry.startTime >= start.now), boundary)
  const result = {
    readyMs, requests: ledger.summary(), readyRequests: ledger.summary(readyMs),
    requestRecords: ledger.records, traffic: frames,
    idle: idleStartMs === undefined ? null : { durationMs: scenario.idleMs,
      requests: ledger.records.filter((row) => row.startedMs >= idleStartMs) },
    cpu: { taskDurationMs: 1000 * (after.TaskDuration - before.TaskDuration),
      scriptDurationMs: 1000 * (after.ScriptDuration - before.ScriptDuration), longTasks },
  }
  try {
    if (failure) throw Object.assign(failure, { measurement: result })
    await scenario.finalize?.({ page, fixture, result })
  } catch (error) {
    throw Object.assign(error, { measurement: result })
  } finally {
    page.off('websocket', observeSocket)
    for (const { socket, sent, received } of observedSockets) {
      socket.off('framesent', sent)
      socket.off('framereceived', received)
    }
    await cdp.detach()
  }
  return result
}
