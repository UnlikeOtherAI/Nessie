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
  const stdout = await probe('/usr/sbin/ioreg', ['-rc', 'IOAccelerator', '-d', '1', '-w', '0'])
  if (stdout === null) return null
  const gpus: ExecutorMachineGpu[] = []
  // The first accelerator starts at the very first character, so splitting on
  // a preceding newline and dropping the head loses the only card on a Mac
  // with one. Split on the marker itself and drop what comes before it.
  for (const block of stdout.split(/^\+-o /m).filter((part) => part.trim())) {
    // "model" is the chip ("Apple M4"); the bundle name is its renderer
    // ("AppleMetalOpenGLRenderer"), which says nothing to a person.
    const name = /"model"\s*=\s*<?"?([^">,]+)"?/.exec(block)?.[1]?.trim()
      ?? /"IOGLBundleName"\s*=\s*"([^"]+)"/.exec(block)?.[1]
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

/**
 * Intel on Linux publishes no utilization, only how long the chip stayed in
 * its RC6 idle state. The share of wall-clock it spent *out* of that state is
 * activity rather than load — a chip can be out of idle and barely working —
 * and it is the same figure Linux desktop monitors show, so it is reported as
 * the card's load with that caveat understood.
 *
 * It needs two readings, like the processor's, so the first probe after start
 * reports nothing.
 */
type Rc6Reading = { at: number; residencyMs: number }

const rc6Reading = async (): Promise<Rc6Reading | null> => {
  const stdout = await probe('sh', ['-c',
    'for d in /sys/class/drm/card[0-9]*; do '
    + 'for p in "$d/gt/gt0/rc6_residency_ms" "$d/power/rc6_residency_ms"; do '
    + '[ -r "$p" ] && { cat "$p"; exit 0; }; done; done'])
  const residencyMs = Number((stdout ?? '').trim())
  return Number.isFinite(residencyMs) ? { at: Date.now(), residencyMs } : null
}

const rc6Load = (previous: Rc6Reading | null, current: Rc6Reading | null): number | null => {
  if (!previous || !current || current.at <= previous.at) return null
  const idle = (current.residencyMs - previous.residencyMs) / (current.at - previous.at)
  return Math.min(1, Math.max(0, 1 - idle))
}

const createIntelLinuxGpus = (): (() => Promise<ExecutorMachineGpu[] | null>) => {
  let previous: Rc6Reading | null = null
  return async () => {
    const current = await rc6Reading()
    const load = rc6Load(previous, current)
    previous = current
    return load === null ? null : [{ load, name: 'Integrated graphics' }]
  }
}

/**
 * Windows without an NVIDIA card: the busiest engine in the GPU performance
 * counters, which is the figure Task Manager shows and needs no elevation.
 * Each engine's counter is reported per process, so the engines are summed
 * within themselves first and the busiest one wins — an average across
 * engines would read a pinned 3D engine as a quarter busy.
 *
 * The adapter's name comes back from the same call rather than a second
 * process, and is the real card: a Windows PC lists virtual display drivers
 * as video controllers too, and simply taking the first one named a build
 * box's AMD Radeon "USB Mobile Monitor Virtual Display". A real card sits on
 * the PCI bus and reports its memory; the virtual ones sit on ROOT and report
 * none.
 */
const WINDOWS_GPU_SCRIPT = [
  '$e = Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine -ErrorAction SilentlyContinue',
  "| Group-Object { $_.Name -replace '^pid_\\d+_', '' }",
  '| ForEach-Object { ($_.Group | Measure-Object UtilizationPercentage -Sum).Sum }',
  '| Measure-Object -Maximum;',
  '$a = Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue',
  "| Where-Object { $_.PNPDeviceID -like 'PCI\\*' }",
  '| Sort-Object { [double]($_.AdapterRAM) } -Descending | Select-Object -First 1;',
  '@{ load = $(if ($e.Count) { [double]$e.Maximum } else { $null }); name = $a.Name }',
  '| ConvertTo-Json -Compress',
].join(' ')

