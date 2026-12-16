import { readDevAgentCapacity, type DevAllowanceObservation } from '@nessie/executor-manage'
import { devT3Readiness, DevT3Error, DevT3ProjectUnlisted, readDevT3Connection, validateDevT3Selection,
  safeDevT3Field, type DevT3Readiness } from '@nessie/mcp-manage'
import { filterReadableRunDerivedIds } from '@nessie/runtime'
import { projectTaskVisibilityFor, projectTaskVisibilityWhere } from '@nessie/team-admin'
import { DevT3ReadinessInputSchema, redactDetectedSecrets } from '@nessie/schemas'
import { authorizeDevReadiness, devReadinessEnvironments } from './dev-thread-authority.js'
import { actorContextInTeam } from './pa-tools/access.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from './tool-types.js'

type Access = NonNullable<Awaited<ReturnType<typeof authorizeDevReadiness>>>
type Environment = Awaited<ReturnType<typeof devReadinessEnvironments>>['environments'][number]
type Client = Awaited<ReturnType<typeof readDevT3Connection>>
type Preview = Awaited<ReturnType<Client['projectPreview']>>

const nextStep = {
  no_environment: 'dev_machines_use_for_dev', not_granted: 'app_agents_with_access', signed_out: 'app_sign_in',
  unreachable: 'dev_machines_check_connection', invalid_response: 'dev_machines_check_connection',
  project_unlisted: 'choose_listed_project',
} as const

async function readCatalog(ctx: BuiltinToolRuntimeContext, env: Environment, projectId: string | undefined,
  connect: typeof readDevT3Connection, signal: AbortSignal) {
  if (!ctx.mcpSecrets) throw new DevT3Error('unreachable')
  const client = await connect(ctx.prisma, ctx.mcpSecrets.resolver, env.organizationId, env.instanceId, signal)
  signal.throwIfAborted()
  const preview = await client.projectPreview()
  signal.throwIfAborted()
  const capabilities = await client.capabilities()
  signal.throwIfAborted()
  let project: Awaited<ReturnType<Client['projectRead']>> | 'unknown' | undefined
  let unlisted = false
  if (projectId) {
    try {
      project = await client.projectRead(projectId)
    } catch (error) {
      if (error instanceof DevT3Error && error.state === 'signed_out') throw error
      project = 'unknown'
      unlisted = error instanceof DevT3ProjectUnlisted
    }
  }
  signal.throwIfAborted()
  return { ...preview, project, capabilities, unlisted, observedAt: new Date() }
}

async function launchHistory(ctx: BuiltinToolRuntimeContext, access: Access, environmentId: string,
  signal: AbortSignal) {
  const { organizationId, teamId, projectId, member } = access
  const { prisma } = ctx
  const where = { organizationId, teamId, projectId, environmentId, threadId: { not: null },
    state: { not: 'failed' }, provider: { not: null }, model: { not: null } }
  const links = await prisma.devThreadLink.groupBy({ by: ['taskId'], where })
  signal.throwIfAborted()
  if (!links.length) return []
  const visibility = await projectTaskVisibilityFor(prisma, member)
  signal.throwIfAborted()
  const tasks = await prisma.task.findMany({
    where: { organizationId, projectId, id: { in: links.map(link => link.taskId) },
      AND: [projectTaskVisibilityWhere(visibility)] },
    select: { id: true, runId: true },
  })
  signal.throwIfAborted()
  const readable = await filterReadableRunDerivedIds(prisma, {
    organizationId, sourceActor: member.actorContext, userId: member.userId,
    uoaIdentity: member.actorContext.actionContext.uoaIdentity,
    runIds: tasks.flatMap(task => task.runId ? [task.runId] : []),
  })
  signal.throwIfAborted()
  const taskIds = tasks.filter(task => !task.runId || readable.has(task.runId)).map(task => task.id)
  const rows = await prisma.devThreadLink.groupBy({
    by: ['provider', 'model'], where: { ...where, taskId: { in: taskIds } },
    _count: { _all: true }, _max: { startedAt: true },
  })
  signal.throwIfAborted()
  return rows.map(row => ({ provider: row.provider, model: row.model,
    count: row._count._all, latestAt: row._max.startedAt }))
}

