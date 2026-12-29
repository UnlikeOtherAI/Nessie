import { readDevAgentCapacity, liveDevThreadStates } from '@nessie/executor-manage'
import { devT3Connection, devT3ChoiceId } from '@nessie/mcp-manage'
import { DevPlacementSchema } from '@nessie/schemas'
import { accountAdvantage, accountDecision, bestHostAllowance, effectiveAllowance, exhausted, monitorProvider,
  placementReading, requireAccount, ticketAccountCapacity, type AccountReadings } from './dev-ticket-accounts.js'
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
export function untriedPeers<P extends { other: Pick<TicketWorkspace, 'environmentId'> }>(
  run: Pick<RunContext, 'triedTicketPlaces'> | undefined, taskId: string, places: P[], chosen: P) {
  const key = (place: P) => taskId + ':' + place.other.environmentId
  const tried = run?.triedTicketPlaces ?? new Set<string>()
  tried.add(key(chosen))
  if (run) run.triedTicketPlaces = tried
  return places.filter(place => !tried.has(key(place)))
}

export function betterPlaces<P extends { machine: Machine; active: number; other: Pick<TicketWorkspace, 'environmentId'> }>(
  run: Pick<RunContext, 'triedTicketPlaces'> | undefined, taskId: string, places: P[], chosen: P) {
  return untriedPeers(run, taskId, places, chosen)
    .filter(place => placementOrder(place, chosen) < 0)
    .sort(placementOrder)
}

export { monitorProvider, exhausted } from './dev-ticket-accounts.js'

export const verifyAccount = (route: TicketWorkspace, usage: AccountReadings & { all: AccountReadings['readings'] }) =>
  (accounts: EquivalentAccount[]) =>
    requireAccount(accountDecision(accounts, usage, a =>
      exhausted(a.driver, route.quotaSources?.[a.instance] ?? a.instance, usage.readings, usage.all),
      Date.now(), route.quotaSources, usage.all))

