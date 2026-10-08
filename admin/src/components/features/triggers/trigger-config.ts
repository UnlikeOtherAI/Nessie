import type {
  AgentRecord,
  AgentTriggerRecord,
  ChannelRecord,
  WorkflowInstallationRecord,
} from '../../../lib/api-client'
import {
  buildDocumentConfig,
  documentStateFromConfig,
  getDefaultDocumentState,
  type DocumentFormField,
  type DocumentTriggerFormState,
  type DocumentTriggerPrefill,
} from './document-trigger-form'
import {
  buildTicketConfig,
  getDefaultTicketState,
  isTicketTargetChannel,
  ticketStateFromConfig,
  type TicketFormField,
  type TicketTriggerFormState,
} from './ticket-trigger-form'
import {
  buildInternalEventConfig,
  getDefaultInternalEventState,
  internalEventStateFromConfig,
  type InternalEventFormState,
} from './internal-event-form'
import { triggerText } from '../../../lib/trigger-text'

export type TriggerTargetKind = 'agent' | 'workflow'
export type ScheduleMode = 'cron' | 'once'

export type TriggerFormState = {
  description: string
  enabled: boolean
  eventFilter: string
  eventNames: string
  intervalMinutes: string
  name: string
  nextRunAt: string
  /** When true, quiet recurring runs fold into one rolling status message. */
  rollingStatus: boolean
  scheduleMode: ScheduleMode
  /** Optional end of a recurring schedule; empty means "runs until paused". */
  until: string
  targetChannelId: string
  targetKind: TriggerTargetKind
  triggerType: AgentTriggerRecord['type']
  workflowInstallationId: string
  cron: string
  timezone: string
  agentId: string
  /**
   * The `ticket_changed` fields (`ticket-trigger-form.ts`). Optional because a
   * draft stored before the type existed has none; readers fall back to the
   * defaults.
   */
  ticket?: TicketTriggerFormState
  /** The `document_changed` fields (`document-trigger-form.ts`); optional for the same reason. */
  document?: DocumentTriggerFormState
  /** An `event` trigger's catalogue event and its settings (`internal-event-form.ts`); `open` for today's names. */
  internalEvent?: InternalEventFormState
}

export type SubmitPayload = {
  config?: Record<string, unknown>
  description?: string
  enabled: boolean
  name: string
  nextRunAt?: string
}

export type DefaultTarget =
  | {
      agentId: string
      targetChannelId?: string
      targetKind: 'agent'
      /**
       * A doorway that opens the editor on one type already: the board's column
       * menu opens it on a ticket trigger for that board and column, and the
       * Finder on a document trigger for that folder or page.
       */
      prefill?:
        | {
            name?: string
            ticket: { boardId: string; pickupColumnIds: string[] }
            triggerType: 'ticket_changed'
          }
        | {
            document: DocumentTriggerPrefill
            name?: string
            triggerType: 'document_changed'
          }
    }
  | {
      targetKind: 'workflow'
      workflowInstallationId: string
    }

/** The types only an agent can hold: each wakes an agent in a project channel. */
export const AGENT_ONLY_TRIGGER_TYPES: readonly AgentTriggerRecord['type'][] = ['ticket_changed', 'document_changed']

/**
 * Who a new trigger wakes when that is not the person's to choose: the agent
 * or workflow the editor was opened from, or just the kind, when only one
 * kind of target exists.
 */
export type TriggerTargetPin = {
  agentId?: string
  targetKind: TriggerTargetKind
  workflowInstallationId?: string
}

/**
 * The form with its pinned target applied. A draft stored under the same key
 * before the pin held can name another target, and a workflow cannot hold an
 * agent-only type; the same form comes back when nothing changes, so an
 * effect keyed on it stays quiet.
 */
export const pinTriggerTarget = (form: TriggerFormState, pin?: TriggerTargetPin): TriggerFormState => {
  if (!pin) return form
  const agentId = pin.agentId ?? form.agentId
  const workflowInstallationId = pin.workflowInstallationId ?? form.workflowInstallationId
  const triggerType = pin.targetKind === 'workflow' && AGENT_ONLY_TRIGGER_TYPES.includes(form.triggerType)
    ? 'manual'
    : form.triggerType
  if (
    form.targetKind === pin.targetKind
    && form.agentId === agentId
    && form.workflowInstallationId === workflowInstallationId
    && form.triggerType === triggerType
  ) return form
  return { ...form, agentId, targetKind: pin.targetKind, triggerType, workflowInstallationId }
}