// The monitor knows the machine's accounts. T3 never says which one a particular instance uses.
export function quota(provider: string, readings: DevAllowanceObservation[]) {
  const matches = readings.filter(reading => reading.provider === provider)
  const keys = new Set(matches.map(reading => reading.shared))
  if (readings.some(item => item.subscriptionsIncomplete) || matches.some(item => item.remainingPercent === null)
    || keys.size !== 1 || (keys.has('unknown') && matches.length > 1)) {
    return { bucket: 'unknown', shared: 'unknown', checkedAt: null }
  }
  const remaining = Math.min(...matches.map(reading => reading.remainingPercent!))
  return { bucket: remaining >= 50 ? 'plenty' : remaining >= 15 ? 'some' : 'low',
    shared: matches[0]!.shared, checkedAt: matches.map(reading => reading.checkedAt).sort()[0] }
}

async function capacityFor(ctx: BuiltinToolRuntimeContext, access: Access, environments: Environment[]) {
  const { prisma, executorCommandEncryptionSecret: encryption } = ctx
  const ids = environments.flatMap(env => env.machineId ? [env.machineId] : [])
  const readings = new Map<string, DevAllowanceObservation[]>()
  const machines = encryption && ids.length ? await readDevAgentCapacity(prisma, encryption,
    actorContextInTeam(ctx.actorContext, access.teamId), ctx.agentId, new Date(), ids, null,
    environments.map(({ id, machineId, ownerId }) => ({
      machineId, ownerId,
      observe: (reading: DevAllowanceObservation) => readings.set(id, [...(readings.get(id) ?? []), reading]),
    }))) : []
  return (env: Environment) => {
    const machine = machines.find(item => item.id === env.machineId)
    return {
      capacity: machine ? { sessions: machine.sessions, admission: machine.now.sessions } : null,
      readings: readings.get(env.id) ?? [],
    }
  }
}

// Redact fields in isolation. Scanning a credential URL in serialized JSON can consume the next field.
function reportJson(value: unknown) {
  // Escape URL separators and PEM delimiters after scanning each field. The wrapper's
  // plain-text scanner must never join a URL or key fragment to a later JSON value.
  return JSON.stringify(value, (_, field) =>
    typeof field === 'string' && !safeDevT3Field(field) ? '[redacted]' : field)
    .replaceAll('://', ':\\/\\/').replaceAll('-----BEGIN', '\\u002d----BEGIN')
}

// Charge complete JSON records, including string escaping. Reserve space for counters and the envelope.
function boundedCatalog(catalog: DevT3Readiness & Preview, limit: number) {
  const { choices, projects, announced, ...base } = catalog
  let left = limit - reportJson(base).length - 160
  function fits(item: unknown, reserve = 0) {
    const cost = reportJson(item).length + 1
    if (left < cost + reserve) return false
    left -= cost
    return true
  }
  const visible: DevT3Readiness['choices'] = []
  const titles = projects.filter(project => fits(project, limit * 0.75))
  const comparisons = announced.filter(item => fits(item, limit * 0.60))
  for (const choice of choices.slice(0, 32)) {
    const entry = { ...choice, models: [] as typeof choice.models }
    if (!fits(entry, 8)) break
    left -= 8
    entry.models = choice.models.slice(0, 64).map(model => {
      const efforts = model.efforts.slice(0, 16)
      return { ...model, efforts, omittedEfforts: model.omittedEfforts + model.efforts.length - efforts.length }
    }).filter(model => fits(model))
    entry.omittedModels += choice.models.length - entry.models.length
    visible.push(entry)
  }
  return { ...base, projects: titles, projectsTruncated: base.projectsTruncated || titles.length < projects.length,
    choices: visible, omittedProviders: base.omittedProviders + choices.length - visible.length,
    announced: comparisons, omittedAnnouncements: announced.length - comparisons.length }
}

