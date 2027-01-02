import { currentWriter, readableEndedSession, readWriter, WriterWithdrawn } from './dev-ticket-writer.js'
import { approvedT3Projects, choiceScope, mapBounded, matchingProjects, offeredModels, providersFor,
  routesExpectedRepositories, ticketWorkspaces, type WorkspaceReader } from './dev-ticket-workspace.js'
import { devT3ChoiceId, devT3Connection, DevT3Error, linkedDevInterrupt, safeDevT3Field } from '@nessie/mcp-manage'
import { describeCatalogAllowances, sameAccountScope, subscriptionObserver,
  ticketAccountObserver, type CatalogAllowanceGroup } from './dev-ticket-accounts.js'
import { TicketPlacementCatalogueSchema, DevAgentCapacitySchema, DevCapacityEnvironmentSchema,
  DevPlacementSchema, type DevMachinesInput } from '@nessie/schemas'
import { authorizeDevEnvironment, authorizeDevReadiness, devReadinessEnvironments,
  devCapacityTicket, devRunTeam, DevThreadDenied, hasDevTicketLaunchTool,
  stampDevSetupDisclosure } from './dev-thread-authority.js'
import { actorContextInTeam } from './pa-tools/access.js'
import { z } from 'zod'
import { allowsExternalTicketLaunch, changeAgentSessionPause, interruptPausedDevThreads, changeDevPause,
  readDevAgentCapacity, standaloneT3Repository, verifiedDevEnvironmentMachine } from '@nessie/executor-manage'
import { launchConversationScope } from './executor-host-output.js'
import { requireDelegatedExecutorSurface } from './pa-tools/executor-human-surface.js'
import { devMachineReport } from './dev-machine-report.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from './tool-types.js'

const DEV_MACHINES_PROBE_CONCURRENCY = 4

