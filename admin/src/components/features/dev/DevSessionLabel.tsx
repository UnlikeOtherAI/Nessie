import { useTranslation } from 'react-i18next'
import { formatRelativeTime } from '../../../i18n/formatters'
import type { DevTask } from '../../../lib/dev-work'
import { sessionStatusSentence } from '../../../lib/status-sentences'
import { Icon } from '../../primitives/icons'

export const DEV_SESSION_ICONS = { claude: 'sparkles', codex: 'code', terminal: 'tools' } as const

const elapsed = (startedAt: string | null | undefined, locale: string, now: number): string | null => {
  if (!startedAt) return null
  const seconds = Math.floor((now - Date.parse(startedAt)) / 1_000)
  if (!Number.isFinite(seconds) || seconds < 0) return null
  const [value, unit] = seconds >= 86_400 ? [Math.floor(seconds / 86_400), 'day'] as const
    : seconds >= 3_600 ? [Math.floor(seconds / 3_600), 'hour'] as const
      : seconds >= 60 ? [Math.floor(seconds / 60), 'minute'] as const : [seconds, 'second'] as const
  return new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'short' }).format(value)
}

export const DevSessionLabel = ({ task, now, showIcon = false }: {
  task: DevTask; now: number; showIcon?: boolean
}) => {
  const { t, i18n } = useTranslation('dev')
  const { t: executor } = useTranslation('executors')
  const locale = i18n.resolvedLanguage ?? i18n.language
  const program = executor(`catalog.sources.${task.agent}`)
  const pending = task.stage === 'attention' ? task.pending : null
  const status = pending ? t(pending.answerable ? `row.pending.${pending.kind}` : 'row.waitingIn', { program })
    : sessionStatusSentence(task.status).label
  const duration = task.stage === 'running' ? elapsed(task.workingSince, locale, now) : null
  const since = formatRelativeTime(task.updatedAt, locale)
  const timing = duration ? t('row.elapsed', { duration }) : since ? t('row.updated', { time: since }) : null
  const number = task.pullRequest?.match(/^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/([1-9]\d*)$/u)?.[1]
  const git = number ? t('row.pullRequest', { number }) : task.branch
  return <span className="flex min-w-0 flex-col gap-y-0.5 py-1">
    <bdi className="truncate" title={task.title}>{task.title}</bdi>
    <span className="flex min-w-0 flex-wrap items-center gap-x-2 text-xs font-normal text-[color:var(--tx2)]">
      {showIcon && <Icon name={DEV_SESSION_ICONS[task.agent]} size="xs" />}
      <span>{program}</span><bdi className="truncate" title={task.computer}>{task.computer}</bdi>
    </span>
    <bdi className="truncate text-xs font-normal text-[color:var(--tx2)]" title={task.root}>{task.root}</bdi>
    <span className="flex flex-wrap gap-x-2 text-xs font-normal text-[color:var(--tx2)]">
      <span className={pending ? 'font-semibold text-[color:var(--warning-text)]' : undefined}>{status}</span>
      {timing && <span>{timing}</span>}
    </span>
    {git && <bdi className="truncate text-xs font-normal text-[color:var(--tx2)]" title={git}>{git}</bdi>}
  </span>
}
