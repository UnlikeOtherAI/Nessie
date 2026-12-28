import { readDevAgentCapacity, liveDevThreadStates, verifiedDevEnvironmentMachine,
  type DevAllowanceObservation } from '@nessie/executor-manage'
import { devT3Connection, devT3ChoiceId } from '@nessie/mcp-manage'
import { DevPlacementSchema } from '@nessie/schemas'
import { authorizeDevThread, DevThreadDenied } from './dev-thread-authority.js'
import { accountDecision, placementReading, requireAccount, ticketAccountObserver,
  type AccountReadings } from './dev-ticket-accounts.js'
import { actorContextInTeam } from './pa-tools/access.js'
import { matchingProjects, providersFor, verifyChoice, type Choice, type EquivalentAccount,
  type StartArgs, type TicketWorkspace } from './dev-ticket-workspace.js'
import type { RunContext } from './execute/types.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'

type Machine = Awaited<ReturnType<typeof readDevAgentCapacity>>[number]
export function pressure(machine: Pick<Machine, 'load'>) {
  const { load } = machine
  const cpu = load?.cpu
  const memory = load?.memoryTotalBytes && load.memoryUsedBytes !== null
    ? load.memoryUsedBytes * 100 / load.memoryTotalBytes : null
  if ((cpu ?? 0) >= 90 || (memory ?? 0) >= 90) return 2
  return cpu == null || memory === null ? 1 : 0
}

export function placementOrder(a: { machine: Machine; active: number }, b: typeof a) {
  return pressure(a.machine) - pressure(b.machine) || a.active - b.active
    || a.machine.sessions.running / a.machine.sessions.limit - b.machine.sessions.running / b.machine.sessions.limit
    || (a.machine.load?.cpu ?? 100) - (b.machine.load?.cpu ?? 100)
}

/**
 * Less loaded Computers to suggest instead of the chosen one, best first. Never
 * one this run already tried for the ticket: load moves between two tries, and
 * two busy Computers would keep sending the run to each other.
 */
export function betterPlaces<P extends { machine: Machine; active: number; other: Pick<TicketWorkspace, 'environmentId'> }>(
  run: Pick<RunContext, 'triedTicketPlaces'> | undefined, taskId: string, places: P[], chosen: P) {
  const key = (place: P) => taskId + ':' + place.other.environmentId
  const tried = run?.triedTicketPlaces ?? new Set<string>()
  tried.add(key(chosen))
  if (run) run.triedTicketPlaces = tried
  return places.filter(place => !tried.has(key(place)) && placementOrder(place, chosen) < 0).sort(placementOrder)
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
    return age >= 0 && age <= 300_000 && !row.subscriptionsIncomplete && row.remainingPercent === 0
  }
  return matches.length > 0 && matches.every(row => empty(row) || row.shared !== 'unknown' && all.some(other =>
    other.provider === provider && other.shared === row.shared && empty(other)))
}

export const verifyAccount = (route: TicketWorkspace, usage: AccountReadings) => (accounts: EquivalentAccount[]) =>
  requireAccount(accountDecision(accounts, usage, a =>
    exhausted(a.driver, route.quotaSources?.[a.instance] ?? a.instance, usage.readings)))