// Re-evaluate the selected route and other granted, equivalent checkouts. A
// refusal tells the planner where to retry. Never silently reroute the request.
export async function planTicketLaunch(ctx: BuiltinToolRuntimeContext, input: StartArgs, route: TicketWorkspace,
  routes: TicketWorkspace[], connect: typeof devT3Connection, recovering: boolean,
  exclusions?: { families: readonly string[]; models: readonly string[] }, workflowReview = false) {
  const { prisma, mcpSecrets, executorCommandEncryptionSecret: encryption } = ctx
  if (!mcpSecrets || !encryption) throw new Error('Ticket launch unavailable.')
  const placement = DevPlacementSchema.parse(await prisma.devTicketPlacement.findUnique({
    where: { taskId: input.taskId }, select: { platform: true, pinnedMachineId: true },
  }) ?? { platform: null, pinnedMachineId: null })
  const focused = workflowReview || input.requireEnvironment || input.modelSelection.pinAccount
  const { candidates, machines, all: readings } = await ticketAccountCapacity(ctx, input.taskId, route,
    routes, placement, recovering ? 'recover' : focused ? 'focused' : 'choose')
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
  const peers = untriedPeers(ctx.runContext, input.taskId, places, chosen)
  const spent = new Set<string>()
  const limited = (workspace: TicketWorkspace, driver: string, instance: string, usage: AccountReadings) =>
    exhausted(driver, workspace.quotaSources?.[instance] ?? instance, usage.readings, readings)
    || placementReading(usage, driver, instance, Date.now())?.remainingPercent === 0
  if (!recovering && input.modelSelection.pinAccount && input.alternatives.length) {
    throw new Error('A pinned account cannot have fallback choices.')
  }
  const choices: Choice[] = [input.modelSelection, ...input.alternatives]
  for (const [index, requested] of choices.entries()) {
    if (spent.has(requested.choiceId)) continue
    ctx.signal?.throwIfAborted()
    let choice = requested
    let chosenSameDriverCount = 1
    const checked = await verifyChoice(route, remote.client, input, requested, encryption,
      recovering ? undefined : accounts => {
        const selected = accounts[0]!
        chosenSameDriverCount = accounts.filter(a => a.driver === selected.driver).length
        if (exclusions?.families.includes(monitorProvider(selected.driver))
          || exclusions?.models.includes(requested.model)) return
        const blocked = (a: EquivalentAccount) => limited(route, a.driver, a.instance, chosen.usage)
        const decision = accountDecision(accounts, chosen.usage, blocked, Date.now(), route.quotaSources, readings)
        if (decision.kind !== 'prefer') return
        // A workflow review names a policy model and effort, never an account.
        // Freeze its best eligible match from this same catalogue before launch.
        if (workflowReview) {
          choice = decision.choice
          return decision.choice
        }
        const next = choices.slice(index + 1).find(a => a.choiceId !== requested.choiceId && !spent.has(a.choiceId))
        if (blocked(selected) && next?.choiceId === decision.choice.choiceId && next.model === requested.model
          && next.effort === requested.effort
          && JSON.stringify(next.options) === JSON.stringify(requested.options)) return
        requireAccount(decision)
      })
    if (!recovering && exclusions && (exclusions.families.includes(monitorProvider(checked.driver)) ||
      exclusions.models.includes(checked.modelSelection.model))) continue
    if (!recovering && limited(route, checked.driver, checked.modelSelection.instanceId, chosen.usage)) {
      spent.add(choice.choiceId)
      continue
    }
    const now = Date.now()
    const chosenAllowance = effectiveAllowance(checked.driver, checked.modelSelection.instanceId, chosen.usage,
      route.quotaSources, readings, now, chosenSameDriverCount === 1)
    const rankedPeers = (choice.pinAccount || recovering ? [] : peers)
      .map(peer => {
        const peerAllowance = bestHostAllowance(checked.driver, peer.usage, readings, now)
        const betterAccount = pressure(peer.machine) < 2 && accountAdvantage(chosenAllowance, peerAllowance)
        const betterLoad = placementOrder(peer, chosen) < 0
        return { peer, betterAccount, betterLoad, peerRemaining: peerAllowance?.remainingPercent ?? -1 }
      })
      .filter(item => item.betterAccount || item.betterLoad)
      .sort((a, b) => Number(b.betterAccount) - Number(a.betterAccount)
        || (a.betterAccount && b.betterAccount ? b.peerRemaining - a.peerRemaining : 0)
        || placementOrder(a.peer, b.peer))
    for (const { peer, betterAccount, betterLoad } of rankedPeers) {
      const { other, auth } = peer
      const client = await connect(prisma, mcpSecrets.resolver, route.organizationId, auth.env.instanceId,
        auth.triggerId).catch(() => null)
      if (!client) continue
      const ids = other.isolation === 'stock' ? (await client.client.projects()).map(project => project.id) : []
      const projects = await matchingProjects(other, client.client, ids)
      const capabilities = await client.client.capabilities()
      for (const project of projects) {
        const providerIds = providersFor(project, capabilities)
        const sameDriverInstances = providerIds.filter(instanceId =>
          capabilities.providers.find(p => p?.providerInstanceId === instanceId)?.driverKind === checked.driver)
        for (const instance of providerIds) {
          if (limited(project, checked.driver, instance, peer.usage)) continue
          const replacement: Choice = { ...choice, choiceId: devT3ChoiceId({ ...other, encryption }, instance) }
          const available = await verifyChoice(project, client.client, { ...input, environmentId: other.environmentId,
            t3ProjectId: project.t3ProjectId }, replacement, encryption, accounts => requireAccount(
            accountDecision(accounts, peer.usage, a => limited(project, a.driver, a.instance, peer.usage),
              now, project.quotaSources, readings),
          )).catch(() => null)
          if (available?.driver !== checked.driver) continue
          if (!betterLoad && betterAccount) {
            const exactPeer = effectiveAllowance(checked.driver, instance, peer.usage, project.quotaSources,
              readings, now, sameDriverInstances.length === 1)
            if (!accountAdvantage(chosenAllowance, exactPeer)) continue
          }
          throw new Error(JSON.stringify({ reason: 'prefer_available_computer',
            environmentId: other.environmentId, t3ProjectId: project.t3ProjectId, modelSelection: replacement }))
        }
      }
    }
    return { ...remote, checked, choice, exhausted: [...spent] }
  }
  throw new Error('All approved provider choices for this cycle are exhausted.')
}
