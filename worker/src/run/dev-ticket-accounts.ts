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

// An out-of-focus Computer contributes its cached subscription readings without
// requesting a new monitor lease or peer T3 connection.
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

export const ACCOUNT_BALANCE_MARGIN_PP = 5
export const ACCOUNT_UNKNOWN_MIN_PP = 15

export type EffectiveAllowance = {
  remainingPercent: number
  shared: string
}

const isFreshReading = (row: DevAllowanceObservation, now: number) => {
  const age = now - Date.parse(row.checkedAt)
  return age >= -5_000 && age <= 300_000 && !row.subscriptionsIncomplete && row.remainingPercent !== null
}

const sharedFloor = (
  row: DevAllowanceObservation,
  provider: string,
  all: readonly DevAllowanceObservation[],
  now: number,
) => {
  const base = row.remainingPercent!
  if (row.shared === 'unknown') return base
  const peers = all.filter(other =>
    other.provider === provider && other.shared === row.shared && isFreshReading(other, now))
  return Math.min(base, ...peers.map(other => other.remainingPercent!))
}

export function monitorAllowance(
  driver: string,
  instance: string,
  readings: readonly DevAllowanceObservation[],
  sources?: TicketWorkspace['quotaSources'],
  all: readonly DevAllowanceObservation[] = readings,
  now = Date.now(),
  singleInstanceOnHost = false,
): EffectiveAllowance | undefined {
  const provider = monitorProvider(driver)
  const mapped = sources?.[instance]
  const source = mapped ?? instance
  const exact = readings.filter(row => row.provider === provider && row.sourceKey === source)
  if (exact.length === 1) {
    const row = exact[0]!
    return isFreshReading(row, now)
      ? { remainingPercent: sharedFloor(row, provider, all, now), shared: row.shared }
      : undefined
  }
  if (exact.length > 1 || mapped || !singleInstanceOnHost
    || !['codex', 'claudeAgent'].includes(driver)) return undefined
  if (readings.some(row => row.subscriptionsIncomplete)) return undefined
  const byProvider = readings.filter(row => row.provider === provider)
  if (!byProvider.length || !byProvider.every(row => isFreshReading(row, now))) return undefined
  const sharedKeys = new Set(byProvider.map(row => row.shared))
  if (byProvider.length > 1 && (sharedKeys.has('unknown') || sharedKeys.size !== 1)) return undefined
  return {
    remainingPercent: Math.min(...byProvider.map(row => sharedFloor(row, provider, all, now))),
    shared: byProvider[0]!.shared,
  }
}

export function effectiveAllowance(
  driver: string,
  instance: string,
  usage: AccountReadings,
  sources?: TicketWorkspace['quotaSources'],
  all: readonly DevAllowanceObservation[] = usage.readings,
  now = Date.now(),
  singleInstanceOnHost = false,
): EffectiveAllowance | undefined {
  if (exhausted(driver, sources?.[instance] ?? instance, usage.readings, all, now)) {
    return { remainingPercent: 0, shared: 'exhausted' }
  }
  const t3 = placementReading(usage, driver, instance, now)
  if (t3) {
    // Only combine a direct T3 reading with an exact or mapped monitor match;
    // never let a guessed native CLI login override T3's measurement.
    const exactMonitor = monitorAllowance(driver, instance, usage.readings, sources, all, now, false)
    if (t3.remainingPercent === 0 || exactMonitor?.remainingPercent === 0) {
      return { remainingPercent: 0, shared: exactMonitor?.shared ?? 'unknown' }
    }
    const remainingPercent = exactMonitor
      ? Math.min(t3.remainingPercent, exactMonitor.remainingPercent)
      : t3.remainingPercent
    return { remainingPercent, shared: exactMonitor?.shared ?? 'unknown' }
  }
  return monitorAllowance(driver, instance, usage.readings, sources, all, now, singleInstanceOnHost)
}

