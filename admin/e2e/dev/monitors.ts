import type { ExecutorMonitorSnapshot } from '@nessie/schemas'

type Preview = { os: 'macos' | 'windows' | 'linux'; processor: string; cpu: number; gpu: number | null;
  cpuHistory: number[]; gpuHistory: number[]; memoryUsedGb: number; memoryTotalGb: number;
  diskUsedGb: number; diskTotalGb: number; uptimeHours: number;
  processes: {pid: number; name: string; cpu: number; memoryGb: number}[] }

const history = (values: number[]) => Array.from({ length: 60 }, (_, index) => values[index % values.length]!)

/** Each preview computer owns a distinct snapshot; no sample values ship in the product. */
const PREVIEWS: Record<string, Preview> = {
  '11111111-0000-4000-8000-000000000001': {
    os: 'macos', processor: 'Apple M4 · 10 cores', cpu: 34, gpu: 12,
    cpuHistory: history([22, 28, 39, 48, 41, 34]), gpuHistory: history([4, 7, 19, 25, 16, 12]),
    memoryUsedGb: 18.2, memoryTotalGb: 32, diskUsedGb: 612, diskTotalGb: 1000, uptimeHours: 53,
    processes: [
      { pid: 8421, name: 'claude', cpu: 18.4, memoryGb: 1.8 },
      { pid: 9124, name: 'node', cpu: 10.2, memoryGb: 2.4 },
      { pid: 1143, name: 'WindowServer', cpu: 3.1, memoryGb: 0.6 },
    ],
  },
  '11111111-0000-4000-8000-000000000002': {
    os: 'windows', processor: 'AMD Ryzen 9 · 32 threads', cpu: 76, gpu: 61,
    cpuHistory: history([48, 59, 82, 91, 85, 76]), gpuHistory: history([34, 39, 58, 72, 69, 61]),
    memoryUsedGb: 83.4, memoryTotalGb: 128, diskUsedGb: 1420, diskTotalGb: 2000, uptimeHours: 127,
    processes: [
      { pid: 12480, name: 'node.exe', cpu: 42.8, memoryGb: 4.6 },
      { pid: 21764, name: 'codex.exe', cpu: 22.4, memoryGb: 1.3 },
      { pid: 5012, name: 'vmmemWSL', cpu: 8.2, memoryGb: 12.8 },
    ],
  },
}

export const MONITORS: Record<string, ExecutorMonitorSnapshot> = Object.fromEntries(
  Object.entries(PREVIEWS).map(([id, sample]) => [id, {
    os: sample.os, processor: sample.processor, cpu: sample.cpu, gpu: sample.gpu,
    capturedAt: new Date().toISOString(),
    history: sample.cpuHistory.slice(-20).map((cpu, i) => ({
      at: new Date(Date.now() - (19 - i) * 3000).toISOString(), cpu, gpu: sample.gpuHistory[i] ?? null,
    })),
    memoryUsedBytes: sample.memoryUsedGb * 1024 ** 3, memoryTotalBytes: sample.memoryTotalGb * 1024 ** 3,
    diskUsedBytes: sample.diskUsedGb * 1024 ** 3, diskTotalBytes: sample.diskTotalGb * 1024 ** 3,
    uptimeSeconds: sample.uptimeHours * 3600,
    processes: sample.processes.map(({ memoryGb, ...row }) => ({ ...row, memoryBytes: memoryGb * 1024 ** 3 })),
    subscriptions: [{ provider: 'claude', account: 'owner@example.test', plan: 'Claude Ultra',
      status: 'ready', checkedAt: new Date().toISOString(), windows: [
        { id: 'five_hour', kind: 'session', remainingPercent: 55, resetsAt: '2026-11-07T01:00:00.000Z', durationMinutes: 300 },
        { id: 'seven_day', kind: 'weekly', remainingPercent: 14, resetsAt: '2026-11-08T15:00:00.000Z' },
      ] }, { provider: 'codex', account: 'owner@example.test', plan: 'Pro',
      status: 'ready', checkedAt: new Date().toISOString(), windows: [
        { id: 'codex:primary', kind: 'session', remainingPercent: 72, resetsAt: '2026-11-07T01:00:00.000Z' },
        { id: 'codex:secondary', kind: 'weekly', remainingPercent: 38, resetsAt: '2026-11-11T01:00:00.000Z' },
      ] }],
  }]),
)
