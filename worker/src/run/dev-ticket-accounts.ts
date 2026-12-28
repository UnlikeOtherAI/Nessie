import { createHash } from 'node:crypto'
import { allowsExternalTicketLaunch, readDevAgentCapacity, verifiedDevEnvironmentMachine,
  type DevAllowanceObservation } from '@nessie/executor-manage'
import { authorizeDevThread, DevThreadDenied } from './dev-thread-authority.js'
import type { DevPlacement, T3PlacementAllowance } from '@nessie/schemas'
import type { EquivalentAccount, TicketWorkspace, WorkspaceReader } from './dev-ticket-workspace.js'
import { actorContextInTeam } from './pa-tools/access.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'

export type AccountReadings = {
  remoteEnvironmentId: string | null
  allowances: readonly T3PlacementAllowance[]
  readings: DevAllowanceObservation[]
}

export async function ticketAccountObserver(ctx: BuiltinToolRuntimeContext,
  env: { instanceId: string; machineId: string | null; remoteEnvironmentId: string | null }) {
  const { installedBy } = await ctx.prisma.mcpServerInstance.findUniqueOrThrow({ where: { id: env.instanceId },
    select: { installedBy: true } })
  const usage: AccountReadings = { remoteEnvironmentId: env.remoteEnvironmentId, allowances: [], readings: [] }
  return {
    usage,
    observer: {
      machineId: env.machineId, ownerId: installedBy,
      observe: (row: DevAllowanceObservation) => { usage.readings.push(row) },
      observeT3: (rows: readonly T3PlacementAllowance[]) => { usage.allowances = rows },
    },
  }
}

// A shared subscription may be exhausted on a different Computer. Compare
// only independently granted registrations for this exact ticket repository.
export const sameAccountScope = (a: TicketWorkspace, b: TicketWorkspace) =>
  a.organizationId === b.organizationId && a.teamId === b.teamId && a.projectId === b.projectId
  && a.repository.provider === b.repository.provider && a.repository.host === b.repository.host
  && a.repository.repositoryId === b.repository.repositoryId
  && a.repository.repository.toLowerCase() === b.repository.repository.toLowerCase()
  && a.repository.base === b.repository.base

// An out-of-focus Computer can contribute a known zero, never a T3 account
// choice or a new monitor lease. No peer T3 connection is required.
export function subscriptionObserver({ machineId, ownerId, observe }:
  Awaited<ReturnType<typeof ticketAccountObserver>>['observer']) {
  return { machineId, ownerId, observe }
}

export async function ticketAccountCapacity(ctx: BuiltinToolRuntimeContext, taskId: string,
  route: TicketWorkspace, routes: readonly TicketWorkspace[], placement: DevPlacement | null,
  mode: 'choose' | 'focused' | 'recover') {
  const { prisma, executorCommandEncryptionSecret: ring } = ctx
  if (!ring) throw new Error('Ticket capacity is unavailable.')
  const candidates = []
  for (const other of [route, ...routes.filter(r => r.environmentId !== route.environmentId)]) {
    const peer = other !== route
    if (peer && (mode === 'recover' || !sameAccountScope(other, route))) continue
    try {
      const auth = await authorizeDevThread(ctx, other.environmentId, taskId)
      if (auth.env.machineId !== other.machineId || !auth.workId || auth.projectId !== route.projectId
        || auth.teamId !== route.teamId || auth.organizationId !== route.organizationId
        || !await verifiedDevEnvironmentMachine(prisma, other, auth.env.instanceId, other.machineId)
        || !await allowsExternalTicketLaunch(prisma, other.projectId, other.environmentId,
          other.machineId, other.repository)) continue
      const { usage, observer } = await ticketAccountObserver(ctx, auth.env)
      candidates.push({ auth, other, usage, observer: peer && mode === 'focused'
        ? subscriptionObserver(observer) : observer })
    } catch (error) { if (!(error instanceof DevThreadDenied)) throw error }
  }
  const ids = candidates.map(c => c.other.machineId)
  const machines = await readDevAgentCapacity(prisma, ring, actorContextInTeam(ctx.actorContext, route.teamId),
    ctx.agentId, new Date(), ids, placement, candidates.map(c => c.observer), false, ids)
  const all = candidates.flatMap(candidate => candidate.usage.readings)
  return { candidates: candidates.filter(c => mode === 'choose' || c.other === route), machines, all }
}

export async function writerAccountReadings(ctx: BuiltinToolRuntimeContext, route: TicketWorkspace,
  taskId: string, readRoutes: WorkspaceReader, placement: DevPlacement | null = null) {
  const { candidates, machines, all } = await ticketAccountCapacity(ctx, taskId, route,
    await readRoutes(route), placement, 'focused')
  const machine = machines.find(m => m.id === route.machineId)
  const target = candidates.find(c => c.other === route)
  if (!machine || !target) throw new Error('The Computer is no longer available.')
  return { ...target.usage, all, machine }
}

