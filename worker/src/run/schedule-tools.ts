import { Prisma, type PrismaClient } from '@prisma/client'
import { channelInTeamWhere } from '@nessie/db'
import { computeInitialScheduleRunAt } from '@nessie/runtime'
import type { AgentTriggerType } from '@nessie/schemas'
import { isDoneOneOffSchedule, liveTriggerWhere, stampCarriedAuthority } from '@nessie/team-admin'
import {
  admitScheduledTaskDisclosure, captureScheduledTaskDisclosure, readScheduledTaskDisclosure,
  TASK_DISCLOSURE_CONFIG_KEY,
} from '../control/scheduled-task-disclosure.js'
import { isDelegatingPersonalAssistant } from './pa-tools.js'
import { resolveScheduleTarget } from './schedule-target.js'
import { resolveToolPostBasis } from './pa-tools/tool-message-basis.js'
import type { ScheduledMessage } from '../control/scheduled-message.js'
import { resolveRunTeamId } from './pa-tools/access.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from './tool-types.js'


type ParsedSchedule = {
  config: Record<string, unknown>
  describe: string
  type: AgentTriggerType
}

export const resolveEffectiveUserId = (
  context: BuiltinToolRuntimeContext,
): string | null =>
  context.actorContext.actionContext.effectiveUserId
  ?? (context.actorContext.actor.actorType === 'user'
    ? context.actorContext.actor.actorId
    : null)

const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

const requireString = (value: unknown, field: string): string => {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`schedule_task requires a non-empty "${field}".`)
  }
  return value.trim()
}

/**
 * A scheduled task's instructions are saved as `config.prompt` with the basis
 * and private lineage of the run that wrote them (`scheduled-task-disclosure.ts`),
 * and its fire (`trigger-run.ts`) stamps both on the kickoff, so the fired
 * run's reply is restricted as this run's would be. A shared agent's private
 * conversation is held tighter still: a task made after reading it may only
 * report into this same room, and only when every private source came from
 * this room. `schedule_message` carries its sources on the saved message
 * itself, so it is not held to this.
 */
const assertPrivateScheduleStaysHome = (context: BuiltinToolRuntimeContext, targetChannelId: string | null): void => {
  const sources = context.consumedSources?.privateConversationSources() ?? []
  if (context.agentKind !== 'shared' || sources.length === 0) return
  const home = context.channel.id
  if (targetChannelId === home && sources.every(source => source.sourceChannelId === home)) return
  throw new Error('This conversation used private messages, so a scheduled task made here can only report back '
    + 'into this conversation. Ask in the other conversation to schedule it there.')
}

/**
 * The schedule's creator, live, asking for it on their own turn: only then do
 * its instructions and destination carry them as the person its Clients reads
 * act for (`stampCarriedAuthority`). An unattended run never approves work.
 */
const approvedByLiveCreator = (context: BuiltinToolRuntimeContext, userId: string | null): userId is string =>
  Boolean(userId) && context.run.interactive === true && context.consumedSources?.requester()?.userId === userId

/**
 * Translate the tool's friendly schedule object into an AgentTrigger type +
 * config. Throws on malformed input so wrapTool surfaces a clear message.
 */
const parseSchedule = (raw: unknown): ParsedSchedule => {
  const schedule = asRecord(raw)
  const kind = schedule['kind']

  if (kind === 'once') {
    const at = requireString(schedule['at'], 'schedule.at')
    const parsed = new Date(at)
    if (Number.isNaN(parsed.getTime())) {
      throw new Error('schedule.at must be a valid ISO 8601 date-time.')
    }
    if (parsed.getTime() <= Date.now()) {
      throw new Error('schedule.at must be in the future.')
    }
    return {
      config: { mode: 'once', at: parsed.toISOString() },
      describe: `once at ${parsed.toISOString()}`,
      type: 'scheduled',
    }
  }

  if (kind === 'recurring') {
    const cron = requireString(schedule['cron'], 'schedule.cron')
    // Default to UTC when the caller omits a timezone, so cadence is deterministic
    // rather than dependent on the server's local zone.
    const timezone =
      typeof schedule['timezone'] === 'string' && schedule['timezone'].trim().length > 0
        ? schedule['timezone'].trim()
        : 'UTC'
    return {
      config: { cron, timezone },
      describe: `cron "${cron}" (${timezone})`,
      type: 'scheduled',
    }
  }

  if (kind === 'interval') {
    const everyMinutes = schedule['every_minutes']
    if (
      typeof everyMinutes !== 'number' ||
      !Number.isInteger(everyMinutes) ||
      everyMinutes < 1
    ) {
      throw new Error('schedule.every_minutes must be a positive integer.')
    }
    return {
      config: { interval_minutes: everyMinutes },
      describe: `every ${everyMinutes} minute(s)`,
      type: 'interval',
    }
  }

  throw new Error('schedule.kind must be one of "once", "recurring", or "interval".')
}

