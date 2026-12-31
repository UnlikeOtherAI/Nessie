import type { Prisma } from '@prisma/client'
import { memberCanUseTeamSection } from '@nessie/db'
import { consumeActorHumanAuthority, keyedDigest, type EncryptionKeyRingInput } from '@nessie/runtime'
import { ExecutorLocalMcpReportSchema,
  type AuthorizedActionContext, type DevAllowance, type DevPlacement, type T3PlacementAllowance } from '@nessie/schemas'
import { executorLogicalToolId } from './executor-logical-tools.js'
import { executorTakesWork } from './executor-liveness.js'
import { executorInSelectedTeamWhere } from './executor-team-scope.js'
import { devHostTelemetry, devMachineAdmission, devMachineLoad, devRunningCount,
  readDevHardware, standaloneT3Admission } from './dev-machine-state.js'
import { requestExecutorMonitor } from './executor-monitor.js'
import { machineViewer } from './dev-machines.js'

export const devAgentComputers = async (db: Prisma.TransactionClient, actor: AuthorizedActionContext,
  agentId: string, environmentMachines: string[], audience: 'agent' | 'team', requestedIds?: string[]) => {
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
    ...(requestedIds ? { id: { in: requestedIds } } : {}),
    removedAt: null, status: { notIn: ['pending_pairing', 'revoked'] },
    // An agent's own assignment cannot authorize disclosure to a room.
    ...(audience === 'team' ? { scopeKind: 'organization' as const } : {}),
    OR: [{ id: { in: environmentMachines } }, ...nativeAccess],
  }, take: 200, orderBy: [{ label: 'asc' }, { id: 'asc' }] })
}

