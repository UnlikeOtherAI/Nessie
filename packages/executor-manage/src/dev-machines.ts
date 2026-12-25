import type { Executor, Prisma, PrismaClient } from '@prisma/client'
import { isAdminRole, type AuthorizedActionContext, type DevMachine, type T3Computer, type DevMachineSettingsUpdate } from '@nessie/schemas'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import { canManageExecutor, canViewExecutor, resolveExecutorHumanAccess, resolveExecutorHumanAccessBatch } from './executor-access.js'
import { executorHeartbeatCutoff, executorTakesWork } from './executor-liveness.js'
import { executorInSelectedTeamWhere } from './executor-team-scope.js'
import { executorHumanSharingScope } from './executor-human-authority.js'
import { devHostTelemetry, devMachineAdmission, devMachineLoad, devRunningCounts, readDevHardware } from './dev-machine-state.js'

type Client = Prisma.TransactionClient
type Viewer = DevMachine['viewer']

export const machineViewer = async (
  db: Client, actor: AuthorizedActionContext, machine: Executor,
): Promise<Viewer | null> => {
  if (actor.actor.actorType !== 'user' || !actor.tenant.teamId) return null
  const userId = actor.actor.actorId
  const access = await resolveExecutorHumanAccess(db, actor.tenant.organizationId, userId, machine, actor)
  if (!access.organizationRole) return null
  const owns = machine.pairingOwnerUserId === userId
  let canManage = owns || canManageExecutor(machine, access)
  if (!canManage && machine.devKind === 'team') {
    canManage = actor.actionContext.uoaIdentity
      ? (await executorHumanSharingScope(db, actor))?.canManageTeam === true
      : isAdminRole((await db.teamMember.findUnique({ where: { teamId_userId: { teamId: actor.tenant.teamId, userId } },
        select: { role: true } }))?.role ?? null)
  }
  return canManage || canViewExecutor(machine, access) ? { owns, canManage } : null
}

export const machineViewers = async (
  db: Client, actor: AuthorizedActionContext, machines: readonly Executor[],
): Promise<Map<string, Viewer>> => {
  const result = new Map<string, Viewer>()
  if (actor.actor.actorType !== 'user' || !actor.tenant.teamId || !machines.length) return result
  const userId = actor.actor.actorId
  const accesses = await resolveExecutorHumanAccessBatch(db, actor.tenant.organizationId, userId, machines, actor)
  const needsTeamManageCheck = machines.some(machine => {
    const access = accesses.get(machine.id)
    if (!access?.organizationRole) return false
    const owns = machine.pairingOwnerUserId === userId
    return !owns && !canManageExecutor(machine, access) && machine.devKind === 'team'
  })
  let canManageTeam = false
  if (needsTeamManageCheck) {
    canManageTeam = actor.actionContext.uoaIdentity
      ? (await executorHumanSharingScope(db, actor))?.canManageTeam === true
      : isAdminRole((await db.teamMember.findUnique({ where: { teamId_userId: { teamId: actor.tenant.teamId, userId } },
        select: { role: true } }))?.role ?? null)
  }
  for (const machine of machines) {
    const access = accesses.get(machine.id)
    if (!access?.organizationRole) continue
    const owns = machine.pairingOwnerUserId === userId
    const canManage = owns || canManageExecutor(machine, access) || (machine.devKind === 'team' && canManageTeam)
    if (canManage || canViewExecutor(machine, access)) result.set(machine.id, { owns, canManage })
  }
  return result
}

export const machineScope = async (db: Client, actor: AuthorizedActionContext) => ({
  organizationId: actor.tenant.organizationId, removedAt: null,
  AND: [await executorInSelectedTeamWhere(db, actor.tenant)],
})

const visibleMachine = async (db: Client, actor: AuthorizedActionContext, id: string) => {
  const machine = await db.executor.findFirst({ where: { ...await machineScope(db, actor), id,
    status: { notIn: ['revoked', 'pending_pairing'] } } })
  const viewer = machine && await machineViewer(db, actor, machine)
  return machine && viewer ? { machine, viewer } : null
}

export const devMachineVisible = async (db: Client, actor: AuthorizedActionContext, id: string) =>
  Boolean(await visibleMachine(db, actor, id))

export const devManagedMachine = async (db: Client, actor: AuthorizedActionContext, id: string) => {
  const target = await visibleMachine(db, actor, id)
  return target?.viewer.canManage ? target.machine : null
}

export const devAgentMayManage = async (db: Client, machine: Executor, agentId: string, teamId: string) =>
  Boolean(await db.executorAgentOperationGrant.count({ where: { executorId: machine.id, agentId,
    operationKey: 'dev.manage', state: 'allowed', agent: { teamId } } }))

export const devPauseManagerCurrent = async (db: Client, actor: AuthorizedActionContext,
  action: { executorId: string; createdAt: Date }, now: Date) => {
  const machine = await devManagedMachine(db, actor, action.executorId)
  if (!machine?.devPausedAt || +machine.devPausedAt !== +action.createdAt
    || machine.devPausedUntil && machine.devPausedUntil <= now) return false
  const stamp = machine.devPausedBy
  if (!stamp || typeof stamp !== 'object' || Array.isArray(stamp)) return false
  return stamp.kind === 'person' ? stamp.id === actor.actor.actorId
    : stamp.kind === 'agent' && typeof stamp.id === 'string' && !!actor.tenant.teamId
      && await devAgentMayManage(db, machine, stamp.id, actor.tenant.teamId)
}

