import type { Prisma } from '@prisma/client'
import { keyedDigest, type EncryptionKeyRingInput } from '@nessie/runtime'
import { ExecutorLocalMcpReportSchema,
  type AuthorizedActionContext, type DevAllowance, type DevPlacement } from '@nessie/schemas'
import { executorLogicalToolId } from './executor-logical-tools.js'
import { executorInSelectedTeamWhere } from './executor-team-scope.js'
import { devHostTelemetry, devMachineAdmission, devMachineLoad, devRunningCount, readDevHardware } from './dev-machine-state.js'
import { requestExecutorMonitor } from './executor-monitor.js'

export const devAgentComputers = async (db: Prisma.TransactionClient, actor: AuthorizedActionContext,
  agentId: string, environmentMachines: string[], audience: 'agent' | 'team') => {
  const organizationId = actor.tenant.organizationId
  const tool = await db.toolRegistryEntry.findFirst({ where: { organizationId, source: 'executor', scopeKey: 'executor',
    toolId: executorLogicalToolId('mcp.call'), enabled: true }, select: { id: true } })
  const native = tool && await db.agent.count({ where: { id: agentId, organizationId,
    toolPolicy: { path: [tool.id], equals: true } } })
  const nativeAccess: Prisma.ExecutorWhereInput[] = native ? [{
    OR: [{ scopeKind: { not: 'private' } },
      { privateAssignments: { some: { principalKind: 'agent', agentId, invalidatedAt: null } } }],
    operationGrants: { some: { agentId, operationKey: 'mcp.call', state: 'allowed' } },
  }] : []
  return db.executor.findMany({ where: {
    organizationId: actor.tenant.organizationId, AND: [await executorInSelectedTeamWhere(db, actor.tenant)],
    removedAt: null, status: { notIn: ['pending_pairing', 'revoked'] },
    // An agent's own assignment cannot authorize disclosure to a room.
    ...(audience === 'team' ? { scopeKind: 'organization' as const } : {}),
    OR: [{ id: { in: environmentMachines } }, ...nativeAccess],
  }, take: 200, orderBy: [{ label: 'asc' }, { id: 'asc' }] })
}

export type DevAllowanceObservation = {
  provider: string; sourceKey?: string; shared: string; checkedAt: string;
    remainingPercent: number | null; subscriptionsIncomplete: boolean
}

export const readDevAgentCapacity = async (db: Prisma.TransactionClient, encryption: EncryptionKeyRingInput,
  actor: AuthorizedActionContext, agentId: string, now = new Date(),
  environmentMachines: string[] = [], placement?: DevPlacement | null,
  observations?: readonly {
    machineId: string | null
    ownerId: string
    observe: (reading: DevAllowanceObservation) => void
  }[]) => {
  const machines = await devAgentComputers(db, actor, agentId, environmentMachines, 'agent')
  // A conversation is a short demand lease. Give the Computer time for its idle
  // heartbeat and the follow-up sample, including when the first read is cold.
  await requestExecutorMonitor(db, machines.map(machine => machine.id), now, 75_000)
  const rows = []
  for (const machine of machines) {
    const hardware = readDevHardware(machine, encryption)
    const load = devMachineLoad(machine, hardware, now)
    const host = devHostTelemetry(machine, hardware, now)
    const running = await devRunningCount(db, machine.id, undefined, undefined, host.activeT3Sessions)
    const allowances: DevAllowance[] = []
    // Runs on controls placement. Only registrations owned by the pairing owner may see subscriptions.
    const recipients = observations?.filter(row => environmentMachines.includes(machine.id)
      && row.machineId === machine.id && row.ownerId === machine.pairingOwnerUserId)
    const userId = actor.actor.actorType === 'user' ? actor.actor.actorId : null
    const subscriptions = load && (recipients ? recipients.length > 0
      : !!userId && machine.pairingOwnerUserId === userId) ? hardware.snapshot?.subscriptions ?? [] : []
    for (const [index, subscription] of subscriptions.entries()) {
      if (recipients) {
        // Never correlate by name, plan or equal readings. Keep even the fingerprint local to this team.
        const shared = subscription.accountKey && actor.tenant.teamId
          ? keyedDigest(encryption, 'dev.shared-allowance', JSON.stringify([actor.tenant.organizationId,
            actor.tenant.teamId, subscription.provider, subscription.accountKey])).slice(-24) : 'unknown'
        const reading = { provider: subscription.provider,
          ...(subscription.sourceKey ? { sourceKey: subscription.sourceKey } : {}),
            checkedAt: subscription.checkedAt, shared,
          subscriptionsIncomplete: hardware.snapshot?.subscriptionsIncomplete === true,
          remainingPercent: subscription.status === 'ready' && subscription.windows.length
            ? Math.min(...subscription.windows.map(window => window.remainingPercent)) : null }
        for (const recipient of recipients) recipient.observe(reading)
        continue
      }
      if (subscription.status !== 'ready') continue
      const key = subscription.accountKey ?? subscription.account ?? subscription.sourceKey ?? String(index)
      const label = keyedDigest(encryption, 'dev.allowance', JSON.stringify([machine.id, subscription.provider, key])).slice(-16)
      for (const window of subscription.windows) {
        allowances.push({ label, provider: subscription.provider,
          remainingPercent: window.remainingPercent, resetsAt: window.resetsAt })
      }
    }
    const ownsWork = !placement && !actor.actionContext.ticketWorkId && (actor.actor.actorType === 'user'
      ? actor.actor.actorId : actor.actionContext.effectiveUserId) === machine.pairingOwnerUserId
    const apps = ExecutorLocalMcpReportSchema.safeParse(machine.localMcp)
    const freshApps = Boolean(machine.localMcpObservedAt
      && now.getTime() - machine.localMcpObservedAt.getTime() <= 30_000)
    const localT3 = ownsWork && freshApps && apps.success
      ? apps.data.some(item => item.server === 't3-code' && item.available) ? 'available' as const : 'unavailable' as const
      : 'unknown' as const
    rows.push({ ...host, localT3, id: machine.id, label: machine.label,
      kind: hardware.settings.kind, platform: hardware.platform,
      sessions: { running, limit: hardware.settings.maxSessions }, load, allowances, now: {
        sessions: devMachineAdmission(machine, hardware, 'sessions', running, ownsWork, now, placement?.platform,
          placement?.pinnedMachineId),
        builds: devMachineAdmission(machine, hardware, 'builds', running, ownsWork, now),
      } })
  }
  return rows
}