export const runScheduleTaskTool = async (
  context: BuiltinToolRuntimeContext,
  input: {
    id?: unknown
    instructions?: unknown
    name?: unknown
    schedule?: unknown
    target?: unknown
  },
  scheduledMessage?: Pick<ScheduledMessage, 'content'>,
): Promise<ToolExecutionResult> => {
  const instructions = requireString(input.instructions, 'instructions')
  if (input.id !== undefined) return amendScheduledTask(context, input, instructions)
  const parsed = parseSchedule(input.schedule)
  const userId = resolveEffectiveUserId(context)
  if (context.channel.dashboardId && !userId) {
    throw new Error('A dashboard schedule requires the person authorizing its future updates.')
  }
  const launchTeamId =
    context.actorContext.tenant.teamId
    ?? context.actorContext.actionContext.teamId
  if (userId && !launchTeamId) {
    throw new Error(
      'schedule_task requires an active team so future runs keep the original billing scope.',
    )
  }
  const name =
    typeof input.name === 'string' && input.name.trim().length > 0
      ? input.name.trim()
      : undefined
  const targetArg = typeof input.target === 'string' ? input.target : undefined

  const target = await resolveScheduleTarget(context, targetArg, userId)
  if (context.channel.dashboardId && target.channelId !== context.channel.id) {
    throw new Error('A dashboard update must report into its own dashboard conversation.')
  }
  if (!scheduledMessage) assertPrivateScheduleStaysHome(context, target.channelId)

  // Posting into a channel other than the current one requires the agent to be a
  // member there, mirroring the binding check the scheduler enforces at fire time.
  // The personal assistant is exempt from the binding check: it acts as its owner,
  // and the target was already resolved against the owner's own visibility above,
  // so a binding for the bot itself is not required.
  if (
    target.channelId !== context.channel.id
    && !isDelegatingPersonalAssistant(context)
  ) {
    const binding = await context.prisma.agentBinding.findFirst({
      where: { agentId: context.agentId, channelId: target.channelId },
      select: { id: true },
    })
    if (!binding) {
      throw new Error(
        `I'm not a member of ${target.label}, so I can't post there. Add me to that channel first.`,
      )
    }
  }

  // No count of the schedules a person already holds refuses another. Past
  // their 25th active one, another waits for that person's approval on a card
  // in this conversation (`schedule-count-gate.ts`), because loop detection
  // only catches identical calls and an unattended run continues on its own.
  const messageDisclosure = scheduledMessage ? {
    ...scheduledMessage,
    ...(context.agentKind === 'personal_assistant' && context.run.principalUserId
      ? { onBehalfOfUserId: context.run.principalUserId } : {}),
    basis: await resolveToolPostBasis(context, target.channelId),
    privateSources: context.consumedSources?.privateConversationSources() ?? [],
  } : null
  const config: Record<string, unknown> = {
    ...parsed.config,
    ...(messageDisclosure ? { scheduledMessage: messageDisclosure }
      : { [TASK_DISCLOSURE_CONFIG_KEY]: captureScheduledTaskDisclosure(context.consumedSources) }),
    prompt: instructions,
    createdViaTool: true,
    ...(userId
      ? {
          createdByUserId: userId,
          launchOrigin: {
            organizationId: context.actorContext.tenant.organizationId,
            ...(context.actorContext.tenant.projectId
              ? { projectId: context.actorContext.tenant.projectId }
              : {}),
            teamId: launchTeamId!,
            // The creator's UOA team, captured while this conversation's
            // session exists. A fire has none, and a signing deployment needs
            // it to sign the Ledger call — see the schema comment on
            // ScheduledTriggerLaunchOrigin.
            ...(context.actorContext.actionContext.uoaIdentity
              ? { uoaIdentity: context.actorContext.actionContext.uoaIdentity }
              : {}),
            userId,
          },
        }
      : {}),
  }

  const nextRunAt = computeInitialScheduleRunAt({
    config,
    now: new Date(),
    type: parsed.type,
  })
  if (!nextRunAt) {
    throw new Error('The schedule was invalid (check the cron expression or interval).')
  }

  const saved = approvedByLiveCreator(context, userId)
    ? stampCarriedAuthority(config, userId, { targetChannelId: target.channelId, targetThreadId: target.threadId })
    : config
  const trigger = await context.prisma.agentTrigger.create({
    data: {
      agentId: context.agentId,
      config: saved as Prisma.InputJsonValue,
      enabled: true,
      name,
      nextRunAt,
      status: 'active',
      targetChannelId: target.channelId,
      targetThreadId: target.threadId,
      type: parsed.type,
    },
    select: { id: true },
  })

  return {
    inputSummary: name ?? instructions.slice(0, 80),
    outputPreview:
      `Scheduled task ${name ? `"${name}" ` : ''}created (id ${trigger.id}). ` +
      `Runs ${parsed.describe}, reporting into ${target.label}. ` +
      `Next run: ${nextRunAt.toISOString()}.`,
    toolName: scheduledMessage ? 'schedule_message' : 'schedule_task',
  }
}