const windowsGpus = async (): Promise<ExecutorMachineGpu[] | null> => {
  const stdout = await probe('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_GPU_SCRIPT])
  if (stdout === null) return null
  try {
    const parsed = JSON.parse(stdout) as { load?: number | null; name?: string | null }
    const name = typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.trim() : 'Graphics'
    if (typeof parsed.load !== 'number' || !Number.isFinite(parsed.load)) return null
    return [{ load: Math.min(1, Math.max(0, parsed.load / 100)), name: name.slice(0, 64) }]
  } catch {
    return null
  }
}

const gpuProbesForPlatform = (): Array<() => Promise<ExecutorMachineGpu[] | null>> => {
  const platform = os.platform()
  if (platform === 'darwin') return [appleGpus, nvidiaGpus]
  // AMD answers a utilization figure outright; Intel only ever answers how
  // long it stayed idle, so it is tried after the card that can simply say.
  if (platform === 'linux') return [nvidiaGpus, sysfsGpus, createIntelLinuxGpus()]
  return [nvidiaGpus, windowsGpus]
}

/**
 * The graphics reading, on its own slow clock. Between probes the last one
 * is answered again — a minute-old GPU load beside a live CPU load is the
 * trade the heartbeat can afford, and the alternative is spawning a process
 * every twenty seconds on every machine forever.
 */
const createGpuReader = (now: () => number = Date.now) => {
  // Built once: the Intel reading is a difference between two samples, so a
  // probe list rebuilt per call would forget the previous one every time.
  const probes = gpuProbesForPlatform()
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
        for (const read of probes) {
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

/**
 * How much memory is actually in use, which is not what `os.freemem()`
 * answers on two of the three platforms:
 *
 * - **macOS** counts only untouched pages as free, so `total - free` reads
 *   99% on an idle Mac. Activity Monitor's figure is active + wired +
 *   compressed, which is what this takes.
 * - **Linux** has the same problem with cache and buffers, and states the
 *   honest answer itself as `MemAvailable`.
 * - **Windows** `os.freemem()` is already the available figure.
 *
 * A machine reported as out of memory when it is idle is the worst kind of
 * wrong number, because somebody would route work away from it.
 */
const memoryUsage = async (): Promise<ExecutorMachineStats['memory']> => {
  const totalBytes = os.totalmem()
  if (totalBytes <= 0) return undefined
  const used = async (): Promise<number | null> => {
    if (os.platform() === 'darwin') {
      const stdout = await probe('/usr/bin/vm_stat', [])
      if (stdout === null) return null
      const pageSize = Number(/page size of (\d+)/.exec(stdout)?.[1] ?? 0)
      const pages = (label: string): number =>
        Number(new RegExp(`${label}:\\s+(\\d+)`).exec(stdout)?.[1] ?? 0)
      const inUse = pages('Pages active') + pages('Pages wired down') + pages('Pages occupied by compressor')
      return pageSize > 0 && inUse > 0 ? inUse * pageSize : null
    }
    if (os.platform() === 'linux') {
      const stdout = await probe('cat', ['/proc/meminfo'])
      const availableKib = Number(/MemAvailable:\s+(\d+)/.exec(stdout ?? '')?.[1] ?? 0)
      return availableKib > 0 ? totalBytes - availableKib * 1024 : null
    }
    return null
  }
  const measured = await used()
  const usedBytes = measured ?? totalBytes - os.freemem()
  return { totalBytes, usedBytes: Math.min(totalBytes, Math.max(0, Math.round(usedBytes))) }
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
    const gpus = readGpus()
    const [disk, memory] = await Promise.all([diskUsage(stateDir), memoryUsage()])
    const parsed = ExecutorMachineStatsSchema.safeParse({
      cpu: readCpu(),
      ...(disk ? { disk } : {}),
      ...(gpus ? { gpus } : {}),
      ...(memory ? { memory } : {}),
      sampledAt: new Date().toISOString(),
      uptimeSeconds: Math.max(0, Math.round(os.uptime())),
    })
    return parsed.success ? parsed.data : undefined
  }
}
