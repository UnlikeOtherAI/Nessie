import { Prisma, type Executor } from '@prisma/client'
import { DevMachineSettingsSchema, ExecutorDevTelemetrySchema, ExecutorLocalMcpReportSchema,
  ExecutorMonitorSnapshotSchema, ExecutorPlatformFactsSchema, STANDALONE_T3_BRIDGE_VERSION,
  type DevMachine, type DevUse } from '@nessie/schemas'
import { executorLocalMcpObservationIsFresh } from '@nessie/db'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import { decryptExecutorCommandJson } from './executor-command-codec.js'
import { defaultDevSettings, evaluateDevAdmission } from './dev-admission.js'
import { executorTakesWork } from './executor-liveness.js'

export const storedDevSettingsSchema = DevMachineSettingsSchema.omit({ kind: true }).partial().strict()

export const liveDevThreadStates = ['starting', 'working', 'waiting', 'unknown'] as const

const readCiphertext = (ciphertext: string | null, encryption: EncryptionKeyRingInput): unknown => {
  try { return ciphertext ? decryptExecutorCommandJson(encryption, ciphertext) : null }
  catch { return null }
}

export const readDevHardware = (machine: Executor, encryption: EncryptionKeyRingInput) => {
  const snapshot = ExecutorMonitorSnapshotSchema.safeParse(readCiphertext(machine.monitorCiphertext, encryption)).data
    ?? null
  const dev = ExecutorDevTelemetrySchema.safeParse(readCiphertext(machine.devMonitorCiphertext, encryption)).data
  const platform = ExecutorPlatformFactsSchema.safeParse(machine.platformFacts)
  const overrides = storedDevSettingsSchema.parse(machine.devSettings)
  const settings = DevMachineSettingsSchema.parse({ ...defaultDevSettings(snapshot?.cores, snapshot?.memoryTotalBytes),
    ...overrides, kind: machine.devKind })
  return { snapshot, dev: dev ?? snapshot?.dev, settings,
    platform: platform.success ? platform.data.platform.os : snapshot?.os ?? null }
}

const freshDevReading = (capturedAt: string, now: Date) => {
  const age = now.getTime() - Date.parse(capturedAt)
  return age >= -5_000 && age <= 30_000
}

