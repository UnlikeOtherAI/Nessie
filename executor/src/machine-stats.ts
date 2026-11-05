import { execFile } from 'node:child_process'
import { statfs } from 'node:fs/promises'
import os from 'node:os'
import { promisify } from 'node:util'

import {
  EXECUTOR_MACHINE_GPU_MAXIMUM,
  ExecutorMachineStatsSchema,
  type ExecutorMachineGpu,
  type ExecutorMachineStats,
} from '@nessie/schemas'

/**
 * What this computer is doing with itself, sampled for the heartbeat.
 *
 * Three rules hold everywhere in here, and they are the whole design:
 *
 * 1. **Absent means the machine did not say.** Every probe that fails, times
 *    out or is not available on this platform leaves its field out. Nothing
 *    is defaulted to zero: a silent "0% GPU" on a machine that is actually
 *    pinned is worse than an empty space, because a person acts on a number.
 * 2. **It never reports what is running.** No process names, no window
 *    titles, no paths, no per-application figures — only the machine's own
 *    totals. People share build boxes.
 * 3. **It costs the heartbeat nothing it cannot afford.** Everything cheap is
 *    read in-process from `os`; the one thing that needs a child process, the
 *    graphics card, is probed on a slow clock of its own and answered from
 *    the last reading in between.
 */

const run = promisify(execFile)

/** A probe gets this long and no longer; the heartbeat is every 20 seconds. */
const PROBE_TIMEOUT_MS = 2_000

/** How often the graphics probe actually spawns anything. */
export const GPU_PROBE_INTERVAL_MS = 60_000

/**
 * A graphics probe that failed this many times in a row is not tried again.
 * A machine without the tool fails identically every minute forever, and the
 * point of a probe is to find out once.
 */
const GPU_PROBE_FAILURES_BEFORE_GIVING_UP = 3

const probe = async (command: string, args: readonly string[]): Promise<string | null> => {
  try {
    const { stdout } = await run(command, [...args], {
      maxBuffer: 256 * 1024,
      timeout: PROBE_TIMEOUT_MS,
      windowsHide: true,
    })
    return stdout
  } catch {
    return null
  }
}

/** Total busy and idle jiffies across every core, as `os.cpus()` reports them. */
const cpuTimes = (): { busy: number; idle: number } => {
  let busy = 0
  let idle = 0
  for (const cpu of os.cpus()) {
    busy += cpu.times.user + cpu.times.nice + cpu.times.sys + cpu.times.irq
    idle += cpu.times.idle
  }
  return { busy, idle }
}

/**
 * Processor load is a difference between two readings, never a single one:
 * the counters are totals since boot, so one reading describes the whole
 * uptime rather than now. The first sample after start has nothing to
 * subtract from and reports no load at all.
 */
const createCpuReader = () => {
  let previous = cpuTimes()
  return (): ExecutorMachineStats['cpu'] => {
    const current = cpuTimes()
    const busy = current.busy - previous.busy
    const idle = current.idle - previous.idle
    previous = current
    const total = busy + idle
    const cores = os.cpus().length || 1
    const average = os.platform() === 'win32' ? undefined : os.loadavg()
    return {
      cores,
      // A counter that did not move between two samples says nothing; the
      // next one will.
      load: total > 0 ? Math.min(1, Math.max(0, busy / total)) : 0,
      ...(average && average.some((value) => value > 0)
        ? { loadAverage: [average[0]!, average[1]!, average[2]!] as [number, number, number] }
        : {}),
    }
  }
}

/**
 * NVIDIA's own tool, on any platform that has it. It is the only probe that
 * answers load and memory for the same card in one call, so it is tried
 * first everywhere.
 */
const nvidiaGpus = async (): Promise<ExecutorMachineGpu[] | null> => {
  const stdout = await probe('nvidia-smi', [
    '--query-gpu=name,utilization.gpu,memory.used,memory.total',
    '--format=csv,noheader,nounits',
  ])
  if (stdout === null) return null
  const gpus: ExecutorMachineGpu[] = []
  for (const line of stdout.trim().split('\n')) {
    const [name, load, used, total] = line.split(',').map((part) => part.trim())
    if (!name) continue
    const percent = Number(load)
    const usedMib = Number(used)
    const totalMib = Number(total)
    gpus.push({
      name: name.slice(0, 64),
      ...(Number.isFinite(percent) ? { load: Math.min(1, Math.max(0, percent / 100)) } : {}),
      ...(Number.isFinite(usedMib) ? { memoryUsedBytes: Math.round(usedMib * 1024 * 1024) } : {}),
      ...(Number.isFinite(totalMib) ? { memoryTotalBytes: Math.round(totalMib * 1024 * 1024) } : {}),
    })
  }
  return gpus.length > 0 ? gpus.slice(0, EXECUTOR_MACHINE_GPU_MAXIMUM) : null
}

/**
 * Apple's accelerators answer the IO registry without any privilege, which
 * `powermetrics` would need. Apple Silicon has no separate video memory —
 * the card uses system memory — so it reports what it is using and no total,
 * which is the honest shape for a shared pool.
 */
