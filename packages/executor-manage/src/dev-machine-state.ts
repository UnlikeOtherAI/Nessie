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

export const devMachineLoad = (machine: Executor, { snapshot }: ReturnType<typeof readDevHardware>,
  now: Date): DevMachine['load'] => {
  if (!snapshot || !machine.lastSeenAt || !['online', 'draining'].includes(machine.status)
    || now.getTime() - machine.lastSeenAt.getTime() >= 60_000
    || now.getTime() - Date.parse(snapshot.capturedAt) > 30_000) return null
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
  exceptCommand?: string, exceptLink?: string) => {
  const [row] = await tx.$queryRaw<Array<{ count: number }>>`
    SELECT (SELECT COUNT(*) FROM executor_host_sessions WHERE executor_id = ${id}::uuid
              AND status IN ('working', 'starting'))::int +
           (SELECT COUNT(*) FROM dev_session_slots s WHERE s.executor_id = ${id}::uuid
              AND s.command_id IS DISTINCT FROM ${exceptCommand ?? null}::uuid
              AND NOT EXISTS (SELECT FROM executor_host_sessions h WHERE h.executor_id = s.executor_id
                              AND h.session_id::text = s.session_id))::int +
           (SELECT COUNT(*) FROM dev_thread_links l JOIN dev_environments e ON e.id = l.environment_id
              WHERE e.machine_id = ${id}::uuid AND e.instance_id IS NOT NULL
                AND l.state IN (${Prisma.join(liveDevThreadStates)})
                AND l.id IS DISTINCT FROM ${exceptLink ?? null}::uuid)::int AS count`
  return row!.count
}
