import { randomUUID } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import {
  computeNextCronRunAt,
  parseIntervalMinutes,
  parseScheduleUntil,
} from '@nessie/runtime'
import {
  arrivalWatchState,
  parseAgentId,
  parseChannelId,
  parseThreadId,
  readArrivalWatch,
  ScheduledTriggerFailureSchema,
  type AgentTriggerRecord,
  type AgentTriggerType,
} from '@nessie/schemas'

import { ensureDefaultThread } from './channel-records.js'
import { isDoneOneOffSchedule } from './trigger-done.js'
import { triggerVisibilityOf } from './trigger-visibility.js'
import { triggerReportThreadId } from './agent-trigger-route.js'

// Trigger internals every writer needs: the record mapper, the webhook-key
// invariant, schedule arming, and target resolution. Shared with the worker so
// the personal assistant's `agent_trigger_create` arms a schedule exactly as
// the Triggers page does. Delivery/dispatch helpers stay in the API, which is
// where deliveries are created.

export const SCHEDULER_TRIGGER_TYPES: AgentTriggerType[] = ['scheduled', 'interval']

export const toTimestamp = (value: Date | null | undefined): string | undefined =>
  value ? value.toISOString() : undefined

export const isJsonRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export const generateWebhookApiKey = (): string =>
  `ntk_${randomUUID().replace(/-/g, '')}`

export const extractWebhookApiKey = (value: unknown): string | undefined => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return undefined
  }

  const apiKey = (value as Record<string, unknown>)['apiKey']
  return typeof apiKey === 'string' && apiKey.trim().length > 0 ? apiKey : undefined
}

/**
 * A webhook's stored config. Keeps an intake key the server already wrote and
 * drops a blank one. It does not mint a key: `issueWebhookSecret` does, and
 * that response is the only place the secret is returned.
 */
export const ensureWebhookConfig = (value: unknown): Record<string, unknown> => {
  const config = isJsonRecord(value) ? { ...value } : {}
  const apiKey = extractWebhookApiKey(config)
  if (!apiKey) {
    delete config.apiKey
    return config
  }
  return { ...config, apiKey }
}

const redactTriggerConfig = (value: unknown): Record<string, unknown> => {
  const config =
    value && typeof value === 'object' && !Array.isArray(value)
      ? { ...(value as Record<string, unknown>) }
      : {}

  if ('secret' in config) {
    config['secret'] = '[redacted]'
  }
  if ('apiKey' in config) {
    config['apiKey'] = '[redacted]'
  }

  // Server-owned provenance never leaves the server. `launchOrigin` carries the
  // creator's UOA subject, their external organisation and team ids, and
  // their credential epoch — internal identity metadata that no client reads and
  // that has no business in an API response. Callers cannot write these keys
  // (`stripServerOwnedTriggerConfig`); this is the matching read-side rule.
  for (const key of ['authorUserId', 'createdByUserId', 'createdViaTool', 'installedByUserId',
    'launchOrigin', 'authorizerOrigin', 'visibilityRevision', 'boardResearchAuthorization', 'scheduleRequestKey']) {
    delete config[key]
  }

  return config
}

/**
 * Who is being handed this record.
 *
 * The webhook intake key is a bearer credential. It is never placed on the
 * record. `POST /api/v1/workflows/triggers/:id/webhook-secret` returns a new one once.
 */
export type TriggerRecordAudience = Record<string, never>

const optionalThreadId = (threadId: string | null) => threadId ? parseThreadId(threadId) : undefined

/**
 * A watch has arrived once the expiry sweep ends it on an arrival a wake acted
 * on (`watch.arrivedAt`); it ends at `until` or when it is stopped. Pausing
 * leaves it watching: `status` says it is paused
 * (docs/standards/arrival-watches.md).
 */
const watchStateOf = (trigger: { config: unknown }): Pick<AgentTriggerRecord, 'watchState'> => {
  const watch = readArrivalWatch(trigger.config)
  return watch ? { watchState: arrivalWatchState({ watch }) } : {}
}