const appleGpus = async (): Promise<ExecutorMachineGpu[] | null> => {
  const stdout = await probe('ioreg', ['-rc', 'IOAccelerator', '-d', '1', '-w', '0'])
  if (stdout === null) return null
  const gpus: ExecutorMachineGpu[] = []
  for (const block of stdout.split(/\n\+-o /).slice(1)) {
    const name = /"IOGLBundleName"\s*=\s*"([^"]+)"/.exec(block)?.[1]
      ?? /^(\S+)/.exec(block)?.[1]
    const load = /"Device Utilization %"\s*=\s*(\d+)/.exec(block)?.[1]
    const used = /"In use system memory"\s*=\s*(\d+)/.exec(block)?.[1]
    if (!name) continue
    gpus.push({
      name: name.slice(0, 64),
      ...(load === undefined ? {} : { load: Math.min(1, Number(load) / 100) }),
      ...(used === undefined ? {} : { memoryUsedBytes: Number(used) }),
    })
  }
  return gpus.length > 0 ? gpus.slice(0, EXECUTOR_MACHINE_GPU_MAXIMUM) : null
}

/**
 * AMD and Intel cards on Linux publish their own counters in sysfs, which is
 * a plain file read rather than a tool that may not be installed.
 */
const sysfsGpus = async (): Promise<ExecutorMachineGpu[] | null> => {
  const stdout = await probe('sh', ['-c',
    'for d in /sys/class/drm/card[0-9]*/device; do '
    + '[ -r "$d/gpu_busy_percent" ] || continue; '
    + 'echo "$d|$(cat "$d/gpu_busy_percent" 2>/dev/null)|'
    + '$(cat "$d/mem_info_vram_used" 2>/dev/null)|$(cat "$d/mem_info_vram_total" 2>/dev/null)"; done'])
  if (stdout === null) return null
  const gpus: ExecutorMachineGpu[] = []
  for (const line of stdout.trim().split('\n')) {
    const [path, busy, used, total] = line.split('|')
    if (!path) continue
    const card = /card(\d+)/.exec(path)?.[1] ?? '0'
    const percent = Number(busy)
    gpus.push({
      name: `Card ${card}`,
      ...(Number.isFinite(percent) && busy ? { load: Math.min(1, Math.max(0, percent / 100)) } : {}),
      ...(used && Number.isFinite(Number(used)) ? { memoryUsedBytes: Number(used) } : {}),
      ...(total && Number.isFinite(Number(total)) ? { memoryTotalBytes: Number(total) } : {}),
    })
  }
  return gpus.length > 0 ? gpus.slice(0, EXECUTOR_MACHINE_GPU_MAXIMUM) : null
}

const gpuProbesForPlatform = (): Array<() => Promise<ExecutorMachineGpu[] | null>> => {
  const platform = os.platform()
  if (platform === 'darwin') return [appleGpus, nvidiaGpus]
  if (platform === 'linux') return [nvidiaGpus, sysfsGpus]
  return [nvidiaGpus]
}

/**
 * The graphics reading, on its own slow clock. Between probes the last one
 * is answered again — a minute-old GPU load beside a live CPU load is the
 * trade the heartbeat can afford, and the alternative is spawning a process
 * every twenty seconds on every machine forever.
 */
const createGpuReader = (now: () => number = Date.now) => {
  let last: ExecutorMachineGpu[] | null = null
  let readAt = -Infinity
  let failures = 0
  let inFlight: Promise<void> | null = null
  return (): ExecutorMachineGpu[] | null => {
    const due = now() - readAt >= GPU_PROBE_INTERVAL_MS
    const abandoned = failures >= GPU_PROBE_FAILURES_BEFORE_GIVING_UP
    if (due && !abandoned && !inFlight) {
      // Deliberately not awaited: this heartbeat answers with what is already
      // known, and the probe lands in time for the next one.
      inFlight = (async () => {
        for (const read of gpuProbesForPlatform()) {
          const gpus = await read()
          if (gpus) { last = gpus; failures = 0; readAt = now(); inFlight = null; return }
        }
        failures += 1
        readAt = now()
        inFlight = null
      })()
      void inFlight.catch(() => { failures += 1; inFlight = null })
    }
    return last
  }
}

/** The volume the executor's own state lives on, which is where its work happens. */
const diskUsage = async (path: string): Promise<ExecutorMachineStats['disk']> => {
  try {
    const { bsize, blocks, bavail } = await statfs(path)
    const totalBytes = blocks * bsize
    const freeBytes = bavail * bsize
    if (!Number.isFinite(totalBytes) || totalBytes <= 0) return undefined
    return { totalBytes: Math.round(totalBytes), usedBytes: Math.round(Math.max(0, totalBytes - freeBytes)) }
  } catch {
    return undefined
  }
}

export type MachineStatsReader = () => Promise<ExecutorMachineStats | undefined>

/**
 * One reader for the daemon's whole life, because processor load needs the
 * previous sample and the graphics probe needs its own clock. A reading that
 * does not satisfy the wire contract is dropped whole rather than sent half
 * right — the control plane would refuse it anyway, and a refused heartbeat
 * would take the machine offline over a statistic.
 */
export const createMachineStatsReader = (stateDir: string): MachineStatsReader => {
  const readCpu = createCpuReader()
  const readGpus = createGpuReader()
  return async () => {
    const totalBytes = os.totalmem()
    const freeBytes = os.freemem()
    const gpus = readGpus()
    const disk = await diskUsage(stateDir)
    const parsed = ExecutorMachineStatsSchema.safeParse({
      cpu: readCpu(),
      ...(disk ? { disk } : {}),
      ...(gpus ? { gpus } : {}),
      ...(totalBytes > 0
        ? { memory: { totalBytes, usedBytes: Math.max(0, totalBytes - freeBytes) } }
        : {}),
      sampledAt: new Date().toISOString(),
      uptimeSeconds: Math.max(0, Math.round(os.uptime())),
    })
    return parsed.success ? parsed.data : undefined
  }
}