/**
 * The channels a trigger of this type may target for this agent: every one it
 * is bound to, or for a ticket or document trigger — and a catalogue event
 * that opens its threads in a project channel (`projectWork`) — only its live,
 * ordinary, public project ones: every reader of the ticket, document or
 * subject has to be able to open the thread it is worked in. The server
 * refuses anything else, and the field says why.
 */
export const triggerTargetChannels = (
  channels: readonly ChannelRecord[],
  agent: Pick<AgentRecord, 'channelIds'> & Partial<Pick<AgentRecord, 'visibility'>> | undefined,
  type: AgentTriggerRecord['type'],
  options: { projectWork?: boolean } = {},
): ChannelRecord[] => {
  const bound = new Set(agent?.channelIds ?? [])
  if (type === 'ticket_changed' && agent?.visibility === 'private') {
    return channels.filter(channel => bound.has(channel.id) && channel.type === 'dm'
      && channel.visibility === 'private' && channel.isGroupDm !== true)
  }
  const projectWork = type === 'ticket_changed' || type === 'document_changed' || options.projectWork === true
  return channels.filter((channel) => bound.has(channel.id) && (!projectWork || isTicketTargetChannel(channel)))
}

export const getLocalTimezone = (): string =>
  Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'

const padNumber = (value: number): string => value.toString().padStart(2, '0')

export const toDatetimeLocalValue = (value?: string): string => {
  if (!value) return ''

  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) {
    return ''
  }

  return [
    parsed.getFullYear(),
    padNumber(parsed.getMonth() + 1),
    padNumber(parsed.getDate()),
  ].join('-') +
    `T${padNumber(parsed.getHours())}:${padNumber(parsed.getMinutes())}`
}

const toIsoString = (value: string): string | undefined => {
  if (!value) return undefined

  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString()
}

const toEventNamesValue = (config: Record<string, unknown>): string => {
  if (!Array.isArray(config.events)) {
    return ''
  }

  return config.events
    .filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
    .join('\n')
}

const toEventFilterValue = (config: Record<string, unknown>): string => {
  if (!config.filter || typeof config.filter !== 'object' || Array.isArray(config.filter)) {
    return ''
  }

  return JSON.stringify(config.filter, null, 2)
}

export const getDefaultCreateState = (
  agents: AgentRecord[],
  channels: ChannelRecord[],
  workflowInstallations: WorkflowInstallationRecord[],
  defaultTarget?: DefaultTarget,
): TriggerFormState => {
  const firstBoundAgent =
    agents.find((candidate) => candidate.channelIds.length > 0) ?? agents[0]
  const firstWorkflowInstallation = workflowInstallations[0]

  const defaultTargetKind: TriggerTargetKind =
    defaultTarget?.targetKind ??
    (firstWorkflowInstallation ? 'workflow' : 'agent')

  const agentId =
    defaultTarget?.targetKind === 'agent'
      ? defaultTarget.agentId
      : firstBoundAgent?.id ?? ''
  const workflowInstallationId =
    defaultTarget?.targetKind === 'workflow'
      ? defaultTarget.workflowInstallationId
      : firstWorkflowInstallation?.id ?? ''
  const boundChannelIds = new Set(
    agents.find((candidate) => candidate.id === agentId)?.channelIds ?? [],
  )
  const firstChannelId = channels.find((candidate) => boundChannelIds.has(candidate.id))?.id
  const prefill = defaultTarget?.targetKind === 'agent' ? defaultTarget.prefill : undefined

  return {
    name: prefill?.name ?? '',
    description: '',
    enabled: true,
    targetKind: defaultTargetKind,
    agentId,
    workflowInstallationId,
    targetChannelId:
      defaultTarget?.targetKind === 'agent'
        ? (defaultTarget.targetChannelId ?? firstChannelId ?? '')
        : firstChannelId ?? '',
    triggerType: prefill?.triggerType ?? 'manual',
    ticket: getDefaultTicketState(prefill?.triggerType === 'ticket_changed' ? prefill.ticket : undefined),
    document: getDefaultDocumentState(prefill?.triggerType === 'document_changed' ? prefill.document : undefined),
    internalEvent: getDefaultInternalEventState(),
    scheduleMode: 'once',
    nextRunAt: '',
    rollingStatus: false,
    cron: '',
    timezone: getLocalTimezone(),
    intervalMinutes: '60',
    until: '',
    eventNames: '',
    eventFilter: '',
  }
}