export const runDevMachines = async (context: BuiltinToolRuntimeContext,
  connect = devT3Connection,
  readRoutes: WorkspaceReader = ticketWorkspaces(context.prisma), projectId?: string, input: DevMachinesInput = {},
): Promise<ToolExecutionResult> => {
  const { executorCommandEncryptionSecret, consumedSources } = context
  if (!executorCommandEncryptionSecret || !consumedSources) throw new Error('Machine capacity is unavailable.')
  const teamId = devRunTeam(context)
  const actor = actorContextInTeam(context.actorContext, teamId)
  const work = await devCapacityTicket(context)
  const placement = work ? DevPlacementSchema.parse(await context.prisma.devTicketPlacement.findUnique({
    where: { taskId: work.taskId }, select: { platform: true, pinnedMachineId: true },
  }) ?? { platform: null, pinnedMachineId: null }) : null
  const environments: Array<{ machineId: string | null; item: z.infer<typeof DevCapacityEnvironmentSchema> }> = []
  const observations: Array<Awaited<ReturnType<typeof ticketAccountObserver>> & {
    routes: Awaited<ReturnType<WorkspaceReader>>; local: boolean
  }> = []
  const allowanceGroups: Array<() => CatalogAllowanceGroup> = []
  const signal = context.signal ?? new AbortController().signal
  const { environmentId, t3ProjectId, machineId: requestedMachine, machineOffset, modelOffset } = input
  if (modelOffset !== undefined && (!work || !environmentId || !t3ProjectId)) {
    throw new Error('Ticket model pages require environmentId and t3ProjectId.')
  }
  const details = (id: string, machineId: string | null) =>
    (!environmentId || environmentId === id) && (!requestedMachine || requestedMachine === machineId)
  const setup = work ? null : await authorizeDevReadiness(context, signal, projectId)
  if (!work && context.mcpSecrets && context.resolvedBuiltinToolIds?.has('dev_t3_readiness')) {
    if (setup) {
      const { environments: registrations } = await devReadinessEnvironments(context, setup, signal, environmentId)
      const routes = setup.projectId ? await readRoutes({ ...setup, projectId: setup.projectId }, registrations) : []
      const probed = await mapBounded(registrations, DEV_MACHINES_PROBE_CONCURRENCY, async (row) => {
        const machineId = row.machineId
          && await verifiedDevEnvironmentMachine(context.prisma, row, row.instanceId, row.machineId)
        if (!details(row.id, machineId)) return null
        const item: z.infer<typeof DevCapacityEnvironmentSchema> = {
          id: row.id,
          ...(row.remoteEnvironmentId && safeDevT3Field(row.remoteEnvironmentId)
            ? { t3EnvironmentId: row.remoteEnvironmentId } : {}),
          projects: [], repositoryCheckout: 'unknown',
        }
        try {
          const { client } = await connect(context.prisma, context.mcpSecrets!.resolver,
            row.organizationId, row.instanceId, null)
          const candidates = routes.filter(route => route.environmentId === row.id && route.machineId === machineId)
          if (candidates.length) item.projects = (await approvedT3Projects(candidates, client,
            t3ProjectId ? [t3ProjectId]
              : (await client.projectPreview(routesExpectedRepositories(candidates))).projects
                .filter(project => !project.repositoryMismatch).map(project => project.id)))
            .map(({ id, title }) => ({ id, title }))
          if (item.projects.length) item.repositoryCheckout = 'matched'
        } catch (error) { if (!(error instanceof DevT3Error)) throw error }
        return { machineId, item }
      })
      for (const entry of probed) if (entry) environments.push(entry)
    }
  }
  if (work && hasDevTicketLaunchTool(context.resolvedBuiltinToolIds) && context.mcpSecrets) {
    const routes = work ? await readRoutes({
      organizationId: work.organizationId, teamId, projectId: work.projectId }) : []
    const rows = await context.prisma.devEnvironment.findMany({ where: { teamId,
      organizationId: actor.tenant.organizationId, instanceId: { not: null } }, orderBy: { id: 'asc' } })
    const probed = await mapBounded(rows, DEV_MACHINES_PROBE_CONCURRENCY, async (row) => {
      if (!await allowsExternalTicketLaunch(context.prisma, work?.projectId ?? context.channel.projectId,
        row.id, row.machineId)) return null
      let auth
      try { auth = await authorizeDevEnvironment(context, row.id, work?.taskId) }
      catch (error) { if (error instanceof DevThreadDenied) return null; throw error }
      const machineId = row.machineId
        && await verifiedDevEnvironmentMachine(context.prisma, row, auth.env.instanceId, row.machineId)
      const routesOnHost = routes.filter(route => route.environmentId === row.id && route.machineId === machineId)
      const item: z.infer<typeof DevCapacityEnvironmentSchema> = {
        id: row.id,
        ...(row.remoteEnvironmentId && safeDevT3Field(row.remoteEnvironmentId)
          ? { t3EnvironmentId: row.remoteEnvironmentId } : {}),
        projects: [], repositoryCheckout: 'unknown',
      }
      if (work) {
        const [active] = await context.prisma.$queryRaw<{ requestKey: string; sessionId: string }[]>`
          SELECT w.request_key AS "requestKey", w.id AS "sessionId" FROM dev_ticket_writers w
          JOIN dev_thread_links l ON l.id = w.id WHERE w.work_id = ${work.id}::uuid AND w.released_at IS NULL
          AND w.withdrawn_at IS NULL AND l.environment_id = ${row.id}::uuid AND w.team_id = ${teamId}::uuid
          AND w.agent_id = ${context.agentId}::uuid AND w.task_id = ${work.taskId}::uuid`
        if (active) {
          const [writer, link] = await Promise.all([
            readWriter(context.prisma, active.sessionId),
            context.prisma.devThreadLink.findUnique({ where: { id: active.sessionId } }),
          ])
          if (writer && link) try {
            await currentWriter(context.prisma, writer, link, readRoutes)
            item.writer = active
          } catch (error) { if (!(error instanceof WriterWithdrawn)) throw error }
        }
      }
      // A filter only narrows the catalogue. An authorised peer's subscription
      // can still be empty, even when that T3 server cannot be reached.
      const observationPromise = machineId && machineId === auth.env.machineId && routesOnHost.length
        ? ticketAccountObserver(context, auth.env).then(obs => ({ ...obs, routes: routesOnHost, local: false }))
        : Promise.resolve(undefined)
      if (!details(row.id, machineId)) {
        return {
          environment: item.writer ? { machineId, item } : null,
          observation: await observationPromise,
          allowanceEntries: [] as Array<() => CatalogAllowanceGroup>,
        }
      }
      const allowanceEntries: Array<() => CatalogAllowanceGroup> = []
      let observation: Awaited<typeof observationPromise>
      try {
        const [{ client }, resolvedObservation] = await Promise.all([
          connect(
            context.prisma, context.mcpSecrets!.resolver,
            auth.organizationId, auth.env.instanceId, auth.triggerId,
          ),
          observationPromise,
        ])
        observation = resolvedObservation
        if (work && routesOnHost.length) {
          const ids = t3ProjectId ? [t3ProjectId] : routesOnHost.some(route => route.isolation === 'stock')
            ? (await client.projects(routesExpectedRepositories(routesOnHost)))
              .filter(project => !project.repositoryMismatch).map(project => project.id) : []
          const workspaces = (await Promise.all(routesOnHost.map(async route => {
            const matches = await matchingProjects({ ...route, isolation: 'stock' }, client,
              route.isolation === 'stock' ? ids : [route.t3ProjectId])
            return matches.filter(match => !t3ProjectId || t3ProjectId === match.t3ProjectId)
              .map(match => ({ ...route, t3ProjectId: match.t3ProjectId }))
          }))).flat()
          item.projects = workspaces.slice(0, 200).map(w => ({ id: w.t3ProjectId, title: w.repository.repository }))
          if (workspaces.length > item.projects.length) item.projectsOmitted = workspaces.length - item.projects.length
          if (workspaces.length) {
            const capabilities = await client.capabilities()
            item.workspaces = workspaces.map(w => ({ t3ProjectId: w.t3ProjectId, installed: w.installed,
              ...offeredModels(w, capabilities, executorCommandEncryptionSecret, modelOffset) }))
            if (observation) {
              observation.local = true
              const hostDriverCounts = new Map<string, number>()
              for (const provider of capabilities.providers) {
                if (!provider) continue
                hostDriverCounts.set(provider.driverKind, (hostDriverCounts.get(provider.driverKind) ?? 0) + 1)
              }
              item.workspaces.forEach((workspace, i) => {
                const route = workspaces[i]!
                const scope = choiceScope(route, executorCommandEncryptionSecret)
                const ids = new Map(providersFor(route, capabilities)
                  .map(id => [devT3ChoiceId(scope, id), id] as const))
                allowanceEntries.push(() => ({
                  envKey: row.id,
                  choices: workspace.choices,
                  ids,
                  usage: observation!.usage,
                  sources: route.quotaSources,
                  all: observations.flatMap(peer => peer.routes.some(r => sameAccountScope(r, route))
                    ? peer.usage.readings : []),
                  hostDriverCounts,
                }))
              })
            }
            item.repositoryCheckout = 'matched'
          }
        }
      } catch (error) {
        if (!(error instanceof DevT3Error)) throw error
        observation ??= await observationPromise.catch(() => undefined)
      }
      return { environment: { machineId, item }, observation, allowanceEntries }
    })
    for (const entry of probed) {
      if (!entry) continue
      if (entry.observation) observations.push(entry.observation)
      if (entry.environment) environments.push(entry.environment)
      allowanceGroups.push(...entry.allowanceEntries)
    }
  }
  const capacityActor = setup?.member.actorContext ?? actor
  const observers = observations.map(o => o.local ? o.observer : subscriptionObserver(o.observer))
  const ids = [...new Set([...environments, ...observers].flatMap(e => e.machineId ? [e.machineId] : []))]
  const rows = await readDevAgentCapacity(context.prisma, executorCommandEncryptionSecret, capacityActor,
    context.agentId, new Date(), ids, placement, work ? observers : undefined, setup?.privateChat,
    requestedMachine ? [requestedMachine, ...ids] : work ? ids : undefined)
  if (allowanceGroups.length) describeCatalogAllowances(allowanceGroups.map(build => build()))
  const machines = rows.filter(machine => ((!requestedMachine || requestedMachine === machine.id)
    && (!environmentId || environments.some(entry => entry.machineId === machine.id)))
    || environments.some(entry => entry.machineId === machine.id && entry.item.writer)).map(machine => {
    const assigned = environments.filter(entry => entry.machineId === machine.id).map(entry => entry.item)
    const repositoryCheckout = assigned.some(entry => entry.repositoryCheckout === 'matched') ? 'matched' : 'unknown'
    const { t3SessionsServiceOnly: _, ...publicMachine } = machine
    void _
    return { ...publicMachine, repositoryCheckout, environments: assigned }
  })
  const visibleMachineIds = new Set(machines.map(machine => machine.id))
  const unassignedEnvironments = environments
    .filter(e => !e.machineId || e.item.writer && !visibleMachineIds.has(e.machineId))
    .map(e => e.item)
  const standaloneRepository = setup?.projectId ? (await standaloneT3Repository(context.prisma,
    { ...setup, projectId: setup.projectId })).guide : undefined
  // Ticket capacity is the typed admission catalogue. verifiedTicket stamps the project.
  // Personal discovery and raw local program results retain their conversation boundary.
  if (setup && (machines.length || environments.length || standaloneRepository?.repositories.length)) {
    stampDevSetupDisclosure(context, setup, setup.privateChat)
  }
  const facts = { machines, unassignedEnvironments, placement }
  // A merge ends the session, and the agent still has to check the result there.
  const endedSessionId = work && !environments.some(entry => entry.item.writer)
    ? await readableEndedSession(context.prisma,
      { workId: work.id, taskId: work.taskId, teamId, agentId: context.agentId })
    : undefined
  const result = work ? TicketPlacementCatalogueSchema.parse({ catalogue: 'ticket-placement/v1',
    endedSessionId, ...facts })
    : DevAgentCapacitySchema.parse({ ...facts, standaloneRepository })
  return { toolName: 'dev_machines', inputSummary: '', outputPreview: devMachineReport(result, machineOffset,
    Boolean(environmentId || requestedMachine || t3ProjectId)) }
}