export function placementReading(usage: AccountReadings, driver: string, instance: string, now: number) {
  if (!usage.remoteEnvironmentId) return
  const key = createHash('sha256').update(JSON.stringify([driver, usage.remoteEnvironmentId + ':' + instance])).digest('hex')
  const matches = usage.allowances.filter(row => row.providerKey === key)
  if (matches.length !== 1) return
  const row = matches[0]!
  const age = now - Date.parse(row.checkedAt)
  if (age >= -5_000 && age < 300_000 && now < Date.parse(row.expiresAt)) return row
}

export const monitorProvider = (driver: string) => driver === 'claudeAgent' ? 'claude' : driver

export function exhausted(driver: string, source: string | undefined, readings: DevAllowanceObservation[],
  all = readings, now = Date.now()) {
  const provider = monitorProvider(driver)
  if (!source) return false
  const matches = readings.filter(row => row.provider === provider && row.sourceKey === source)
  if (matches.length !== 1) return false
  const empty = (row: DevAllowanceObservation) => {
    const age = now - Date.parse(row.checkedAt)
    return age >= -5_000 && age <= 300_000 && !row.subscriptionsIncomplete && row.remainingPercent === 0
  }
  return matches.length > 0 && matches.every(row => empty(row) || row.shared !== 'unknown' && all.some(other =>
    other.provider === provider && other.shared === row.shared && empty(other)))
}

type OfferedAccount = { driver: string; choiceId: string
  allowance?: 'unknown' | 'exhausted' | 'remaining'; allowanceRank?: number }

// The report and launch use the same zero-balance check. Ranks only compare
// choices inside the same plan and window group on this Computer.
export function describeAllowances(choices: OfferedAccount[], ids: Map<string, string>, usage: AccountReadings,
  sources?: TicketWorkspace['quotaSources'], all = usage.readings) {
  const now = Date.now()
  const entries = choices.filter(c => ['codex', 'claudeAgent'].includes(c.driver)).map(c => {
    const instance = ids.get(c.choiceId)
    const row = instance ? placementReading(usage, c.driver, instance, now) : undefined
    const spent = row?.remainingPercent === 0 || exhausted(c.driver, instance && (sources?.[instance] ?? instance),
      usage.readings, all, now)
    c.allowance = spent ? 'exhausted' : row ? 'remaining' : 'unknown'
    delete c.allowanceRank
    return { c, row, spent }
  })
  for (const { c, row, spent } of entries) {
    if (spent || row?.comparableGroup == null) continue
    const peers = entries.filter(p => p.c.driver === c.driver && !p.spent
      && p.row?.comparableGroup === row.comparableGroup)
    if (peers.length > 1) c.allowanceRank = 1 + peers.filter(p => p.row!.remainingPercent > row.remainingPercent).length
  }
}

// The caller has already checked project, provider, model, effort and tools.
// Unknown plans do not veto a compatible account. Prefer measured headroom to
// guessing, and never order percentages across incompatible plans.
export function bestAccount<T extends { driver: string; instance: string }>(accounts: T[], usage: AccountReadings,
  excluded: (account: T) => boolean, now = Date.now()) {
  const available = accounts.flatMap(account => {
    if (excluded(account)) return []
    const reading = placementReading(usage, account.driver, account.instance, now)
    return reading?.remainingPercent === 0 ? [] : [{ account, reading }]
  })
  const base = available.find(item => item.reading) ?? available[0]
  if (!base || base.reading?.comparableGroup == null) return base?.account
  const group = base.reading.comparableGroup
  let best = base
  for (const item of available) {
    if (item.account.driver === base.account.driver && item.reading?.comparableGroup === group
      && item.reading.remainingPercent > best.reading!.remainingPercent) best = item
  }
  return best.account
}

export function accountDecision(accounts: EquivalentAccount[], usage: AccountReadings,
  excluded: (account: EquivalentAccount) => boolean, now = Date.now()) {
  const selected = accounts[0]
  if (!selected) throw new Error('Missing selected account.')
  const best = bestAccount(selected.choice.pinAccount ? [selected] : accounts, usage, excluded, now)
  if (!best) return { kind: 'exhausted' } as const
  return best === selected ? { kind: 'accept' } as const : { kind: 'prefer', choice: best.choice } as const
}

export function requireAccount(decision: ReturnType<typeof accountDecision>) {
  switch (decision.kind) {
    case 'prefer':
      throw new Error(JSON.stringify({ reason: 'prefer_available_account', modelSelection: decision.choice }))
    case 'exhausted':
      throw new Error('No allowance remains for this selection. Choose an approved alternative or wait for reset.')
    case 'accept': return
  }
}