export const getEditState = (
  trigger: AgentTriggerRecord,
  channels: ChannelRecord[],
): TriggerFormState => {
  const config =
    trigger.config && typeof trigger.config === 'object' && !Array.isArray(trigger.config)
      ? trigger.config
      : {}
  const hasCron = typeof config.cron === 'string' && config.cron.trim().length > 0
  const boundChannelIds = new Set<string>(channels.map((candidate) => candidate.id))

  return {
    name: trigger.name ?? '',
    description: trigger.description ?? '',
    enabled: trigger.enabled,
    targetKind: trigger.agentId ? 'agent' : 'workflow',
    agentId: trigger.agentId ?? '',
    workflowInstallationId: trigger.workflowInstallationId ?? '',
    targetChannelId:
      trigger.targetChannelId && boundChannelIds.has(trigger.targetChannelId)
        ? trigger.targetChannelId
        : '',
    triggerType: trigger.type,
    scheduleMode: hasCron ? 'cron' : 'once',
    nextRunAt: toDatetimeLocalValue(trigger.nextRunAt),
    rollingStatus: config.rollingStatus === true,
    cron: typeof config.cron === 'string' ? config.cron : '',
    timezone: typeof config.timezone === 'string' ? config.timezone : getLocalTimezone(),
    intervalMinutes:
      typeof config.interval_minutes === 'number' ? `${config.interval_minutes}` : '60',
    until:
      typeof config.until === 'string' ? toDatetimeLocalValue(config.until) : '',
    eventNames: toEventNamesValue(config),
    eventFilter: toEventFilterValue(config),
    ticket: trigger.type === 'ticket_changed'
      ? { ...ticketStateFromConfig(config), projectId: trigger.scopeProjectId ?? undefined } : getDefaultTicketState(),
    document: trigger.type === 'document_changed' ? documentStateFromConfig(config) : getDefaultDocumentState(),
    internalEvent: trigger.type === 'event' ? internalEventStateFromConfig(config) : getDefaultInternalEventState(),
  }
}

/**
 * Label for the form's current type selection (unlike the record-based
 * `getTriggerTypeLabel` in trigger-presentation, this reflects the not-yet-
 * saved schedule mode).
 */
export const getFormTriggerTypeLabel = (input: {
  scheduleMode?: ScheduleMode
  type: AgentTriggerRecord['type']
}): string => {
  if (input.type === 'manual') return triggerText('typeLabels.manual')
  if (input.type === 'scheduled') {
    return input.scheduleMode === 'cron' ? 'Repeating schedule' : 'One-off schedule'
  }
  if (input.type === 'interval') return triggerText('typeLabels.interval')
  if (input.type === 'webhook') return triggerText('typeLabels.webhook')
  if (input.type === 'ticket_changed') return triggerText('typeLabels.ticketChanged')
  if (input.type === 'document_changed') return triggerText('typeLabels.documentChanged')
  return triggerText('typeLabels.event')
}

export type BuildSubmitResult =
  | { payload: SubmitPayload }
  | { error: string; field?: TicketFormField | DocumentFormField }

/**
 * Validate the form and produce the API submit payload. Returns either a
 * `payload` or an `error` message; callers surface the error via form state.
 */