type ScheduleFilter = {
  agentId: string
  type: { in: AgentTriggerType[] }
  AND: Prisma.AgentTriggerWhereInput[]
}

/** Where a run's tool calls look for schedules: its agent, its team, and a dashboard's own conversation. */
type ScheduleScope = Pick<BuiltinToolRuntimeContext, 'actorContext' | 'agentId'> & {
  channel: { id: string; organizationId: string; dashboardId?: string | null; owningTeamId?: string | null }
}

const buildOwnedScheduleWhere = (
  context: ScheduleScope,
  userId: string | null,
): ScheduleFilter => ({
  agentId: context.agentId,
  type: { in: ['scheduled', 'interval'] },
  AND: [
    { config: { path: ['createdViaTool'], equals: true } },
    { targetChannel: {
      organizationId: context.channel.organizationId, ...channelInTeamWhere(resolveRunTeamId(context), userId),
    } },
    ...(context.channel.dashboardId ? [{ targetChannelId: context.channel.id }] : []),
    ...(userId
      ? [{ config: { path: ['createdByUserId'], equals: userId } }]
      : ['createdByUserId', 'launchOrigin', 'authorizerOrigin'].map(key => ({
        config: { path: [key], equals: Prisma.AnyNull },
      }))),
  ],
})

/** The schedules a person holds with this agent that can still fire; a one-off that has run is not one. */
export const countActiveOwnedSchedules = async (
  prisma: Pick<PrismaClient, 'agentTrigger'>, context: ScheduleScope, userId: string | null,
): Promise<number> => {
  const owned = buildOwnedScheduleWhere(context, userId)
  return prisma.agentTrigger.count({ where: { ...owned, enabled: true, AND: [...owned.AND, liveTriggerWhere] } })
}

const scheduleBelongsToCaller = (config: unknown, userId: string | null): boolean => {
  const record = asRecord(config)
  if (record['createdViaTool'] !== true) return false
  return userId ? record['createdByUserId'] === userId
    : record['createdByUserId'] == null && record['launchOrigin'] == null && record['authorizerOrigin'] == null
}

const describeStoredSchedule = (config: unknown): string => {
  const record = asRecord(config)
  if (record['mode'] === 'once' && typeof record['at'] === 'string') {
    return `once at ${record['at']}`
  }
  if (typeof record['cron'] === 'string') {
    const timezone =
      typeof record['timezone'] === 'string' ? ` (${record['timezone']})` : ''
    return `cron "${record['cron']}"${timezone}`
  }
  if (typeof record['interval_minutes'] === 'number') {
    return `every ${record['interval_minutes']} minute(s)`
  }
  return 'custom schedule'
}

// "What are you watching?" reaches this always-loaded list first; watches live in
// list_watches (docs/standards/arrival-watches.md).
const watchesPointer = (context: BuiltinToolRuntimeContext): string =>
  context.resolvedBuiltinToolIds?.has('list_watches')
    ? '\nArrival watches ("tell me when it arrives") are not scheduled tasks: list_watches lists them.' : ''