export const generalRemainingPercent = (subscription: {
  provider: string
  status: string
  windows: readonly { id: string; kind: string; remainingPercent: number; label?: string | null }[]
}): number | null => {
  if (subscription.status !== 'ready' || !subscription.windows.length) return null
  let rolling: typeof subscription.windows
  let fallback: typeof subscription.windows
  if (subscription.provider === 'codex') {
    // Match executor/src/t3-placement-allowances.ts by window ID so 30-day/monthly
    // general primary/secondary windows are included while extra/individual limits stay excluded.
    rolling = subscription.windows.filter(w => w.id === 'codex:primary' || w.id === 'codex:secondary')
    fallback = subscription.windows.filter(w => w.id === 'codex:individual')
  } else if (subscription.provider === 'claude') {
    rolling = subscription.windows.filter(w => w.id === 'five_hour' || w.id === 'seven_day')
    fallback = subscription.windows.filter(w => w.id === 'monthly_spend')
  } else {
    rolling = subscription.windows.filter(w =>
      (w.kind === 'session' || w.kind === 'weekly') && !w.label && !w.id.startsWith('model:'))
    fallback = subscription.windows.filter(w => !w.label)
  }
  const general = rolling.length ? rolling : fallback
  return general.length ? Math.min(...general.map(window => window.remainingPercent)) : null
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
    observeT3?: (readings: readonly T3PlacementAllowance[]) => void
  }[], privateConversation = false, requestedIds?: string[]) => {
  const teamId = actor.tenant.teamId
  const userId = actor.actor.actorType === 'user' ? actor.actor.actorId : null
  const ticket = !!actor.actionContext.ticketWorkId
  if (!teamId || actor.actionContext.teamId && actor.actionContext.teamId !== teamId) return []
  if (!ticket && (!userId || !await memberCanUseTeamSection(db, teamId, userId, 'dev')
    || !actor.actionContext.uoaIdentity && !await db.teamMember.count({ where: { teamId, userId } }))) return []
  if (!ticket && actor.actionContext.uoaIdentity) {
    const current = await consumeActorHumanAuthority(db, actor)
    if (current.status !== 'allowed' || current.entitlements.kind !== 'uoa'
      || !current.entitlements.teamIds.includes(teamId)) return []
  }
  const candidates = await devAgentComputers(db, actor, agentId, environmentMachines, 'agent', requestedIds)
  const machines = []
  for (const machine of candidates) {
    if (ticket) {
      if (environmentMachines.includes(machine.id)) machines.push(machine)
    } else if (await machineViewer(db, actor, machine) && (privateConversation
      ? machine.pairingOwnerUserId === userId || machine.scopeKind !== 'private'
      : machine.scopeKind === 'organization' && (await db.executorTeamAccess.findUnique({
        where: { executorId: machine.id }, select: { everyone: true },
      }))?.everyone)) machines.push(machine)
  }
  const subscriptionPlacementAllowed = (machine: typeof candidates[number]) =>
    machine.scopeKind === 'private' && executorTakesWork(machine, now)
      && !(machine.devPausedAt && (!machine.devPausedUntil || machine.devPausedUntil > now))
  const t3PlacementAllowed = (machine: typeof candidates[number]) =>
    subscriptionPlacementAllowed(machine) && !machine.t3SessionsServiceOnly
  const watched = machines.filter(machine => !ticket || subscriptionPlacementAllowed(machine)
    && observations?.some(row => row.observeT3
      && row.machineId === machine.id && row.ownerId === machine.pairingOwnerUserId))
  if (watched.length) await requestExecutorMonitor(db, watched.map(machine => machine.id), now, 75_000)
  const rows = []
  for (const machine of machines) {
    const hardware = readDevHardware(machine, encryption)
    const load = devMachineLoad(machine, hardware, now)
    const host = devHostTelemetry(machine, hardware, now)
    const running = await devRunningCount(db, machine.id, undefined, undefined, host)
    const allowances: DevAllowance[] = []
    // Runs on controls placement. Only registrations owned by the pairing owner may see subscriptions.
    const recipients = observations?.filter(row => environmentMachines.includes(machine.id)
      && row.machineId === machine.id && row.ownerId === machine.pairingOwnerUserId)
    const subscriptionPlanning = ticket && !!recipients?.length && subscriptionPlacementAllowed(machine)
    const t3Planning = ticket && !!recipients?.length && t3PlacementAllowed(machine)
    const sample = hardware.dev
    if (t3Planning && load && sample?.t3Allowances) {
      const age = now.getTime() - Date.parse(sample.capturedAt)
      if (age >= -5_000 && age <= 30_000) {
        for (const recipient of recipients) recipient.observeT3?.(sample.t3Allowances)
      }
    }
    const ownerReading = privateConversation && userId === machine.pairingOwnerUserId
      && (!recipients || recipients.length > 0)
    const subscriptions = load && (subscriptionPlanning || ownerReading) ? hardware.snapshot?.subscriptions ?? [] : []
    for (const [index, subscription] of subscriptions.entries()) {
      if (recipients) {
        // Never correlate by name, plan or equal readings. Keep even the fingerprint local to this team.
        // Include workspaceKey when present so distinct workspaces under one email remain separate accounts.
        const shared = subscription.accountKey && actor.tenant.teamId
          ? keyedDigest(encryption, 'dev.shared-allowance', JSON.stringify([
              actor.tenant.organizationId,
              actor.tenant.teamId,
              subscription.provider,
              subscription.accountKey,
              ...(subscription.workspaceKey ? [subscription.workspaceKey] : []),
            ])).slice(-24) : 'unknown'
        const reading = { provider: subscription.provider,
          ...(subscription.sourceKey ? { sourceKey: subscription.sourceKey } : {}),
            checkedAt: subscription.checkedAt, shared,
          subscriptionsIncomplete: hardware.snapshot?.subscriptionsIncomplete === true,
          remainingPercent: generalRemainingPercent(subscription) }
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
    rows.push({ activeT3Sessions: host.activeT3Sessions, memoryFreeBytes: host.memoryFreeBytes,
      t3SessionsServiceOnly: machine.t3SessionsServiceOnly,
      toolchain: host.toolchain,
      localT3, standaloneT3: standaloneT3Admission(machine, hardware, running, ownsWork, now),
      id: machine.id, label: machine.label,
      kind: hardware.settings.kind, platform: hardware.platform,
      sessions: { running, limit: hardware.settings.maxSessions }, load, allowances, now: {
        sessions: devMachineAdmission(machine, hardware, 'sessions', running, ownsWork, now, placement?.platform,
          placement?.pinnedMachineId),
        builds: devMachineAdmission(machine, hardware, 'builds', running, ownsWork, now),
      } })
  }
  return rows
}
