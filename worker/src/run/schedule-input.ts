import type { AgentTriggerType, TriggerConversationChoice } from '@nessie/schemas'
import { z } from 'zod'

const taskId = z.string().trim().uuid()

/** A chat reference such as #d39d9a cannot identify a stored task. */
export const scheduledTaskId = (raw: unknown): string => {
  const result = taskId.safeParse(raw)
  if (!result.success) {
    throw new Error('Use the task UUID from list_scheduled_tasks. A message reference is not a task ID.')
  }
  return result.data.toLowerCase()
}

export const cancellationTarget = (input: { id?: unknown; name?: unknown }) => {
  // Never retry by name when the caller supplied a malformed ID.
  if (input.id !== undefined) return { id: scheduledTaskId(input.id) } as const
  const name = typeof input.name === 'string' ? input.name.trim() : ''
  if (!name) throw new Error('cancel_scheduled_task requires either "id" or "name".')
  return { name } as const
}

/**
 * The schedule tools' input, parsed: the friendly schedule object as an
 * AgentTrigger type and config, and where it reports in an agent DM. Throws on
 * malformed input so wrapTool surfaces a clear message.
 */

export type ParsedSchedule = {
  config: Record<string, unknown>
  describe: string
  type: AgentTriggerType
}

export const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

export const requireString = (value: unknown, field: string): string => {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`schedule_task requires a non-empty "${field}".`)
  }
  return value.trim()
}

/**
 * Translate the tool's friendly schedule object into an AgentTrigger type +
 * config. Throws on malformed input so wrapTool surfaces a clear message.
 */
export const parseSchedule = (raw: unknown, now = new Date()): ParsedSchedule => {
  const schedule = asRecord(raw)
  const kind = schedule['kind']

  if (kind === 'once') {
    const at = requireString(schedule['at'], 'schedule.at')
    const parsed = new Date(at)
    if (Number.isNaN(parsed.getTime())) {
      throw new Error('schedule.at must be a valid ISO 8601 date-time.')
    }
    if (parsed.getTime() <= now.getTime()) {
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

/**
 * Where a new schedule reports in an agent DM (docs/plans/2026-12-17-agent-conversation-organisation.md → Doors):
 * the model's choice, else a recurring or interval schedule gets a conversation
 * of its own and a one-off comes back here.
 */
export const parseScheduleConversation = (raw: unknown, parsed: ParsedSchedule): TriggerConversationChoice => {
  if (raw === undefined) return parsed.config['mode'] === 'once' ? 'here' : 'own'
  if (raw === 'own' || raw === 'here') return raw
  throw new Error('conversation must be "own" or "here".')
}