export function bestHostAllowance(
  driver: string,
  usage: AccountReadings,
  sources?: TicketWorkspace['quotaSources'],
  all: readonly DevAllowanceObservation[] = usage.readings,
  now = Date.now(),
): EffectiveAllowance | undefined {
  const provider = monitorProvider(driver)
  let best: EffectiveAllowance | undefined
  for (const row of usage.allowances) {
    const age = now - Date.parse(row.checkedAt)
    if (!(age >= -5_000 && age < 300_000 && now < Date.parse(row.expiresAt))) continue
    if (row.remainingPercent > 0 && (!best || row.remainingPercent > best.remainingPercent)) {
      best = { remainingPercent: row.remainingPercent, shared: 'unknown' }
    }
  }
  const sourceKeys = sources ? Object.values(sources) : []
  const matchedSources = sourceKeys.flatMap(source => {
    const m = monitorAllowance(driver, source, usage.readings, undefined, all, now, false)
    return m ? [m] : []
  })
  const monitorCandidates = matchedSources.length
    ? matchedSources
    : (() => {
      const m = monitorAllowance(driver, driver, usage.readings, undefined, all, now, true)
      if (m) return [m]
      if (usage.readings.some(row => row.subscriptionsIncomplete)) return []
      return usage.readings
        .filter(row => row.provider === provider && isFreshReading(row, now))
        .map(row => ({ remainingPercent: sharedFloor(row, provider, all, now), shared: row.shared }))
    })()
  for (const candidate of monitorCandidates) {
    if (candidate.remainingPercent > 0 && (!best || candidate.remainingPercent > best.remainingPercent)) {
      best = candidate
    }
  }
  if (!best && monitorCandidates.length && monitorCandidates.every(c => c.remainingPercent === 0)) {
    return { remainingPercent: 0, shared: monitorCandidates[0]!.shared }
  }
  return best
}

export function accountAdvantage(
  chosen: EffectiveAllowance | undefined,
  peer: EffectiveAllowance | undefined,
  margin = ACCOUNT_BALANCE_MARGIN_PP,
): boolean {
  if (!peer || peer.remainingPercent <= 0) return false
  if (!chosen) return peer.remainingPercent >= ACCOUNT_UNKNOWN_MIN_PP
  if (peer.shared !== 'unknown' && peer.shared === chosen.shared) return false
  if (chosen.remainingPercent === 0) return true
  return peer.remainingPercent >= chosen.remainingPercent + margin
}

export function exhausted(driver: string, source: string | undefined, readings: readonly DevAllowanceObservation[],
  all: readonly DevAllowanceObservation[] = readings, now = Date.now()) {
  const provider = monitorProvider(driver)
  if (!source) return false
  const matches = readings.filter(row => row.provider === provider && row.sourceKey === source)
  if (matches.length !== 1) return false
  const empty = (row: DevAllowanceObservation) => isFreshReading(row, now) && row.remainingPercent === 0
  return matches.length > 0 && matches.every(row => empty(row) || row.shared !== 'unknown' && all.some(other =>
    other.provider === provider && other.shared === row.shared && empty(other)))
}

type OfferedAccount = { driver: string; choiceId: string
  allowance?: 'unknown' | 'exhausted' | 'remaining'; allowanceRank?: number }

export type CatalogAllowanceGroup = {
  envKey: string
  choices: OfferedAccount[]
  ids: Map<string, string>
  usage: AccountReadings
  sources?: TicketWorkspace['quotaSources']
  all: readonly DevAllowanceObservation[]
  hostDriverCounts?: ReadonlyMap<string, number>
}