export const runListScheduledTasksTool = async (
  context: BuiltinToolRuntimeContext,
  input: { id?: unknown } = {},
): Promise<ToolExecutionResult> => {
  const userId = resolveEffectiveUserId(context)
  const id = input.id === undefined ? undefined : requireString(input.id, 'id')
  const allTriggers = await context.prisma.agentTrigger.findMany({
    where: { ...buildOwnedScheduleWhere(context, userId), ...(id ? { id } : {}) },
    orderBy: [{ enabled: 'desc' }, { nextRunAt: 'asc' }],
    take: 50,
    select: {
      id: true,
      name: true,
      config: true,
      enabled: true,
      status: true,
      type: true,
      nextRunAt: true,
      targetThreadId: true,
      targetChannel: { select: { label: true } },
    },
  })
  const triggers = allTriggers.filter((t) => scheduleBelongsToCaller(t.config, userId))

  if (triggers.length === 0) {
    return {
      inputSummary: 'list',
      outputPreview: `You have no scheduled tasks.${watchesPointer(context)}`,
      toolName: 'list_scheduled_tasks',
    }
  }

  const lines = triggers.map((trigger) => {
    admitScheduledTaskDisclosure(context.consumedSources, readScheduledTaskDisclosure(trigger.config))
    const record = asRecord(trigger.config)
    const label = trigger.name
    const prompt = typeof record['prompt'] === 'string' ? record['prompt'] : ''
    const channel = trigger.targetChannel?.label ? `#${trigger.targetChannel.label}` : 'a DM'
    // The one shared rule, so the agent says what the Schedule tab shows.
    const state = isDoneOneOffSchedule(trigger) ? 'done' : trigger.enabled ? 'active' : 'cancelled'
    const next = trigger.nextRunAt ? trigger.nextRunAt.toISOString() : 'n/a'
    return (
      `- [${trigger.id}] ${label ? `${label}: ` : ''}${id ? prompt : prompt.slice(0, 80)} — ` +
      `${describeStoredSchedule(trigger.config)} → ${channel} (thread ${trigger.targetThreadId ?? 'General'}; ` +
      `${state}, next ${next})`
    )
  })

  return {
    inputSummary: 'list',
    outputPreview: `Your scheduled tasks:\n${lines.join('\n')}${watchesPointer(context)}`,
    toolName: 'list_scheduled_tasks',
  }
}

