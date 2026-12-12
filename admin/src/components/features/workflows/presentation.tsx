import i18n from '../../../i18n/i18n'
import { WORKFLOW_SERVICE_AGENT_STEP_REASON } from '@nessie/schemas'
import type {
  WorkflowInstallationRecord,
  WorkflowRunRecord,
  WorkflowStepRunRecord,
  WorkflowTemplateRecord,
} from '../../../lib/api-client'
import type { PillTone } from '../../primitives/Pill'

export const workflowReasonText = (
  reason: string | null | undefined,
  translate: (key: 'serviceAgentStepReason') => string,
) => reason === WORKFLOW_SERVICE_AGENT_STEP_REASON ? translate('serviceAgentStepReason') : reason

export const formatTimestamp = (value?: string | null) =>
  value ? new Date(value).toLocaleString(i18n.resolvedLanguage ?? 'en-GB') : '—'

export const formatRelativeTime = (value: string | null | undefined): string | null => {
  if (!value) return null
  const delta = new Date(value).getTime() - Date.now()
  if (!Number.isFinite(delta)) return null
  const minutes = Math.round(delta / 60_000)
  const hours = Math.round(delta / 3_600_000)
  const days = Math.round(delta / 86_400_000)
  const [amount, unit] = Math.abs(minutes) < 60
    ? [minutes, 'minute']
    : Math.abs(hours) < 48
      ? [hours, 'hour']
      : [days, 'day']
  return new Intl.RelativeTimeFormat(i18n.resolvedLanguage ?? 'en-GB', { numeric: 'auto' })
    .format(amount, unit as Intl.RelativeTimeFormatUnit)
}

export const formatDuration = (
  start?: string | null,
  end?: string | null,
): string | undefined => {
  if (!start || !end) return undefined

  const ms = new Date(end).getTime() - new Date(start).getTime()
  if (!Number.isFinite(ms) || ms < 0) return undefined
  if (ms < 1000) return i18n.t('duration.milliseconds', { ns: 'workflows', count: ms })
  if (ms < 60_000) return i18n.t('duration.seconds', { ns: 'workflows', count: Math.round(ms / 100) / 10 })
  return i18n.t('duration.minutes', { ns: 'workflows', count: Math.round(ms / 60_000) })
}

/**
 * One status→{tone, dot-colour} mapping, built once from `Pill`'s own tone
 * system, rather than a second `Record<Status, string>` beside every tone
 * getter below. `getRunTone`/`getInstallationTone`/`getStepTone` stay the
 * single source of what a status *means*; a dot is just that tone rendered
 * small, in a list row dense enough that a full `Pill` would not fit.
 */
const TONE_DOT_COLOR: Record<PillTone, string> = {
  accent: 'var(--thinking)',
  danger: 'var(--danger-text)',
  info: 'var(--info-text)',
  muted: 'var(--tx3)',
  outline: 'var(--tx2)',
  success: 'var(--success-text)',
  warning: 'var(--warning-text)',
}

export const getStepTone = (status: WorkflowStepRunRecord['status']): PillTone => {
  switch (status) {
    case 'running':
      return 'success'
    case 'pending':
      return 'warning'
    case 'completed':
      return 'info'
    case 'failed':
      return 'danger'
    case 'blocked':
      return 'warning'
    default:
      return 'muted'
  }
}

/** Status as a colour token for compact list dots. */
export const getRunStatusColor = (status: WorkflowRunRecord['status']): string =>
  TONE_DOT_COLOR[getRunTone(status)]

export const getStepStatusColor = (status: WorkflowStepRunRecord['status']): string =>
  TONE_DOT_COLOR[getStepTone(status)]

const formatJsonValue = (value: unknown) => {
  if (value === undefined) {
    return 'undefined'
  }

  if (typeof value === 'string') {
    return value
  }

  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}

export const JsonBlock = ({
  label,
  value,
}: {
  label: string
  value: unknown
}) => (
  <div className="rounded-xl border border-[color:var(--sep)] bg-[var(--scrim-weak)] p-3">
    <div className="text-[11px] uppercase tracking-[0.16em] text-[color:var(--tx3)]">
      {label}
    </div>
    <pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap break-words text-xs leading-5 text-[var(--tx)]">
      {formatJsonValue(value)}
    </pre>
  </div>
)

export const getWorkflowTemplateLabel = (
  template: WorkflowTemplateRecord | undefined,
  installation: WorkflowInstallationRecord,
) => template?.name ?? installation.workflowTemplateId.slice(0, 8)

export const getInstallationTone = (
  status: WorkflowInstallationRecord['status'],
) => {
  switch (status) {
    case 'active':
      return 'success' as const
    case 'paused':
      return 'warning' as const
    case 'disabled':
      return 'danger' as const
    case 'draft':
      return 'muted' as const
    default:
      return 'muted' as const
  }
}

export const getRunTone = (status: WorkflowRunRecord['status']) => {
  switch (status) {
    case 'running':
      return 'success' as const
    case 'pending':
      return 'warning' as const
    case 'completed':
      return 'accent' as const
    case 'failed':
      return 'danger' as const
    case 'cancelled':
      return 'muted' as const
    default:
      return 'muted' as const
  }
}

export const isActiveRun = (status: WorkflowRunRecord['status']): boolean =>
  status === 'pending' || status === 'running'

export const isTerminalRun = (status: WorkflowRunRecord['status']): boolean =>
  status === 'cancelled' || status === 'completed' || status === 'failed'


export const getWorkflowStatusLabel = (kind: 'runStatus' | 'stepStatus' | 'installationStatus', status: string): string =>
  i18n.t(`${kind}.${status}`, { ns: 'workflows', defaultValue: status })
