import { readDevAgentCapacity, liveDevThreadStates } from '@nessie/executor-manage'
import { devT3Connection, devT3ChoiceId, DevT3Error } from '@nessie/mcp-manage'
import { DevPlacementSchema } from '@nessie/schemas'
import { ACCOUNT_UNKNOWN_MIN_PP, accountAdvantage, accountDecision, bestHostAllowance, effectiveAllowance,
  monitorProvider, requireAccount, ticketAccountCapacity, type AccountReadings,
  type EffectiveAllowance } from './dev-ticket-accounts.js'
import { matchingProjects, providersFor, routeExpectedRepository, verifyChoice, type Choice, type EquivalentAccount,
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

export const peerCapacityMeasured = (
  machine: Pick<Machine, 'load' | 'activeT3Sessions' | 't3SessionsServiceOnly'>,
) => pressure(machine) === 0 && (machine.t3SessionsServiceOnly || machine.activeT3Sessions !== null)

export function betterPlaces<P extends { machine: Machine; active: number; other: Pick<TicketWorkspace, 'environmentId'> }>(
  run: Pick<RunContext, 'triedTicketPlaces'> | undefined, taskId: string, places: P[], chosen: P) {
  return untriedPeers(run, taskId, places, chosen)
    .filter(place => peerCapacityMeasured(place.machine) && placementOrder(place, chosen) < 0)
    .sort(placementOrder)
}

export { monitorProvider, exhausted } from './dev-ticket-accounts.js'

export const verifyAccount = (route: TicketWorkspace, usage: AccountReadings & { all: AccountReadings['readings'] }) =>
  (accounts: EquivalentAccount[], hostDriverCount?: number) => {
    const now = Date.now()
    const single = hostDriverCount === 1
    return requireAccount(accountDecision(accounts, usage, a =>
      effectiveAllowance(a.driver, a.instance, usage, route.quotaSources,
        usage.all, now, single)?.remainingPercent === 0,
      now, route.quotaSources, usage.all, hostDriverCount))
  }

// Re-evaluate the selected route and other granted, equivalent checkouts. A
// refusal tells the planner where to retry. Never silently reroute the request.
export async function planTicketLaunch(ctx: BuiltinToolRuntimeContext, input: StartArgs, route: TicketWorkspace,
  routes: TicketWorkspace[], connect: typeof devT3Connection, recovering: boolean,
  exclusions?: { families: readonly string[]; models: readonly string[] }, workflowReview = false,
  pinMachine = false) {
  const { prisma, mcpSecrets, executorCommandEncryptionSecret: encryption } = ctx
  if (!mcpSecrets || !encryption) throw new Error('Ticket launch unavailable.')
  const placement = DevPlacementSchema.parse(await prisma.devTicketPlacement.findUnique({
    where: { taskId: input.taskId }, select: { platform: true, pinnedMachineId: true },
  }) ?? { platform: null, pinnedMachineId: null })
  const focused = workflowReview || input.requireEnvironment || input.modelSelection.pinAccount || pinMachine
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
  const limited = (workspace: TicketWorkspace, driver: string, instance: string, usage: AccountReadings,
    singleInstanceOnHost: boolean, now = Date.now()) =>
    effectiveAllowance(driver, instance, usage, workspace.quotaSources, readings, now,
      singleInstanceOnHost)?.remainingPercent === 0
  if (!recovering && input.modelSelection.pinAccount && input.alternatives.length) {
    throw new Error('A pinned account cannot have fallback choices.')
  }
  const choices: Choice[] = [input.modelSelection, ...input.alternatives]
  const exhaustedPeerCandidates: Array<{
    choice: Choice
    driver: string
    chosenAllowance: EffectiveAllowance
    now: number
  }> = []
  type PeerMatch = {
    peer: typeof chosen
    t3ProjectId: string
    replacement: Choice
    exactBetterAccount: boolean
    remaining: number
  }
  const findBetterPeer = async (
    choice: Choice,
    driver: string,
    chosenAllowance: EffectiveAllowance | undefined,
    now: number,
    requireBetterAccount = false,
  ): Promise<PeerMatch | undefined> => {
    const chosenSaturated = pressure(chosen.machine) >= 2
    const rankedPeers = (choice.pinAccount || recovering ? [] : peers)
      .filter(peer => peerCapacityMeasured(peer.machine))
      .map(peer => {
        const peerAllowance = bestHostAllowance(driver, peer.usage, peer.other.quotaSources, readings, now)
        const betterAccount = accountAdvantage(chosenAllowance, peerAllowance)
        const betterLoad = !requireBetterAccount && placementOrder(peer, chosen) < 0
        return { peer, betterAccount, betterLoad, peerRemaining: peerAllowance?.remainingPercent ?? -1 }
      })
      .filter(item => item.betterAccount || item.betterLoad)
      .sort((a, b) => Number(b.betterAccount) - Number(a.betterAccount)
        || (a.betterAccount && b.betterAccount ? b.peerRemaining - a.peerRemaining : 0)
        || placementOrder(a.peer, b.peer))
    let bestPeerMatch: PeerMatch | undefined
    for (const { peer, betterLoad } of rankedPeers) {
      const { other, auth } = peer
      const client = await connect(prisma, mcpSecrets.resolver, route.organizationId, auth.env.instanceId,
        auth.triggerId).catch(() => null)
      if (!client) continue
      let projects: TicketWorkspace[]
      let capabilities: Awaited<ReturnType<typeof client.client.capabilities>>
      try {
        const ids = other.isolation === 'stock'
          ? (await client.client.projects(routeExpectedRepository(other)))
            .filter(project => !project.repositoryMismatch).map(project => project.id) : []
        projects = await matchingProjects(other, client.client, ids)
        capabilities = await client.client.capabilities()
      } catch (error) {
        if (ctx.signal?.aborted || !(error instanceof DevT3Error)) throw error
        continue
      }
      const peerHostDriverCount = capabilities.providers.filter(p => p?.driverKind === driver).length
      const peerSingle = peerHostDriverCount === 1
      for (const project of projects) {
        for (const instance of providersFor(project, capabilities)) {
          if (limited(project, driver, instance, peer.usage, peerSingle, now)) continue
          const replacement: Choice = { ...choice, choiceId: devT3ChoiceId({ ...other, encryption }, instance) }
          const available = await verifyChoice(project, client.client, { ...input, environmentId: other.environmentId,
            t3ProjectId: project.t3ProjectId }, replacement, encryption, (accounts, hostDriverCount) => requireAccount(
            accountDecision(accounts, peer.usage, a =>
              limited(project, a.driver, a.instance, peer.usage, hostDriverCount === 1, now),
              now, project.quotaSources, readings, hostDriverCount),
          )).catch(() => null)
          if (available?.driver !== driver) continue
          const exactPeer = effectiveAllowance(driver, instance, peer.usage, project.quotaSources,
            readings, now, peerSingle)
          const exactBetterAccount = accountAdvantage(chosenAllowance, exactPeer)
          if (!exactBetterAccount) {
            if (requireBetterAccount || !betterLoad) continue
            const protectAllowance = !chosenSaturated
            const worseThanChosen = accountAdvantage(exactPeer, chosenAllowance)
            const tooLowForUnknown = !chosenAllowance && exactPeer !== undefined
              && exactPeer.remainingPercent < ACCOUNT_UNKNOWN_MIN_PP
            if (protectAllowance && (worseThanChosen || tooLowForUnknown)) continue
          }
          const candidate: PeerMatch = {
            peer,
            t3ProjectId: project.t3ProjectId,
            replacement,
            exactBetterAccount,
            remaining: exactPeer?.remainingPercent ?? -1,
          }
          const better = !bestPeerMatch
            || Number(candidate.exactBetterAccount) > Number(bestPeerMatch.exactBetterAccount)
            || (candidate.exactBetterAccount === bestPeerMatch.exactBetterAccount && (
              candidate.exactBetterAccount
                ? candidate.remaining > bestPeerMatch.remaining
                  || (candidate.remaining === bestPeerMatch.remaining
                    && placementOrder(candidate.peer, bestPeerMatch.peer) < 0)
                : placementOrder(candidate.peer, bestPeerMatch.peer) < 0
            ))
          if (better) bestPeerMatch = candidate
        }
      }
    }
    return bestPeerMatch
  }
  const suggestPeer = (peerMatch: PeerMatch): never => {
    throw new Error(JSON.stringify({
      reason: 'prefer_available_computer',
      environmentId: peerMatch.peer.other.environmentId,
      t3ProjectId: peerMatch.t3ProjectId,
      modelSelection: peerMatch.replacement,
    }))
  }
  for (const [index, requested] of choices.entries()) {
    if (spent.has(requested.choiceId)) continue
    ctx.signal?.throwIfAborted()
    let choice = requested
    const checked = await verifyChoice(route, remote.client, input, requested, encryption,
      recovering ? undefined : (accounts, hostDriverCount) => {
        const selected = accounts[0]!
        if (exclusions?.families.includes(monitorProvider(selected.driver))
          || exclusions?.models.includes(requested.model)) return
        const now = Date.now()
        const single = hostDriverCount === 1
        const blocked = (a: EquivalentAccount) => limited(route, a.driver, a.instance, chosen.usage, single, now)
        const decision = accountDecision(
          accounts, chosen.usage, blocked, now, route.quotaSources, readings, hostDriverCount)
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
    const now = Date.now()
    const chosenSingle = checked.hostDriverCount === 1
    const chosenAllowance = effectiveAllowance(checked.driver, checked.modelSelection.instanceId, chosen.usage,
      route.quotaSources, readings, now, chosenSingle)
    if (!recovering && chosenAllowance?.remainingPercent === 0) {
      spent.add(choice.choiceId)
      if (!choice.pinAccount && !workflowReview && !input.workUnitId) {
        exhaustedPeerCandidates.push({ choice, driver: checked.driver, chosenAllowance, now })
      }
      continue
    }
    const bestPeerMatch = await findBetterPeer(choice, checked.driver, chosenAllowance, now)
    if (bestPeerMatch) suggestPeer(bestPeerMatch)
    return { ...remote, checked, choice, exhausted: [...spent] }
  }
  for (const candidate of exhaustedPeerCandidates) {
    ctx.signal?.throwIfAborted()
    const peerMatch = await findBetterPeer(
      candidate.choice, candidate.driver, candidate.chosenAllowance, candidate.now, true)
    if (peerMatch) suggestPeer(peerMatch)
  }
  throw new Error('All approved provider choices for this cycle are exhausted.')
}