export const mapTriggerRecord = (
  trigger: {
    // Callers select the agent columns they need; the name is read when present.
    // `id` is listed so a caller that selects only other columns still matches
    // (an all-optional type rejects an object that shares no property with it).
    agent?: { id?: string; name?: string | null } | null
    agentId: string | null
    config: unknown
    createdAt: Date
    description: string | null
    enabled: boolean
    id: string
    lastFiredAt: Date | null
    name: string | null
    nextRunAt: Date | null
    retiredAt?: Date | null
    healthDetail?: string | null
    healthReason?: string | null
    consecutiveFailures?: number
    lastScheduledFailure?: string | null
    signingSecret?: string | null
    status: 'active' | 'paused' | 'error' | 'needs_reauthorization'
    targetChannelId: string | null
    targetThreadId: string | null
    /** Required, so a reader that forgot to select it fails to compile rather than naming the target. */
    reportThreadId: string | null
    scopeProjectId?: string | null
    type: AgentTriggerType
    updatedAt: Date
    workflowInstallationId: string | null
  },
  _audience: TriggerRecordAudience = {},
): AgentTriggerRecord => ({
  id: trigger.id,
  agentId: trigger.agentId ? parseAgentId(trigger.agentId) : undefined,
  ...(trigger.agent?.name ? { agentName: trigger.agent.name } : {}),
  workflowInstallationId: trigger.workflowInstallationId ?? undefined,
  type: trigger.type,
  status: trigger.status,
  // Whose it is, said once for every surface (`trigger-visibility.ts`).
  visibility: triggerVisibilityOf(trigger),
  enabled: trigger.enabled,
  ...(trigger.retiredAt ? { retiredAt: trigger.retiredAt.toISOString() } : {}),
  name: trigger.name ?? undefined,
  description: trigger.description ?? undefined,
  config: redactTriggerConfig(trigger.config),
  ...(trigger.healthReason ? { healthReason: trigger.healthReason } : {}),
  ...(trigger.healthDetail ? { healthDetail: trigger.healthDetail } : {}),
  ...(SCHEDULER_TRIGGER_TYPES.includes(trigger.type) ? { scheduledFailures: {
    count: trigger.consecutiveFailures ?? 0,
    paused: trigger.healthReason === 'consecutive_failures',
    lastError: ScheduledTriggerFailureSchema.safeParse(trigger.lastScheduledFailure).data ?? null,
  } } : {}),
  ...(trigger.type === 'webhook' && extractWebhookApiKey(trigger.config)
    ? { hasWebhookApiKey: true }
    : {}),
  ...(trigger.type === 'webhook' && trigger.signingSecret ? { hasWebhookSigningSecret: true } : {}),
  scopeProjectId: trigger.scopeProjectId ?? undefined,
  targetChannelId: trigger.targetChannelId ? parseChannelId(trigger.targetChannelId) : undefined,
  // Where it reports, for every reader (D1): the target stays the approved address in the database only.
  targetThreadId: optionalThreadId(triggerReportThreadId(trigger)),
  lastFiredAt: toTimestamp(trigger.lastFiredAt),
  nextRunAt: toTimestamp(trigger.nextRunAt),
  // Every surface reads the record, so this is where a done one-off is said once.
  ...(isDoneOneOffSchedule(trigger) ? { done: true } : {}),
  ...watchStateOf(trigger),
  createdAt: trigger.createdAt.toISOString(),
  updatedAt: trigger.updatedAt.toISOString(),
})

/** Owner-administered trigger reads. They do not include the intake secret. */
export const TRIGGER_ADMIN_AUDIENCE: TriggerRecordAudience = {}

export const normalizeNextRunAt = (input: {
  config?: Record<string, unknown>
  nextRunAt?: string
  type: AgentTriggerType
}): Date | undefined | null => {
  if (!SCHEDULER_TRIGGER_TYPES.includes(input.type)) {
    return input.nextRunAt ? new Date(input.nextRunAt) : undefined
  }

  // A recurring schedule may carry an end (`config.until`). This is the arming
  // path for API- and admin-created triggers — the worker's own
  // `computeInitialScheduleRunAt` does not run here — so the same guard has to
  // live on both, or a schedule submitted with an end already in the past arms
  // anyway and fires once before the scheduler notices.
  const withinEnd = (next: Date | null): Date | null => {
    if (!next) return null
    const until = parseScheduleUntil(input.config)
    return until && next.getTime() > until.getTime() ? null : next
  }

  if (input.type === 'scheduled') {
    if (input.nextRunAt) {
      return withinEnd(new Date(input.nextRunAt))
    }

    return withinEnd(computeNextCronRunAt({
      config: input.config,
      currentDate: new Date(),
    }))
  }

  const intervalMinutes = parseIntervalMinutes(input.config)
  if (!intervalMinutes) {
    return null
  }

  return withinEnd(
    input.nextRunAt
      ? new Date(input.nextRunAt)
      : new Date(Date.now() + intervalMinutes * 60_000),
  )
}

export const resolveExecutionTarget = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  agentId: string,
  input: {
    targetChannelId?: string | null
    targetThreadId?: string | null
  },
): Promise<{ channelId: string; threadId: string } | null> => {
  const targetThreadId = input.targetThreadId ?? undefined
  const targetChannelId = input.targetChannelId ?? undefined

  if (!targetThreadId && !targetChannelId) {
    return null
  }

  if (targetThreadId) {
    const thread = await prisma.thread.findUnique({
      where: { id: targetThreadId },
      select: {
        channelId: true,
      },
    })
    if (!thread) {
      return null
    }

    if (targetChannelId && thread.channelId !== targetChannelId) {
      return null
    }

    const binding = await prisma.agentBinding.findFirst({
      where: {
        agentId,
        channelId: thread.channelId,
      },
      select: { id: true },
    })
    if (!binding) {
      return null
    }

    return {
      channelId: thread.channelId,
      threadId: targetThreadId,
    }
  }

  if (!targetChannelId) {
    return null
  }

  const binding = await prisma.agentBinding.findFirst({
    where: {
      agentId,
      channelId: targetChannelId,
    },
    select: { id: true },
  })
  if (!binding) {
    return null
  }

  return {
    channelId: targetChannelId,
    threadId: await ensureDefaultThread(prisma, targetChannelId),
  }
}