/** Amend the durable task in place; an immediate answer never changes its next prompt. */
const amendScheduledTask = async (
  context: BuiltinToolRuntimeContext,
  input: { id?: unknown; name?: unknown; schedule?: unknown; target?: unknown },
  instructions: string,
): Promise<ToolExecutionResult> => {
  const id = requireString(input.id, 'id')
  if (input.target !== undefined) throw new Error('An amendment keeps its destination; omit target.')
  const userId = resolveEffectiveUserId(context)
  const owned = buildOwnedScheduleWhere(context, userId)
  const trigger = await context.prisma.agentTrigger.findFirst({
    where: { ...owned, id, enabled: true, status: 'active' },
  })
  if (!trigger || !scheduleBelongsToCaller(trigger.config, userId)) {
    throw new Error(`No active scheduled task found matching id "${id}".`)
  }
  // New instructions are saved with the task's original destination, so they are held to the same room rule.
  if (!asRecord(trigger.config)['scheduledMessage']) {
    assertPrivateScheduleStaysHome(context, trigger.targetChannelId)
  }
  const config = { ...asRecord(trigger.config) }
  const timingKeys = ['mode', 'at', 'cron', 'timezone', 'interval_minutes']
  const requested = input.schedule === undefined ? null : parseSchedule(input.schedule)
  const parsed = requested && (trigger.type !== requested.type
    || timingKeys.some(key => config[key] !== requested.config[key])) ? requested : null
  if (parsed) {
    for (const key of timingKeys) delete config[key]
    Object.assign(config, parsed.config)
  }
  config['prompt'] = instructions
  if (config['scheduledMessage']) {
    throw new Error('A saved message cannot be amended as a task. Cancel it and use schedule_message again.')
  }
  config[TASK_DISCLOSURE_CONFIG_KEY] = captureScheduledTaskDisclosure(context.consumedSources,
    readScheduledTaskDisclosure(trigger.config))
  // Anybody else's amendment leaves the creator's approval of the old instructions, which then no longer holds.
  const saved = approvedByLiveCreator(context, userId) ? stampCarriedAuthority(config, userId,
    { targetChannelId: trigger.targetChannelId, targetThreadId: trigger.targetThreadId }) : config
  const nextRunAt = parsed
    ? computeInitialScheduleRunAt({ config, now: new Date(), type: parsed.type })
    : trigger.nextRunAt
  if (parsed && !nextRunAt) throw new Error('The schedule was invalid (check the cron expression or interval).')
  if (!nextRunAt) throw new Error('This task has no next run. Supply a future schedule to run it again.')
  const name = input.name === undefined ? trigger.name : requireString(input.name, 'name')
  // Compare the configuration read above so a concurrent amendment cannot be
  // overwritten. A scheduler claim also fences amendments: its finalization
  // otherwise could overwrite the new cadence using its earlier snapshot.
  const updated = await context.prisma.agentTrigger.updateMany({
    where: { ...owned, id, enabled: true, status: 'active', schedulerClaimId: null,
      updatedAt: trigger.updatedAt, AND: [...owned.AND, { config: { equals: trigger.config ?? Prisma.JsonNull } }] },
    data: { config: saved as Prisma.InputJsonValue, ...(input.name === undefined ? {} : { name }),
      ...(parsed ? { nextRunAt, type: parsed.type } : {}) },
  })
  if (updated.count !== 1) {
    throw new Error('The scheduled task changed, was cancelled or is being dispatched. Read it again before amending it.')
  }
  return {
    inputSummary: name ?? instructions.slice(0, 80),
    outputPreview: `Updated scheduled task ${id}${name ? ` ("${name}")` : ''}. `
      + `Saved instructions: ${instructions}\nRuns ${describeStoredSchedule(config)}. `
      + 'Destination and authorizer unchanged. '
      + (parsed ? `Next run: ${nextRunAt!.toISOString()}.` : 'Existing next run time preserved.'),
    toolName: 'schedule_task',
  }
}

export const runCancelScheduledTaskTool = async (
  context: BuiltinToolRuntimeContext,
  input: { id?: unknown; name?: unknown },
): Promise<ToolExecutionResult> => {
  const id = typeof input.id === 'string' && input.id.trim().length > 0 ? input.id.trim() : null
  const name =
    typeof input.name === 'string' && input.name.trim().length > 0 ? input.name.trim() : null
  if (!id && !name) {
    throw new Error('cancel_scheduled_task requires either "id" or "name".')
  }

  const userId = resolveEffectiveUserId(context)
  const base = buildOwnedScheduleWhere(context, userId)
  const trigger = await context.prisma.agentTrigger.findFirst({
    where: {
      ...base,
      AND: [
        ...base.AND,
        id ? { id } : { name: { equals: name as string, mode: 'insensitive' } },
      ],
    },
    select: { id: true, name: true, enabled: true, config: true, updatedAt: true },
  })

  if (!trigger || !scheduleBelongsToCaller(trigger.config, userId)) {
    throw new Error(
      `No scheduled task found matching ${id ? `id "${id}"` : `name "${name}"`}.`,
    )
  }

  if (!trigger.enabled) {
    return {
      inputSummary: id ?? name ?? '',
      outputPreview: `Scheduled task ${trigger.id} is already cancelled.`,
      toolName: 'cancel_scheduled_task',
    }
  }

  const updated = await context.prisma.agentTrigger.updateMany({
    where: { ...base, id: trigger.id, enabled: true, updatedAt: trigger.updatedAt,
      AND: [...base.AND, { config: { equals: trigger.config ?? Prisma.JsonNull } }] },
    data: { enabled: false, status: 'paused' },
  })
  if (updated.count !== 1) throw new Error('The scheduled task changed. Read it again before cancelling it.')

  return {
    inputSummary: id ?? name ?? '',
    outputPreview: `Cancelled scheduled task ${trigger.id}${trigger.name ? ` ("${trigger.name}")` : ''}.`,
    toolName: 'cancel_scheduled_task',
  }
}