// Re-evaluate the selected route and other granted, equivalent checkouts. A
// refusal tells the planner where to retry. Never silently reroute the request.
export async function planTicketLaunch(ctx: BuiltinToolRuntimeContext, input: StartArgs, route: TicketWorkspace,
  routes: TicketWorkspace[], connect: typeof devT3Connection, recovering: boolean,
  exclusions?: { families: readonly string[]; models: readonly string[] }) {
  const { prisma, mcpSecrets, executorCommandEncryptionSecret: encryption } = ctx
  if (!mcpSecrets || !encryption) throw new Error('Ticket launch unavailable.')
  const placement = DevPlacementSchema.parse(await prisma.devTicketPlacement.findUnique({
    where: { taskId: input.taskId }, select: { platform: true, pinnedMachineId: true },
  }) ?? { platform: null, pinnedMachineId: null })
  const candidates = []
  for (const other of routes) {
    if (other.repository.repositoryId !== route.repository.repositoryId
      || other.repository.host !== route.repository.host || other.repository.base !== route.repository.base
      || other.repository.repository !== route.repository.repository || recovering && other !== route) continue
    try {
      const auth = await authorizeDevThread(ctx, other.environmentId, input.taskId)
      if (auth.env.machineId !== other.machineId || !auth.workId
        || !await verifiedDevEnvironmentMachine(prisma, other, auth.env.instanceId, other.machineId)) continue
      const { usage, observer } = await ticketAccountObserver(ctx, auth.env)
      candidates.push({ auth, other, usage, observer })
    } catch (error) { if (!(error instanceof DevThreadDenied)) throw error }
  }
  const machines = await readDevAgentCapacity(prisma, encryption, actorContextInTeam(ctx.actorContext, route.teamId),
    ctx.agentId, new Date(), candidates.map(c => c.other.machineId), placement, candidates.map(c => c.observer))
  const readings = candidates.flatMap(candidate => candidate.usage.readings)
  const places = []
  for (const candidate of candidates) {
    const { other } = candidate
    const machine = machines.find(m => m.id === other.machineId)
    if (!machine) continue
    if (!machine.now.sessions.available && !(recovering && machine.now.sessions.reason === 'slots_full')) {
      if (route === other) throw new Error(machine.now.sessions.reason ?? 'no_machine')
      continue
    }
    if (input.platform && input.platform !== machine.platform
      || input.requires.some(dep => !other.installed.includes(dep))) {
      if (route === other) throw new Error('Required platform or tools unavailable. Ask the Computer owner to approve setup.')
      continue
    }
    const active = await prisma.devThreadLink.count({ where: { teamId: other.teamId,
      environmentId: other.environmentId, state: { in: [...liveDevThreadStates] } } })
    places.push({ ...candidate, machine, active })
  }
  const chosen = places.find(p => p.other === route)
  if (!chosen) throw new Error('No authorised Computer for the ticket workspace.')
  const remote = await connect(prisma, mcpSecrets.resolver, route.organizationId, chosen.auth.env.instanceId,
    chosen.auth.triggerId)
  const better = betterPlaces(ctx.runContext, input.taskId, places, chosen)
  const spent = new Set<string>()
  const limited = (workspace: TicketWorkspace, driver: string, instance: string, usage: AccountReadings) =>
    exhausted(driver, workspace.quotaSources?.[instance] ?? instance, usage.readings, readings)
    || placementReading(usage, driver, instance, Date.now())?.remainingPercent === 0
  for (const choice of [input.modelSelection, ...input.alternatives]) {
    if (spent.has(choice.choiceId)) continue
    ctx.signal?.throwIfAborted()
    const peers: EquivalentAccount[] = []
    const checked = await verifyChoice(route, remote.client, input, choice, encryption,
      recovering ? undefined : accounts => peers.push(...accounts))
    if (!recovering && exclusions && (exclusions.families.includes(monitorProvider(checked.driver)) ||
      exclusions.models.includes(checked.modelSelection.model))) continue
    if (peers.length) {
      const decision = accountDecision(peers, chosen.usage, a => limited(route, a.driver, a.instance, chosen.usage))
      const authorisedNext = decision.kind === 'prefer' && input.alternatives.some(a =>
        a.choiceId === decision.choice.choiceId && a.model === choice.model && a.effort === choice.effort
        && JSON.stringify(a.options) === JSON.stringify(choice.options))
      if (decision.kind !== 'exhausted' && !(authorisedNext
        && limited(route, checked.driver, checked.modelSelection.instanceId, chosen.usage))) requireAccount(decision)
    }
    if (!recovering && limited(route, checked.driver, checked.modelSelection.instanceId, chosen.usage)) {
      spent.add(choice.choiceId)
      continue
    }
    for (const peer of better) {
      const { other, auth } = peer
      const client = await connect(prisma, mcpSecrets.resolver, route.organizationId, auth.env.instanceId,
        auth.triggerId).catch(() => null)
      if (!client) continue
      const ids = other.isolation === 'stock' ? (await client.client.projects()).map(project => project.id) : []
      const projects = await matchingProjects(other, client.client, ids)
      const capabilities = await client.client.capabilities()
      for (const project of projects) for (const instance of providersFor(project, capabilities)) {
        if (limited(project, checked.driver, instance, peer.usage)) continue
        const replacement: Choice = { ...choice, choiceId: devT3ChoiceId({ ...other, encryption }, instance) }
        const available = await verifyChoice(project, client.client, { ...input, environmentId: other.environmentId,
          t3ProjectId: project.t3ProjectId }, replacement, encryption, accounts => requireAccount(
          accountDecision(accounts, peer.usage, a => limited(project, a.driver, a.instance, peer.usage)),
        )).catch(() => null)
        if (available?.driver === checked.driver) throw new Error(JSON.stringify({ reason: 'prefer_available_computer',
          environmentId: other.environmentId, t3ProjectId: project.t3ProjectId, modelSelection: replacement }))
      }
    }
    return { ...remote, checked, choice, exhausted: [...spent] }
  }
  throw new Error('All approved provider choices for this cycle are exhausted.')
}