export async function runDevT3Readiness(ctx: BuiltinToolRuntimeContext, args: unknown,
  connect = readDevT3Connection): Promise<ToolExecutionResult> {
  const unsupported = { toolName: 'dev_t3_readiness', inputSummary: '', outputPreview: JSON.stringify({
    state: 'ticket_run_unsupported', nextStep: 'plan_in_setup_or_launch_preflight',
  }) }
  if (ctx.runContext?.run.ticketWorkId || ctx.actorContext.actionContext.ticketWorkId) return unsupported
  const remainingMs = ctx.expiresBy ? Math.min(20_000, ctx.expiresBy.getTime() - Date.now()) : 20_000
  if (remainingMs <= 0) throw new DevT3Error('unreachable')
  const timeout = AbortSignal.timeout(remainingMs)
  const deadline = ctx.signal ? AbortSignal.any([ctx.signal, timeout]) : timeout
  deadline.throwIfAborted()
  const input = DevT3ReadinessInputSchema.parse(args)
  const access = await authorizeDevReadiness(ctx, deadline, input.projectId)
  if (!access) return unsupported
  deadline.throwIfAborted()
  const encryption = ctx.executorCommandEncryptionSecret
  if (!encryption) throw new Error('T3 discovery requires an encryption key.')
  const environmentId = input.environmentId ?? input.selection?.environmentId
  const t3ProjectId = input.t3ProjectId ?? input.selection?.t3ProjectId
  const { environments, emptyState, truncated } = await devReadinessEnvironments(ctx, access, deadline, environmentId)
  deadline.throwIfAborted()
  const capacity = await capacityFor(ctx, access, environments)
  deadline.throwIfAborted()
  const results = []
  const quotaKeys = new Set<string>()
  const quotas = new Map<string, { machineId: string; provider: string } & ReturnType<typeof quota>>()
  let target: DevT3Readiness | null = null
  let projectConfirmed = false
  let stop: () => void
  const expired = new Promise<never>((_, reject) => {
    stop = () => reject(new DevT3Error('unreachable'))
  })
  deadline.addEventListener('abort', stop!, { once: true })
  try {
    for (const env of environments) {
      ctx.signal?.throwIfAborted()
      const { readings, ...machine } = capacity(env)
      const base = { machineId: env.machineId, ...machine }
      let catalog
      try {
        deadline.throwIfAborted()
        catalog = await Promise.race([readCatalog(ctx, env, t3ProjectId, connect, deadline), expired])
      } catch (error) {
        ctx.signal?.throwIfAborted()
        const reason = error instanceof DevT3Error ? error.state : 'unreachable'
        results.push({ ...base, environmentId: env.id, state: 'unknown', reason, nextStep: nextStep[reason],
          source: 'dev_environment', observedAt: new Date().toISOString(), t3ProjectAdmission: 'unknown_until_launch' })
        continue
      }
      deadline.throwIfAborted()
      const history = await launchHistory(ctx, access, env.id, deadline)
      deadline.throwIfAborted()
      const readiness = devT3Readiness({ ...access, environmentId: env.id, encryption }, catalog.capabilities,
        catalog.observedAt, history, input.announced, catalog.project)
      if (input.selection) {
        target = readiness
        projectConfirmed = !!catalog.project && catalog.project !== 'unknown'
      }
      const report = boundedCatalog({ ...readiness, projects: catalog.projects,
        projectsTruncated: catalog.projectsTruncated }, Math.floor(21_000 / environments.length))
      const shown = new Set(report.choices.map(choice => choice.choiceId))
      if (env.machineId) for (const choice of readiness.choices) {
        const provider = choice.driverKind === 'claudeAgent' ? 'claude' : choice.driverKind
        const key = JSON.stringify([env.machineId, provider])
        quotaKeys.add(key)
        if (!shown.has(choice.choiceId) || (quotas.has(key) && !readings.length)) continue
        quotas.set(key, { machineId: env.machineId, provider, ...quota(provider, readings) })
      }
      results.push({ ...base, ...report, state: 'listed',
        ...(catalog.unlisted ? { reason: 'project_unlisted', nextStep: nextStep.project_unlisted }
          : !env.machineId ? { nextStep: 'dev_machines_runs_on' } : {}) })
    }
  } finally {
    deadline.removeEventListener('abort', stop!)
  }
  const machineQuotas: Array<{ machineId: string; provider: string } & ReturnType<typeof quota>> = []
  const result = {
    ...(results.length ? { state: results.some(item => item.state === 'listed') ? 'listed' : 'unknown' }
      : { state: emptyState, nextStep: nextStep[emptyState] }),
    arm: 'setup', projectId: access.projectId, environments: results,
    environmentsTruncated: truncated, machineQuotas, omittedQuotas: quotaKeys.size,
    ...(input.selection ? { preflight: validateDevT3Selection(input.selection, {
      environmentId: environmentId!, t3ProjectId: t3ProjectId!, projectConfirmed,
      choices: target?.choices ?? null, omittedProviders: target?.omittedProviders ?? 0,
    }) } : {}),
  }
  let remaining = 28_000 - reportJson(result).length
  for (const row of quotas.values()) {
    const cost = reportJson(row).length + 1
    if (cost > remaining) continue
    remaining -= cost
    machineQuotas.push(row)
    result.omittedQuotas--
  }
  while (reportJson(result).length > 28_000 && results.length) {
    results.pop()
    result.environmentsTruncated = true
  }
  const outputPreview = reportJson(result)
  // The shared wrapper must preserve this exact JSON.
  if (redactDetectedSecrets(outputPreview) !== outputPreview) throw new Error('Cannot safely display this T3 report.')
  return { toolName: 'dev_t3_readiness', inputSummary: '', outputPreview }
}
