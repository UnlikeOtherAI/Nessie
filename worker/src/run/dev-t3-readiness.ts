import { readDevAgentCapacity, type DevAllowanceObservation } from '@nessie/executor-manage'
import { devT3Readiness, DevT3Error, readDevT3Connection, validateDevT3Selection,
  type DevT3Readiness } from '@nessie/mcp-manage'
import { DevPlacementSchema, DevT3ReadinessInputSchema, type DevT3ReadinessInput } from '@nessie/schemas'
import { authorizeDevReadiness, devReadinessEnvironments } from './dev-thread-authority.js'
import { actorContextInTeam } from './pa-tools/access.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from './tool-types.js'

type Access = Awaited<ReturnType<typeof authorizeDevReadiness>>
type Environment = Awaited<ReturnType<typeof devReadinessEnvironments>>['environments'][number]

const nextStep = {
  no_environment: 'dev_machines_use_for_dev', not_granted: 'app_agents_with_access',
  owner_turn_required: 'ask_registration_owner', signed_out: 'app_sign_in',
  unreachable: 'dev_machines_check_connection', invalid_response: 'dev_machines_check_connection',
  project_unlisted: 'choose_listed_project',
} as const

async function readCatalog(ctx: BuiltinToolRuntimeContext, env: Environment, input: DevT3ReadinessInput,
  connect: typeof readDevT3Connection) {
  try {
    if (!ctx.mcpSecrets) throw new DevT3Error('unreachable')
    const client = await connect(ctx.prisma, ctx.mcpSecrets.resolver, env.organizationId, env.instanceId)
    const projects = await client.projects()
    if (input.t3ProjectId && !projects.some(project => project.id === input.t3ProjectId)) {
      return { reason: 'project_unlisted' as const, projects }
    }
    const project = input.t3ProjectId ? await client.projectRead(input.t3ProjectId) : undefined
    const capabilities = await client.capabilities()
    return { projects, project, capabilities, observedAt: new Date() }
  } catch (error) {
    return { reason: error instanceof DevT3Error ? error.state : 'unreachable' as const, projects: [] }
  }
}

async function exercises(ctx: BuiltinToolRuntimeContext, access: Access, environmentId: string) {
  const { organizationId, teamId, projectId } = access
  const rows = await ctx.prisma.devThreadLink.groupBy({
    by: ['provider', 'model'],
    where: { organizationId, teamId, projectId, environmentId, threadId: { not: null },
      state: { not: 'failed' }, provider: { not: null }, model: { not: null } },
    _count: { _all: true }, _max: { startedAt: true },
  })
  return rows.map(row => ({ provider: row.provider, model: row.model,
    count: row._count._all, latestAt: row._max.startedAt }))
}

// The monitor knows the machine's accounts. T3 never says which one a particular instance uses.
function quota(driver: DevT3Readiness['choices'][number]['driverKind'], readings: DevAllowanceObservation[]) {
  const provider = driver === 'claudeAgent' ? 'claude' : driver
  const matches = readings.filter(reading => reading.provider === provider)
  const keys = new Set(matches.map(reading => reading.shared))
  if (!matches.length || keys.size !== 1 || (keys.has('unknown') && matches.length > 1)) {
    return { bucket: 'unknown', shared: 'unknown', checkedAt: null }
  }
  const remaining = Math.min(...matches.map(reading => reading.remainingPercent))
  return { bucket: remaining >= 50 ? 'plenty' : remaining >= 15 ? 'some' : 'low',
    shared: matches[0]!.shared, checkedAt: matches.map(reading => reading.checkedAt).sort()[0] }
}

async function capacityFor(ctx: BuiltinToolRuntimeContext, access: Access, environments: Environment[]) {
  const { prisma, executorCommandEncryptionSecret: encryption } = ctx
  const placement = access.taskId ? DevPlacementSchema.parse(await prisma.devTicketPlacement.findUnique({
    where: { taskId: access.taskId }, select: { platform: true, pinnedMachineId: true },
  }) ?? { platform: null, pinnedMachineId: null }) : null
  const ids = environments.flatMap(env => env.machineId ? [env.machineId] : [])
  const readings = new Map<string, DevAllowanceObservation[]>()
  const machines = encryption && ids.length ? await readDevAgentCapacity(prisma, encryption,
    actorContextInTeam(ctx.actorContext, access.teamId), ctx.agentId, new Date(), ids, placement,
    (id, reading) => readings.set(id, [...(readings.get(id) ?? []), reading])) : []
  return (env: Environment) => {
    const machine = machines.find(item => item.id === env.machineId)
    const admitted = env.machineId ? machine?.now.sessions.available
      : !placement?.platform && !placement?.pinnedMachineId
    return {
      capacity: machine ? { sessions: machine.sessions, admission: machine.now.sessions } : null,
      launchable: Boolean(access.taskId && ctx.resolvedBuiltinToolIds?.has('dev_thread_start') && admitted),
      readings: machine ? readings.get(machine.id) ?? [] : [],
    }
  }
}

export async function runDevT3Readiness(ctx: BuiltinToolRuntimeContext, args: unknown,
  connect = readDevT3Connection): Promise<ToolExecutionResult> {
  const input = DevT3ReadinessInputSchema.parse(args)
  const access = await authorizeDevReadiness(ctx, input.projectId)
  const { environments, emptyState } = await devReadinessEnvironments(ctx, access, input.environmentId)
  const capacity = await capacityFor(ctx, access, environments)
  const results = []
  const choices: DevT3Readiness['choices'] = []
  for (const env of environments) {
    const catalog = await readCatalog(ctx, env, input, connect)
    const { capacity: machine, launchable, readings } = capacity(env)
    const base = { environmentId: env.id, machineId: env.machineId, projects: catalog.projects,
      source: 'dev_environment', catalogAge: 'unknown' }
    if (catalog.reason) {
      results.push({ ...base, state: 'unknown', reason: catalog.reason, nextStep: nextStep[catalog.reason],
        observedAt: new Date().toISOString(), launchable: false })
      continue
    }
    const readiness = devT3Readiness(env.id, catalog.capabilities, catalog.observedAt,
      await exercises(ctx, access, env.id), input.announced, catalog.project)
    choices.push(...readiness.choices)
    results.push({ ...base, ...readiness, state: 'listed', capacity: machine, launchable,
      ...(!env.machineId ? { nextStep: 'dev_machines_runs_on' } : {}),
      choices: readiness.choices.map(choice => ({ ...choice, machineQuota: quota(choice.driverKind, readings) })) })
  }
  const anyListed = results.some(result => result.state === 'listed')
  const result = {
    ...(results.length ? { state: anyListed ? 'listed' : 'unknown' } : { state: emptyState, nextStep: nextStep[emptyState] }),
    arm: access.taskId ? 'ticket' : 'setup', projectId: access.projectId, environments: results,
    ...(input.selection ? { preflight: validateDevT3Selection(input.selection, anyListed ? choices : null) } : {}),
  }
  return { toolName: 'dev_t3_readiness', inputSummary: '', outputPreview: JSON.stringify(result) }
}
