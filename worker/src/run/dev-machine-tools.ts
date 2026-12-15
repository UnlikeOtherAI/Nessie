import { delegatedBuilds } from './dev-build-tools.js'
import { devT3Connection, DevT3Error, linkedDevInterrupt } from '@nessie/mcp-manage'
import { DevAgentCapacitySchema, DevCapacityEnvironmentSchema, DevPlacementSchema } from '@nessie/schemas'
import { authorizeDevEnvironment, devCapacityTicket, devRunTeam, DevThreadDenied } from './dev-thread-authority.js'
import { actorContextInTeam } from './pa-tools/access.js'
import { z } from 'zod'
import { changeAgentSessionPause, interruptPausedDevThreads, changeDevPause,
  readDevAgentCapacity } from '@nessie/executor-manage'
import { launchConversationScope } from './executor-host-output.js'
import { requireDelegatedExecutorSurface } from './pa-tools/executor-human-surface.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from './tool-types.js'

export const runDevMachines = async (context: BuiltinToolRuntimeContext,
  connect = devT3Connection): Promise<ToolExecutionResult> => {
  const { executorCommandEncryptionSecret, consumedSources } = context
  if (!executorCommandEncryptionSecret || !consumedSources) throw new Error('Machine capacity is unavailable.')
  const teamId = devRunTeam(context)
  const actor = actorContextInTeam(context.actorContext, teamId)
  const work = await devCapacityTicket(context)
  const placement = work ? DevPlacementSchema.parse(await context.prisma.devTicketPlacement.findUnique({
    where: { taskId: work.taskId }, select: { platform: true, pinnedMachineId: true },
  }) ?? { platform: null, pinnedMachineId: null }) : null
  const environments: Array<{ machineId: string | null; item: z.infer<typeof DevCapacityEnvironmentSchema> }> = []
  if (context.resolvedBuiltinToolIds?.has('dev_thread_start') && context.mcpSecrets) {
    const rows = await context.prisma.devEnvironment.findMany({ where: { teamId,
      organizationId: actor.tenant.organizationId, instanceId: { not: null } }, orderBy: { id: 'asc' } })
    for (const row of rows) {
      let auth
      try { auth = await authorizeDevEnvironment(context, row.id, work?.taskId) }
      catch (error) { if (error instanceof DevThreadDenied) continue; throw error }
      let projects: { id: string; title: string }[] = []
      try {
        const { client } = await connect(context.prisma, context.mcpSecrets.resolver,
          auth.organizationId, auth.env.instanceId, auth.triggerId)
        projects = await client.projects()
      } catch (error) { if (!(error instanceof DevT3Error)) throw error }
      environments.push({ machineId: auth.env.machineId, item: { id: row.id, projects } })
    }
  }
  const rows = await readDevAgentCapacity(context.prisma, executorCommandEncryptionSecret, actor, context.agentId,
    new Date(), environments.flatMap(e => e.machineId ? [e.machineId] : []), placement)
  const builds = context.resolvedBuiltinToolIds?.has('dev_builds')
    ? await delegatedBuilds(context).catch(() => null) : null
  const machines = rows.map(m => ({ ...m,
    builds: builds?.workers.find(w => w.executorId === m.id),
    environments: environments.filter(e => e.machineId === m.id).map(e => e.item) }))
  const unassignedEnvironments = environments.filter(e => !e.machineId).map(e => e.item)
  if (machines.length || environments.length) {
    consumedSources.addHostOutputScope(launchConversationScope(context.channel.id))
  }
  const result = DevAgentCapacitySchema.parse({ machines, unassignedEnvironments, placement })
  return { toolName: 'dev_machines', inputSummary: '', outputPreview: JSON.stringify(result) }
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