// The report and launch use the same allowance and zero-balance checks.
// Ranks compare non-exhausted choices of the same driver across all eligible
// Computers and accounts (including different plan sizes, e.g. 200 vs 500).
export function describeCatalogAllowances(groups: readonly CatalogAllowanceGroup[], now = Date.now()) {
  type Entry = { c: OfferedAccount; remainingPercent: number | null; spent: boolean; uniqueKey: string }
  const entries: Entry[] = []
  for (const group of groups) {
    const fallbackCounts = new Map<string, number>()
    for (const c of group.choices) {
      if (!['codex', 'claudeAgent'].includes(c.driver)) continue
      fallbackCounts.set(c.driver, (fallbackCounts.get(c.driver) ?? 0) + 1)
    }
    for (const c of group.choices) {
      if (!['codex', 'claudeAgent'].includes(c.driver)) continue
      const instance = group.ids.get(c.choiceId)
      const count = group.hostDriverCounts?.get(c.driver) ?? fallbackCounts.get(c.driver) ?? 0
      const single = count === 1
      const eff = instance
        ? effectiveAllowance(c.driver, instance, group.usage, group.sources, group.all, now, single)
        : undefined
      const spent = eff?.remainingPercent === 0
      c.allowance = spent ? 'exhausted' : eff ? 'remaining' : 'unknown'
      delete c.allowanceRank
      entries.push({
        c,
        remainingPercent: eff && !spent ? eff.remainingPercent : null,
        spent,
        uniqueKey: `${group.envKey}:${c.driver}:${instance ?? c.choiceId}`,
      })
    }
  }
  const uniqueByDriver = new Map<string, Map<string, number>>()
  for (const entry of entries) {
    if (entry.spent || entry.remainingPercent === null) continue
    let map = uniqueByDriver.get(entry.c.driver)
    if (!map) {
      map = new Map()
      uniqueByDriver.set(entry.c.driver, map)
    }
    const prev = map.get(entry.uniqueKey)
    if (prev === undefined || entry.remainingPercent < prev) map.set(entry.uniqueKey, entry.remainingPercent)
  }
  for (const entry of entries) {
    if (entry.spent || entry.remainingPercent === null) continue
    const peers = uniqueByDriver.get(entry.c.driver)
    if (!peers || peers.size <= 1) continue
    let better = 0
    for (const value of peers.values()) {
      if (value > entry.remainingPercent) better++
    }
    entry.c.allowanceRank = 1 + better
  }
}

export function describeAllowances(choices: OfferedAccount[], ids: Map<string, string>, usage: AccountReadings,
  sources?: TicketWorkspace['quotaSources'],
  all: readonly DevAllowanceObservation[] = usage.readings, now = Date.now()) {
  describeCatalogAllowances([{ envKey: 'local', choices, ids, usage, sources, all }], now)
}

// The caller has already checked project, provider, model, effort and tools.
// Prefer measured headroom over unknown, and balance same-driver accounts by
// remaining percentage across all plan tiers (e.g. 200 vs 500).
export function bestAccount<T extends { driver: string; instance: string }>(accounts: T[], usage: AccountReadings,
  excluded: (account: T) => boolean, now = Date.now(), sources?: TicketWorkspace['quotaSources'],
  all: readonly DevAllowanceObservation[] = usage.readings, hostDriverCount?: number) {
  const driverCounts = new Map<string, number>()
  for (const account of accounts) driverCounts.set(account.driver, (driverCounts.get(account.driver) ?? 0) + 1)
  const available = accounts.flatMap(account => {
    if (excluded(account)) return []
    const count = hostDriverCount ?? driverCounts.get(account.driver) ?? 0
    const eff = effectiveAllowance(account.driver, account.instance, usage, sources, all, now, count === 1)
    return eff?.remainingPercent === 0 ? [] : [{ account, eff }]
  })
  const base = available.find(item => item.eff) ?? available[0]
  if (!base || !base.eff) return base?.account
  let best = base
  for (const item of available) {
    if (item.account.driver === base.account.driver && item.eff
      && item.eff.remainingPercent > best.eff!.remainingPercent) best = item
  }
  return best.account
}

export function accountDecision(accounts: EquivalentAccount[], usage: AccountReadings,
  excluded: (account: EquivalentAccount) => boolean, now = Date.now(), sources?: TicketWorkspace['quotaSources'],
  all: readonly DevAllowanceObservation[] = usage.readings, hostDriverCount?: number) {
  const selected = accounts[0]
  if (!selected) throw new Error('Missing selected account.')
  const count = hostDriverCount ?? accounts.filter(a => a.driver === selected.driver).length
  const pool = selected.choice.pinAccount ? [selected] : accounts
  const best = bestAccount(pool, usage, excluded, now, sources, all, count)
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
