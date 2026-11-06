import { createContext } from 'react'

/** Monitor snapshots are supplied by the preview only until host telemetry ships. */
export type ComputerMonitorSnapshot = {
  os: 'windows' | 'macos' | 'linux'
  processor: string
  cpu: number
  gpu: number | null
  cpuHistory: number[]
  gpuHistory: number[]
  memoryUsedGb: number
  memoryTotalGb: number
  diskUsedGb: number
  diskTotalGb: number
  uptimeHours: number
  processes: { pid: number; name: string; cpu: number; memoryGb: number }[]
}

export const ComputerMonitorPreviewContext = createContext<Readonly<Record<string, ComputerMonitorSnapshot>>>({})