export const devHostTelemetry = (machine: Executor, hardware: ReturnType<typeof readDevHardware>, now: Date) => {
  const load = devMachineLoad(machine, hardware, now)
  const dev = load && hardware.dev && freshDevReading(hardware.dev.capturedAt, now) ? hardware.dev : null
  return {
    memoryFreeBytes: load?.memoryTotalBytes != null && load.memoryUsedBytes != null
      ? Math.max(0, load.memoryTotalBytes - load.memoryUsedBytes) : null,
    activeT3Sessions: dev?.activeT3Sessions ?? null,
    activeT3ThreadIds: dev?.activeT3ThreadIds?.length === dev?.activeT3Sessions ? dev?.activeT3ThreadIds ?? null : null,
    toolchain: dev?.toolchain ?? null,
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

/** An assigned Computer's build policy. This reads no monitoring lease and returns only availability. */
export const hasAssignedDevBuildRoute = (machines: Executor[], encryption: EncryptionKeyRingInput, now = new Date()) =>
  machines.some(machine => devMachineAdmission(machine, readDevHardware(machine, encryption),
    'builds', 0, false, now).available)

/** The Computer reports every heartbeat but asks its local apps again only once per sweep,
 * so the app's own reading may be a whole sweep old. */
export function standaloneT3Bridge(machine: Pick<Executor, 'localMcp' | 'localMcpObservedAt'>, now: Date,
  baseRef?: string) {
  const apps = ExecutorLocalMcpReportSchema.safeParse(machine.localMcp).data
  const t3 = apps?.find(report => report.server === 't3-code' && report.available)
  if (!machine.localMcpObservedAt || now.getTime() - +machine.localMcpObservedAt > 30_000
    || !t3 || !executorLocalMcpObservationIsFresh(Date.parse(t3.observedAt), now)) return 't3_bridge_unavailable'
  if (t3.serverVersion === STANDALONE_T3_BRIDGE_VERSION) return null
  // Bridge 2.0 already enforces scoped launches, with a narrower ref grammar.
  if (t3.serverVersion === '2.0.0' && (!baseRef || baseRef.length <= 200
    && /^[\w-]+(?:\/[\w.-]+)*$/u.test(baseRef) && !baseRef.includes('..'))) return null
  return 't3_bridge_upgrade_required'
}

export function standaloneT3Admission(machine: Executor, hardware: ReturnType<typeof readDevHardware>,
  running: number, ownsWork: boolean, now: Date, baseRef?: string) {
  const result = devMachineAdmission(machine, hardware, 'sessions', running, ownsWork, now)
  if (!result.available) return { available: false, reason: result.reason }
  if (!ownsWork || machine.scopeKind !== 'private') return { available: false, reason: 'no_access' }
  const bridge = standaloneT3Bridge(machine, now, baseRef)
  if (bridge === 't3_bridge_upgrade_required') return { available: false, reason: bridge }
  const load = devMachineLoad(machine, hardware, now)
  const telemetry = devHostTelemetry(machine, hardware, now)
  if (load?.cpu == null || load.memoryTotalBytes == null || telemetry.memoryFreeBytes === null
    || telemetry.activeT3ThreadIds === null) return { available: false, reason: 't3_capacity_unknown' }
  if (bridge) return { available: false, reason: bridge }
  if (load.cpu >= 90 || telemetry.memoryFreeBytes <= load.memoryTotalBytes * 0.1) {
    return { available: false, reason: 't3_machine_busy' }
  }
  return { available: true, reason: null }
}

/**
 * Total free coding-session slots across healthy non-paused Computers granted
 * to `agentId` in `(organizationId, teamId)`, or `null` when the agent has no
 * granted Dev Computers (e.g. a non-coding board agent).
 */
export const readAgentFreeDevSessionSlots = async (
  db: Prisma.TransactionClient,
  input: { organizationId: string; teamId: string; agentId: string; now?: Date },
): Promise<number | null> => {
  const now = input.now ?? new Date()
  const environments = await db.devEnvironment.findMany({
    where: {
      organizationId: input.organizationId,
      teamId: input.teamId,
      machineId: { not: null },
      instanceId: { not: null },
    },
    select: { id: true, machineId: true, instanceId: true },
  })
  if (environments.length === 0) return null
  const instanceIds = [...new Set(environments.map((env) => env.instanceId).filter((id): id is string => Boolean(id)))]
  const grantedInstances = await db.mcpServerInstance.findMany({
    where: {
      id: { in: instanceIds },
      organizationId: input.organizationId,
      lifecycleState: 'active',
      toolRegistryEntries: {
        some: { grants: { some: { agentId: input.agentId, roleId: null } } },
      },
    },
    select: { id: true },
  })
  if (grantedInstances.length === 0) return null
  const grantedSet = new Set(grantedInstances.map((row) => row.id))
  const machineIds = [...new Set(
    environments
      .filter((env) => env.instanceId && grantedSet.has(env.instanceId) && env.machineId)
      .map((env) => env.machineId!),
  )]
  if (machineIds.length === 0) return null
  const machines = await db.executor.findMany({
    where: {
      id: { in: machineIds },
      organizationId: input.organizationId,
      removedAt: null,
      status: { notIn: ['pending_pairing', 'revoked'] },
    },
  })
  if (machines.length === 0) return 0
  let freeSlots = 0
  for (const machine of machines) {
    if (!executorTakesWork(machine, now) || machine.ownerPausedAt) continue
    if (machine.devPausedAt && (!machine.devPausedUntil || machine.devPausedUntil > now)) continue
    const overrides = storedDevSettingsSchema.safeParse(machine.devSettings)
    const defaults = defaultDevSettings()
    const maxSessions = overrides.success && typeof overrides.data.maxSessions === 'number'
      ? overrides.data.maxSessions
      : defaults.maxSessions
    const sessionsEnabled = overrides.success && overrides.data.sessions
      ? overrides.data.sessions.enabled
      : defaults.sessions.enabled
    if (!sessionsEnabled || maxSessions <= 0) continue
    const running = await devRunningCount(db, machine.id)
    freeSlots += Math.max(0, maxSessions - running)
  }
  return freeSlots
}

/** Include offered starts until a result identifies their session and the host has reported it. */
export const devRunningCount = async (tx: Prisma.TransactionClient, id: string,
  exceptCommand?: string, exceptLink?: string, observed?: ReturnType<typeof devHostTelemetry>) => {
  const activeIds = observed?.activeT3ThreadIds ?? []
  const [row] = await tx.$queryRaw<Array<{ native: number; pending: number; t3: number }>>`
    WITH excluded AS (
      SELECT thread_id FROM dev_thread_links WHERE id = ${exceptLink ?? null}::uuid
    ), linked AS (
      SELECT l.thread_id FROM dev_thread_links l JOIN dev_environments e ON e.id = l.environment_id
      JOIN executors machine ON machine.id = e.machine_id AND machine.organization_id = e.organization_id
      JOIN mcp_server_instances instance ON instance.id = e.instance_id AND instance.organization_id = e.organization_id
      JOIN teams team ON team.id = e.team_id AND NOT team.system_managed
      JOIN projects team_anchor ON team_anchor.id = team.project_id AND team_anchor.organization_id = e.organization_id
      LEFT JOIN executor_team_access sharing ON sharing.executor_id = machine.id
      LEFT JOIN projects placement ON placement.id = machine.project_id
      WHERE e.machine_id = ${id}::uuid
        AND e.team_id = l.team_id AND e.organization_id = l.organization_id
        AND (machine.pairing_team_id IN (team.id::text, team.external_team_id)
          OR (machine.pairing_team_id IS NULL AND (sharing.team_id = team.id
            OR (sharing.executor_id IS NULL AND (placement.team_id = team.id
              OR (placement.team_id IS NULL AND placement.id = team.project_id))))))
        AND machine.scope_kind = 'private' AND machine.pairing_owner_user_id = instance.installed_by
        AND instance.scope_type = 'user' AND instance.scope_id = instance.installed_by
        AND instance.lifecycle_state = 'active' AND machine.t3_connect_host IS NOT NULL
        AND machine.t3_connect_observed_at > CURRENT_TIMESTAMP - INTERVAL '60 seconds'
        AND instance.transport_config->>'url' = CONCAT('https://', machine.t3_connect_host, '/mcp')
        AND l.state IN (${Prisma.join(liveDevThreadStates)})
        AND l.id IS DISTINCT FROM ${exceptLink ?? null}::uuid
    ), known AS (
      SELECT thread_id FROM linked WHERE thread_id IS NOT NULL
      UNION
      SELECT substring(session_id FROM 4) FROM dev_session_slots WHERE executor_id = ${id}::uuid
        AND command_id IS DISTINCT FROM ${exceptCommand ?? null}::uuid AND session_id LIKE 't3:%'
      UNION
      SELECT observed_id FROM unnest(${activeIds}::text[]) AS observed_id
        WHERE NOT EXISTS (SELECT FROM excluded WHERE thread_id = observed_id)
    ) SELECT (SELECT COUNT(*) FROM executor_host_sessions WHERE executor_id = ${id}::uuid
              AND status IN ('working', 'starting'))::int +
           (SELECT COUNT(*) FROM dev_session_slots s WHERE s.executor_id = ${id}::uuid
              AND s.command_id IS DISTINCT FROM ${exceptCommand ?? null}::uuid
              AND s.session_id IS DISTINCT FROM 't3-pending' AND s.session_id IS DISTINCT FROM 't3-accepted'
              AND s.session_id IS DISTINCT FROM 't3-retry'
              AND (s.session_id IS NULL OR s.session_id NOT LIKE 't3:%')
              AND NOT EXISTS (SELECT FROM executor_host_sessions h WHERE h.executor_id = s.executor_id
                              AND h.session_id::text = s.session_id))::int AS native,
           (SELECT COUNT(*) FROM dev_session_slots s WHERE s.executor_id = ${id}::uuid
              AND s.command_id IS DISTINCT FROM ${exceptCommand ?? null}::uuid
              AND s.session_id IN ('t3-pending', 't3-accepted'))::int +
           (SELECT COUNT(*) FROM linked WHERE thread_id IS NULL)::int AS pending,
           (SELECT COUNT(*) FROM known)::int AS t3`
  const unidentified = observed?.activeT3ThreadIds == null ? observed?.activeT3Sessions ?? 0 : 0
  return row!.native + row!.pending + row!.t3 + unidentified
}

/** Batched running count for a list of machines (exact semantics of `devRunningCount`). */
export const devRunningCounts = async (
  tx: Prisma.TransactionClient,
  entries: ReadonlyArray<{ id: string; observed?: ReturnType<typeof devHostTelemetry> }>,
): Promise<Map<string, number>> => {
  const result = new Map<string, number>()
  if (!entries.length) return result
  const ids = entries.map(entry => entry.id)
  const idSql = Prisma.join(ids.map(id => Prisma.sql`${id}::uuid`))
  const [linkedRows, slotRows, hostRows] = await Promise.all([
    tx.$queryRaw<Array<{ executorId: string; threadId: string | null }>>`
      SELECT e.machine_id::text AS "executorId", l.thread_id AS "threadId"
      FROM dev_thread_links l
      JOIN dev_environments e ON e.id = l.environment_id
      JOIN executors machine ON machine.id = e.machine_id AND machine.organization_id = e.organization_id
      JOIN mcp_server_instances instance ON instance.id = e.instance_id AND instance.organization_id = e.organization_id
      JOIN teams team ON team.id = e.team_id AND NOT team.system_managed
      JOIN projects team_anchor ON team_anchor.id = team.project_id AND team_anchor.organization_id = e.organization_id
      LEFT JOIN executor_team_access sharing ON sharing.executor_id = machine.id
      LEFT JOIN projects placement ON placement.id = machine.project_id
      WHERE e.machine_id IN (${idSql})
        AND e.team_id = l.team_id AND e.organization_id = l.organization_id
        AND (machine.pairing_team_id IN (team.id::text, team.external_team_id)
          OR (machine.pairing_team_id IS NULL AND (sharing.team_id = team.id
            OR (sharing.executor_id IS NULL AND (placement.team_id = team.id
              OR (placement.team_id IS NULL AND placement.id = team.project_id))))))
        AND machine.scope_kind = 'private' AND machine.pairing_owner_user_id = instance.installed_by
        AND instance.scope_type = 'user' AND instance.scope_id = instance.installed_by
        AND instance.lifecycle_state = 'active' AND machine.t3_connect_host IS NOT NULL
        AND machine.t3_connect_observed_at > CURRENT_TIMESTAMP - INTERVAL '60 seconds'
        AND instance.transport_config->>'url' = CONCAT('https://', machine.t3_connect_host, '/mcp')
        AND l.state IN (${Prisma.join(liveDevThreadStates)})`,
    tx.$queryRaw<Array<{ executorId: string; sessionId: string | null }>>`
      SELECT executor_id::text AS "executorId", session_id AS "sessionId"
      FROM dev_session_slots
      WHERE executor_id IN (${idSql})`,
    tx.$queryRaw<Array<{ executorId: string; sessionId: string }>>`
      SELECT executor_id::text AS "executorId", session_id::text AS "sessionId"
      FROM executor_host_sessions
      WHERE executor_id IN (${idSql}) AND status IN ('working', 'starting')`,
  ])
  const hostByMachine = new Map<string, Set<string>>()
  for (const row of hostRows) {
    let set = hostByMachine.get(row.executorId)
    if (!set) { set = new Set(); hostByMachine.set(row.executorId, set) }
    set.add(row.sessionId)
  }
  const pendingByMachine = new Map<string, number>()
  const t3ByMachine = new Map<string, Set<string>>()
  const addT3 = (executorId: string, threadId: string) => {
    let set = t3ByMachine.get(executorId)
    if (!set) { set = new Set(); t3ByMachine.set(executorId, set) }
    set.add(threadId)
  }
  for (const row of linkedRows) {
    if (row.threadId === null) {
      pendingByMachine.set(row.executorId, (pendingByMachine.get(row.executorId) ?? 0) + 1)
    } else {
      addT3(row.executorId, row.threadId)
    }
  }
  const extraNativeByMachine = new Map<string, number>()
  for (const row of slotRows) {
    const sid = row.sessionId
    if (sid === 't3-pending' || sid === 't3-accepted') {
      pendingByMachine.set(row.executorId, (pendingByMachine.get(row.executorId) ?? 0) + 1)
    } else if (sid?.startsWith('t3:')) {
      addT3(row.executorId, sid.slice(3))
    } else if (sid !== 't3-retry') {
      if (!sid || !hostByMachine.get(row.executorId)?.has(sid)) {
        extraNativeByMachine.set(row.executorId, (extraNativeByMachine.get(row.executorId) ?? 0) + 1)
      }
    }
  }
  for (const { id, observed } of entries) {
    const known = new Set(t3ByMachine.get(id))
    for (const activeId of observed?.activeT3ThreadIds ?? []) known.add(activeId)
    const native = (hostByMachine.get(id)?.size ?? 0) + (extraNativeByMachine.get(id) ?? 0)
    const pending = pendingByMachine.get(id) ?? 0
    const unidentified = observed?.activeT3ThreadIds == null ? observed?.activeT3Sessions ?? 0 : 0
    result.set(id, native + pending + known.size + unidentified)
  }
  return result
}