// A suggestion is personal, even when a manager can administer the computer.
// Recheck the selected team's machine permissions on every read and registration.
export const currentT3Host = (machine: Pick<Executor, 'scopeKind' | 'pairingOwnerUserId' | 't3ConnectHost'
  | 't3ConnectObservedAt' | 'lastSeenAt' | 'ownerPausedAt' | 'removedAt' | 'status' | 'devPausedAt' | 'devPausedUntil'>,
  userId: string, now: Date) => {
  if (machine.scopeKind !== 'private' || machine.pairingOwnerUserId !== userId || !executorTakesWork(machine, now)
    || !machine.t3ConnectObservedAt || machine.t3ConnectObservedAt < executorHeartbeatCutoff(now)
    || (machine.devPausedAt && (!machine.devPausedUntil || machine.devPausedUntil > now))) return null
  return machine.t3ConnectHost
}

export const readT3Computers = async (db: Client, encryption: EncryptionKeyRingInput, actor: AuthorizedActionContext,
  now = new Date()): Promise<T3Computer[]> => {
  if (actor.actor.actorType !== 'user' || !actor.tenant.teamId) return []
  const machines = await db.executor.findMany({ where: { ...await machineScope(db, actor),
    pairingOwnerUserId: actor.actor.actorId, scopeKind: 'private', status: 'online', t3ConnectHost: { not: null } },
    orderBy: [{ label: 'asc' }, { id: 'asc' }], take: 200 })
  const candidates = machines.flatMap(machine => {
    const t3ConnectHost = currentT3Host(machine, actor.actor.actorId, now)
    return t3ConnectHost ? [{ machine, t3ConnectHost }] : []
  })
  const viewers = await machineViewers(db, actor, candidates.map(c => c.machine))
  const result: T3Computer[] = []
  for (const { machine, t3ConnectHost } of candidates) {
    if (!viewers.get(machine.id)?.owns) continue
    if (!readDevHardware(machine, encryption).settings.sessions.enabled) continue
    result.push({ id: machine.id, label: machine.label, t3ConnectHost })
  }
  return result
}

export const readDevMachines = async (db: Client, encryption: EncryptionKeyRingInput, actor: AuthorizedActionContext,
  now = new Date(),
  ticket?: { platform: DevMachine['os']; pinnedMachineId?: string | null }): Promise<DevMachine[]> => {
  const machines = await db.executor.findMany({ where: { ...await machineScope(db, actor),
    status: { notIn: ['pending_pairing', 'revoked'] } }, orderBy: [{ label: 'asc' }, { id: 'asc' }] })
  const viewers = await machineViewers(db, actor, machines)
  const admitted: Array<{
    machine: Executor; viewer: Viewer; hardware: ReturnType<typeof readDevHardware>;
    observed: ReturnType<typeof devHostTelemetry>
  }> = []
  for (const machine of machines) {
    const viewer = viewers.get(machine.id)
    if (!viewer) continue
    const hardware = readDevHardware(machine, encryption)
    admitted.push({ machine, viewer, hardware, observed: devHostTelemetry(machine, hardware, now) })
    if (admitted.length === 200) break
  }
  if (!admitted.length) return []
  const workMachineIds = !ticket
    ? admitted.filter(entry => entry.viewer.owns || entry.hardware.settings.kind === 'team').map(entry => entry.machine.id)
    : []
  const [runningByMachine, hostSessions] = await Promise.all([
    devRunningCounts(db, admitted.map(entry => ({ id: entry.machine.id, observed: entry.observed }))),
    workMachineIds.length ? db.executorHostSession.findMany({
      where: { executorId: { in: workMachineIds }, status: { in: ['starting', 'working'] } },
      select: { executorId: true, sessionId: true, title: true },
      orderBy: [{ executorId: 'asc' }, { sessionId: 'asc' }],
    }) : [],
  ])
  const workByMachine = new Map<string, Array<{ sessionId: string; title: string }>>()
  for (const row of hostSessions) {
    let list = workByMachine.get(row.executorId)
    if (!list) { list = []; workByMachine.set(row.executorId, list) }
    if (list.length < 64) list.push({ sessionId: row.sessionId, title: row.title })
  }
  return admitted.map(({ machine, viewer, hardware }) => {
    const { settings } = hardware
    const running = runningByMachine.get(machine.id) ?? 0
    const work = workByMachine.get(machine.id) ?? []
    const pause = machine.devPausedAt && (!machine.devPausedUntil || machine.devPausedUntil > now)
      ? { pausedAt: machine.devPausedAt.toISOString(),
        until: machine.devPausedUntil?.toISOString() ?? null, by: null } : null
    return { id: machine.id, label: machine.label, os: hardware.platform, status: machine.status, viewer,
      settings, pause, sessions: { running, limit: settings.maxSessions }, load: devMachineLoad(machine, hardware, now),
      now: { sessions: devMachineAdmission(machine, hardware, 'sessions', running, !ticket && viewer.owns, now,
          ticket?.platform, ticket?.pinnedMachineId),
        builds: devMachineAdmission(machine, hardware, 'builds', running, viewer.owns, now) },
      work: work.map(row => ({ sessionId: row.sessionId, title: row.title.slice(0, 300), source: 'native', ticket: null })) }
  })
}

export const devMachineSettings = async (prisma: PrismaClient, encryption: EncryptionKeyRingInput,
  actor: AuthorizedActionContext, id: string, update?: DevMachineSettingsUpdate) => prisma.$transaction(async db => {
  if (update) await db.$queryRaw`SELECT id FROM executors WHERE id = ${id}::uuid FOR NO KEY UPDATE`
  const row = await devManagedMachine(db, actor, id)
  if (!row) return null
  const { settings } = readDevHardware(row, encryption)
  if (!update) return settings
  const { kind, ...overrides } = update
  await db.executor.update({ where: { id }, data: { devKind: kind,
    devSettings: { ...(row.devSettings as Prisma.JsonObject), ...overrides } as Prisma.InputJsonObject } })
  return { ...settings, ...update }
})