const target = z.object({ executorId: z.string().uuid(), sessionId: z.string().uuid().optional(),
  until: z.string().datetime().optional() }).strict()

export const runDevControl = async (context: BuiltinToolRuntimeContext, name: 'dev_pause' | 'dev_resume',
  args: Record<string, unknown>): Promise<ToolExecutionResult> => {
  const { executorId, sessionId, until } = target.parse(args)
  const { consumedSources, executorCommandEncryptionSecret: encryption, devCodingToolset: toolset } = context
  if (!consumedSources || !encryption || (name === 'dev_resume' && until)) throw new Error('Pause is unavailable.')
  const pause = name === 'dev_pause' ? { until: until ?? null } : null
  if (sessionId) {
    if (!context.toolCallId || !toolset?.codingSessions) throw new Error('Session control is unavailable.')
    const changed = await changeAgentSessionPause(context.prisma, context.actorContext, {
      agentId: context.agentId, runId: context.run.id, executorId, sessionId,
    }, pause)
    if (!changed) throw new Error('This run cannot control that session.')
    consumedSources.addHostOutputScope(launchConversationScope(context.channel.id))
    if (pause) {
      const result = await toolset.codingSessions.execute('coding_session_interrupt',
        toolset.machines ? { executorId, sessionId } : { sessionId }, context.toolCallId, { signal: context.signal })
      if (!result.success) throw new Error('New turns are paused. The interrupt was not confirmed.')
    }
  } else {
    const actor = await requireDelegatedExecutorSurface(context)
    const outcome = await changeDevPause(context.prisma, encryption, actor, executorId, pause, context.agentId)
    if (!outcome || outcome.error) throw new Error('This agent cannot change that machine pause.')
    if (pause && context.mcpSecrets) await interruptPausedDevThreads(context.prisma, executorId,
      linkedDevInterrupt(context.prisma, context.mcpSecrets.resolver), context.humanAuthorityAdmission)
    consumedSources.addHostOutputScope(launchConversationScope(context.channel.id))
  }
  return { toolName: name, inputSummary: '', outputPreview: pause ? 'Paused.' : 'Resumed.' }
}
