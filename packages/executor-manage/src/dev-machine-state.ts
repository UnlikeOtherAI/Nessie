import { Prisma, type Executor } from '@prisma/client'
import { DevMachineSettingsSchema, ExecutorMonitorSnapshotSchema, ExecutorPlatformFactsSchema,
  type DevMachine, type DevUse } from '@nessie/schemas'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import { decryptExecutorCommandJson } from './executor-command-codec.js'
import { defaultDevSettings, evaluateDevAdmission } from './dev-admission.js'
import { executorTakesWork } from './executor-liveness.js'

export const storedDevSettingsSchema = DevMachineSettingsSchema.omit({ kind: true }).partial().strict()

export const liveDevThreadStates = ['starting', 'working', 'waiting', 'unknown'] as const

export const readDevHardware = (machine: Executor, encryption: EncryptionKeyRingInput) => {
  const snapshot = machine.monitorCiphertext
    ? ExecutorMonitorSnapshotSchema.parse(decryptExecutorCommandJson(encryption, machine.monitorCiphertext)) : null
  const platform = ExecutorPlatformFactsSchema.safeParse(machine.platformFacts)
  const overrides = storedDevSettingsSchema.parse(machine.devSettings)
  const settings = DevMachineSettingsSchema.parse({ ...defaultDevSettings(snapshot?.cores, snapshot?.memoryTotalBytes),
    ...overrides, kind: machine.devKind })
  return { snapshot, settings, platform: platform.success ? platform.data.platform.os : snapshot?.os ?? null }
}

const freshDevReading = (capturedAt: string, now: Date) => {
  const age = now.getTime() - Date.parse(capturedAt)
  return age >= -5_000 && age <= 30_000
}

export const devHostTelemetry = (machine: Executor, hardware: ReturnType<typeof readDevHardware>, now: Date) => {
  const load = devMachineLoad(machine, hardware, now)
  const dev = hardware.snapshot?.dev
  return {
    memoryFreeBytes: load?.memoryTotalBytes != null && load.memoryUsedBytes != null
      ? Math.max(0, load.memoryTotalBytes - load.memoryUsedBytes) : null,
    activeT3Sessions: load && dev && freshDevReading(dev.capturedAt, now) ? dev.activeT3Sessions : null,
    toolchain: load && dev && freshDevReading(dev.capturedAt, now) ? dev.toolchain : null,
  }
}

export const devMachineLoad = (machine: Executor, { snapshot }: ReturnType<typeof readDevHardware>,
  now: Date): DevMachine['load'] => {
  if (!snapshot || !machine.lastSeenAt || !['online', 'draining'].includes(machine.status)
    || now.getTime() - machine.lastSeenAt.getTime() >= 60_000
    || !freshDevReading(snapshot.capturedAt, now)) return null
  const { cpu, cores, memoryUsedBytes, memoryTotalBytes, capturedAt } = snapshot
  return { cpu, cores: cores ?? null, memoryUsedBytes, memoryTotalBytes, capturedAt }
}

export const devMachineAdmission = (machine: Executor, hardware: ReturnType<typeof readDevHardware>,
  use: DevUse, running: number, ownsWork: boolean, now: Date, requiredPlatform?: DevMachine['os'],
  pinnedMachineId?: string | null) =>
  evaluateDevAdmission({ pinnedElsewhere: !!pinnedMachineId && pinnedMachineId !== machine.id,
    ...hardware, use, running, ownsWork, hasAccess: true, requiredPlatform,
    status: machine.status === 'online' && !executorTakesWork(machine, now) ? 'offline' : machine.status,
    ownerPausedAt: machine.ownerPausedAt, pausedAt: machine.devPausedAt, pausedUntil: machine.devPausedUntil }, now)

/** Include offered starts until a result identifies their session and the host has reported it. */
export const devRunningCount = async (tx: Prisma.TransactionClient, id: string,
  exceptCommand?: string, exceptLink?: string, observedT3?: number | null) => {
  const [row] = await tx.$queryRaw<Array<{ native: number; pending: number; t3: number }>>`
    SELECT (SELECT COUNT(*) FROM executor_host_sessions WHERE executor_id = ${id}::uuid
              AND status IN ('working', 'starting'))::int +
           (SELECT COUNT(*) FROM dev_session_slots s WHERE s.executor_id = ${id}::uuid
              AND s.command_id IS DISTINCT FROM ${exceptCommand ?? null}::uuid
              AND s.session_id IS DISTINCT FROM 't3-pending' AND s.session_id IS DISTINCT FROM 't3-accepted'
              AND NOT EXISTS (SELECT FROM executor_host_sessions h WHERE h.executor_id = s.executor_id
                              AND h.session_id::text = s.session_id))::int AS native,
           (SELECT COUNT(*) FROM dev_session_slots s WHERE s.executor_id = ${id}::uuid
              AND s.command_id IS DISTINCT FROM ${exceptCommand ?? null}::uuid
              AND s.session_id IN ('t3-pending', 't3-accepted'))::int +
           (SELECT COUNT(*) FROM dev_thread_links l JOIN dev_environments e ON e.id = l.environment_id
              WHERE e.machine_id = ${id}::uuid AND e.instance_id IS NOT NULL AND l.thread_id IS NULL
                AND l.state IN (${Prisma.join(liveDevThreadStates)})
                AND l.id IS DISTINCT FROM ${exceptLink ?? null}::uuid)::int AS pending,
           (SELECT COUNT(*) FROM dev_thread_links l JOIN dev_environments e ON e.id = l.environment_id
              WHERE e.machine_id = ${id}::uuid AND e.instance_id IS NOT NULL AND l.thread_id IS NOT NULL
                AND l.state IN (${Prisma.join(liveDevThreadStates)})
                AND l.id IS DISTINCT FROM ${exceptLink ?? null}::uuid)::int AS t3`
  return row!.native + row!.pending + Math.max(row!.t3, observedT3 ?? 0)
}
