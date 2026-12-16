import type { Executor, Prisma, PrismaClient } from '@prisma/client'
import { isAdminRole, type AuthorizedActionContext, type DevMachine, type T3Computer, type DevMachineSettingsUpdate } from '@nessie/schemas'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import { canManageExecutor, canViewExecutor, resolveExecutorHumanAccess } from './executor-access.js'
import { executorHeartbeatCutoff, executorTakesWork } from './executor-liveness.js'
import { executorInSelectedTeamWhere } from './executor-team-scope.js'
import { executorHumanSharingScope } from './executor-human-authority.js'
import { devHostTelemetry, devMachineAdmission, devMachineLoad, devRunningCount, readDevHardware } from './dev-machine-state.js'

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
  const result: T3Computer[] = []
  for (const machine of machines) {
    const t3ConnectHost = currentT3Host(machine, actor.actor.actorId, now)
    if (!t3ConnectHost || !(await machineViewer(db, actor, machine))?.owns) continue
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
  const visible: DevMachine[] = []
  for (const machine of machines) {
    const viewer = await machineViewer(db, actor, machine)
    if (!viewer) continue
    const hardware = readDevHardware(machine, encryption)
    const { settings } = hardware
    const running = await devRunningCount(db, machine.id, undefined, undefined,
      devHostTelemetry(machine, hardware, now).activeT3Sessions)
    const work = !ticket && (viewer.owns || settings.kind === 'team') ? await db.executorHostSession.findMany({
      where: { executorId: machine.id, status: { in: ['starting', 'working'] } },
      select: { sessionId: true, title: true }, take: 64, orderBy: { sessionId: 'asc' },
    }) : []
    const pause = machine.devPausedAt && (!machine.devPausedUntil || machine.devPausedUntil > now)
      ? { pausedAt: machine.devPausedAt.toISOString(),
        until: machine.devPausedUntil?.toISOString() ?? null, by: null } : null
    visible.push({ id: machine.id, label: machine.label, os: hardware.platform, status: machine.status, viewer,
      settings, pause, sessions: { running, limit: settings.maxSessions }, load: devMachineLoad(machine, hardware, now),
      now: { sessions: devMachineAdmission(machine, hardware, 'sessions', running, !ticket && viewer.owns, now,
          ticket?.platform, ticket?.pinnedMachineId),
        builds: devMachineAdmission(machine, hardware, 'builds', running, viewer.owns, now) },
      work: work.map(row => ({ sessionId: row.sessionId, title: row.title.slice(0, 300), source: 'native', ticket: null })) })
    if (visible.length === 200) break
  }
  return visible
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