export const buildSubmitPayload = (
  form: TriggerFormState,
  mode: 'create' | 'edit',
  trigger?: AgentTriggerRecord,
): BuildSubmitResult => {
  const name = form.name.trim()
  if (!name) {
    return { error: triggerText('errors.nameRequired') }
  }

  const description = form.description.trim()

  if (form.triggerType === 'manual') {
    return {
      payload: {
        name,
        description: description || undefined,
        enabled: form.enabled,
      },
    }
  }

  if (form.triggerType === 'scheduled') {
    if (mode === 'edit' && trigger?.type === 'scheduled') {
      if (form.scheduleMode === 'cron') {
        if (!form.cron.trim()) {
          return { error: 'Choose when it repeats, or set its timing under Advanced.' }
        }

        return {
          payload: {
            name,
            description: description || undefined,
            enabled: form.enabled,
            config: {
              cron: form.cron.trim(),
              timezone: form.timezone.trim() || getLocalTimezone(),
              rollingStatus: form.rollingStatus,
            },
          },
        }
      }

      const editNextRunAt = toIsoString(form.nextRunAt)
      if (!editNextRunAt) {
        return { error: triggerText('errors.oneOffTimeRequired') }
      }

      return {
        payload: {
          name,
          description: description || undefined,
          enabled: form.enabled,
          nextRunAt: editNextRunAt,
        },
      }
    }

    if (form.scheduleMode === 'cron') {
      if (!form.cron.trim()) {
        return { error: 'Choose when it repeats, or set its timing under Advanced.' }
      }

      return {
        payload: {
          name,
          description: description || undefined,
          enabled: form.enabled,
          config: {
            cron: form.cron.trim(),
            timezone: form.timezone.trim() || getLocalTimezone(),
            rollingStatus: form.rollingStatus,
          },
        },
      }
    }

    const nextRunAt = toIsoString(form.nextRunAt)
    if (!nextRunAt) {
      return { error: triggerText('errors.oneOffTimeRequired') }
    }

    return {
      payload: {
        name,
        description: description || undefined,
        enabled: form.enabled,
        nextRunAt,
      },
    }
  }

  if (form.triggerType === 'interval') {
    const intervalMinutes = Number.parseInt(form.intervalMinutes, 10)
    if (!Number.isFinite(intervalMinutes) || intervalMinutes <= 0) {
      return { error: triggerText('errors.intervalWholeMinutes') }
    }

    const nextRunAt = toIsoString(form.nextRunAt)

    return {
      payload: {
        name,
        description: description || undefined,
        enabled: form.enabled,
        config: {
          interval_minutes: intervalMinutes,
          rollingStatus: form.rollingStatus,
          ...(toIsoString(form.until) ? { until: toIsoString(form.until) } : {}),
        },
        nextRunAt,
      },
    }
  }

  if (form.triggerType === 'webhook') {
    return {
      payload: {
        name,
        description: description || undefined,
        enabled: form.enabled,
      },
    }
  }

  if (form.triggerType === 'ticket_changed') {
    const built = buildTicketConfig(form.ticket ?? getDefaultTicketState())
    if ('error' in built) return built
    return {
      payload: {
        name,
        description: description || undefined,
        enabled: form.enabled,
        config: built.config,
      },
    }
  }

  // Its own typed config, create or edit — never the event branch below, which
  // would overwrite it with an event list.
  if (form.triggerType === 'document_changed') {
    const built = buildDocumentConfig(form.document ?? getDefaultDocumentState(), mode)
    if ('error' in built) return built
    return {
      payload: {
        name,
        description: description || undefined,
        enabled: form.enabled,
        config: built.config,
      },
    }
  }

  // A catalogue event posts exactly its arm; the server checks every field of it.
  const internalEvent = form.internalEvent
  if (internalEvent && internalEvent.event !== 'open') {
    return {
      payload: {
        name,
        description: description || undefined,
        enabled: form.enabled,
        config: buildInternalEventConfig({ ...internalEvent, event: internalEvent.event }),
      },
    }
  }

  const events = form.eventNames
    .split('\n')
    .map((value) => value.trim())
    .filter(Boolean)
  if (events.length === 0) {
    return { error: 'Add at least one event name under Advanced.' }
  }

  let filter: Record<string, unknown> | undefined
  const trimmedFilter = form.eventFilter.trim()
  if (trimmedFilter) {
    try {
      const parsed = JSON.parse(trimmedFilter) as unknown
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { error: 'The event filter under Advanced must be a JSON object.' }
      }
      filter = parsed as Record<string, unknown>
    } catch {
      return { error: 'The event filter under Advanced must be valid JSON.' }
    }
  }

  return {
    payload: {
      name,
      description: description || undefined,
      enabled: form.enabled,
      config: {
        events,
        ...(filter ? { filter } : {}),
      },
    },
  }
}

export const fieldLabelClass =
  'text-xs font-semibold uppercase tracking-[0.16em] text-[color:var(--tx3)]'
