import { useTranslation } from 'react-i18next'
import type { T3LocalProjectIcon, T3LocalProjectIconColor, T3LocalThreadStatus, T3ThreadGroup } from '@nessie/schemas'
import { formatT3RelativeTime, formatT3WorkingDuration, type T3DisplaySession } from '../../../lib/recent-t3-sessions'
import { formatLocalWake } from '../../../lib/local-datetime'
import { Icon } from '../../primitives/icons'
import { T3GroupMark, type T3OrganizeSubject } from './useT3ThreadOrganize'
import { isDesktopApp } from '../../../lib/desktop'
import { openExternalUrl } from '../../../lib/open-external-url'
import { MachineGlyph, ProjectBadge, PullRequestGlyph, T3ProviderIcon } from './T3ProviderIcons'

export type UnifiedSessionRow = {
  id: string
  title: string
  machine: string
  updatedAt: string
  activityAt?: string
  status: T3LocalThreadStatus
  workingStartedAt?: string | null
  projectMonogram?: string
  projectColor?: T3LocalProjectIconColor
  projectIcon?: T3LocalProjectIcon | null
  isScratch?: boolean
  provider?: string | null
  model?: string | null
  pullRequestCount?: number
  sourceLabel?: string
  slim?: boolean
  pinned?: boolean
  group?: T3ThreadGroup | null
  snoozedUntil?: string | null
  organizing?: boolean
  privateContent?: boolean
  organize?: T3OrganizeSubject
  onSelect: () => void
  href?: string
}

const STATUS_META: Partial<Record<T3LocalThreadStatus, { color: string; glyph: string }>> = {
  approval: { color: 'var(--warning-text)', glyph: 'shield' },
  input: { color: 'var(--thinking)', glyph: 'question' },
  action: { color: 'var(--thinking)', glyph: 'person' },
  request: { color: 'var(--warning-text)', glyph: 'person' },
  preparing: { color: 'var(--info-text)', glyph: 'spinner' },
  working: { color: 'var(--info-text)', glyph: 'spinner' },
  waiting: { color: 'var(--tx3)', glyph: 'dot' },
  failed: { color: 'var(--danger-text)', glyph: 'alert' },
  limited: { color: 'var(--warning-text)', glyph: 'alert' },
  done: { color: 'var(--success-text)', glyph: 'check' },
  woke: { color: 'var(--info-text)', glyph: 'alarm' },
}

const StatusGlyph = ({ glyph, color }: { glyph: string; color: string }) => {
  if (glyph === 'spinner') {
    return (
      <svg aria-hidden="true" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth="1.6" strokeDasharray="3 2.5" strokeLinecap="round" className="shrink-0">
        <circle cx="8" cy="8" r="5.5" />
      </svg>
    )
  }
  if (glyph === 'question') {
    return (
      <svg aria-hidden="true" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
        <rect x="2" y="2.5" width="12" height="10" rx="2" />
        <path d="M6.8 6.3a1.3 1.3 0 0 1 2.4.6c0 .9-1.2 1.2-1.2 2M8 10.7h.01" />
      </svg>
    )
  }
  if (glyph === 'check') {
    return (
      <svg aria-hidden="true" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
        <circle cx="8" cy="8" r="6" />
        <path d="m5.5 8.1 1.7 1.7 3.3-3.5" />
      </svg>
    )
  }
  if (glyph === 'shield' || glyph === 'alert') {
    return (
      <svg aria-hidden="true" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
        <circle cx="8" cy="8" r="6" />
        <path d="M8 5v3.5M8 11h.01" />
      </svg>
    )
  }
  return <span aria-hidden="true" className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: color }} />
}

/** Exact T3 mobile thread row layout: project badge, title, status/time, computer, PR badge, model icon. */
export const T3SessionRowContent = ({ row, now }: { row: UnifiedSessionRow; now: number }) => {
  const { t, i18n } = useTranslation('dev')
  const isWorking = row.status === 'working' || row.status === 'preparing' || row.status === 'waiting'
  const statusInfo = row.slim ? undefined : STATUS_META[row.status]
  const duration = row.status === 'working' ? formatT3WorkingDuration(row.workingStartedAt, now) : ''
  const relTime = row.snoozedUntil && Date.parse(row.snoozedUntil) > now
    ? t('t3Organize.until', { when: formatLocalWake(row.snoozedUntil, i18n.language, now) })
    : formatT3RelativeTime(row.activityAt ?? row.updatedAt, now)
  const pin = row.pinned ? <span className="inline-flex shrink-0 text-[color:var(--tx3)]">
    <Icon name="pin" size="xs" /><span className="sr-only">{t('t3Organize.pinned')}</span>
  </span> : null
  const saving = row.organizing ? <span className="inline-flex shrink-0 items-center gap-1 text-xs" role="status">
    <StatusGlyph glyph="spinner" color="var(--tx3)" />{t('t3Organize.saving')}</span> : null
  const showStatus = statusInfo && !(row.snoozedUntil && Date.parse(row.snoozedUntil) > now)
  const fullTitle = [row.title, row.machine, row.group?.name].filter(Boolean).join(' · ')

  if (row.slim) {
    return (
      <span className="flex min-w-0 flex-1 items-center gap-2.5 py-1.5" style={{ opacity: 0.72 }}>
        <ProjectBadge
          monogram={row.projectMonogram}
          color={row.projectColor}
          icon={row.projectIcon}
          isScratch={row.isScratch}
          dimmed
        />
        <span className="min-w-0 flex-1 truncate text-sm font-normal text-[color:var(--tx)]" title={fullTitle}>
          {row.title}
        </span>
        {row.group ? <span className="hidden max-w-36 truncate text-xs text-[color:var(--tx3)] @2xl:inline">
          {row.group.name}</span> : null}
        {pin}
        {saving ?? (relTime ? <span className="shrink-0 text-xs tabular-nums text-[color:var(--tx3)]">{relTime}</span> : null)}
      </span>
    )
  }

  return (
    <span className="flex min-w-0 flex-1 flex-col gap-1 py-1.5">
      <span className="flex min-w-0 items-center gap-2.5">
        <ProjectBadge
          monogram={row.projectMonogram}
          color={row.projectColor}
          icon={row.projectIcon}
          isScratch={row.isScratch}
          dimmed={isWorking}
        />
        <span
          className="min-w-0 flex-1 truncate text-[14px] font-medium text-[color:var(--tx)]"
          style={{ opacity: isWorking ? 0.62 : 1 }}
          title={row.title}
        >
          {row.title}
        </span>
        <span className="ml-auto flex shrink-0 items-center gap-1.5">
          {pin}
          {saving ?? (showStatus && statusInfo ? (
            <span className="inline-flex items-center gap-1 text-xs font-semibold tabular-nums" style={{ color: statusInfo.color }}>
              <StatusGlyph glyph={statusInfo.glyph} color={statusInfo.color} />
              <span>{t(`t3Session.status.${row.status}`)}{duration ? ` ${duration}` : ''}</span>
            </span>
          ) : relTime ? (
            <span className="text-xs tabular-nums text-[color:var(--tx3)]">{relTime}</span>
          ) : null)}
        </span>
      </span>
      <span className="flex min-w-0 items-center gap-2 pl-[30px] text-xs text-[color:var(--tx3)]">
        <span className="inline-flex min-w-0 flex-1 items-center gap-1.5 truncate">
          <MachineGlyph />
          <span className="min-w-[6rem] max-w-[70%] shrink-0 truncate">{row.machine}</span>
          {row.group ? <span className="inline-flex min-w-0 items-center gap-1" title={row.group.name}>
            · <T3GroupMark group={row.group} /><span className="truncate">{row.group.name}</span>
          </span> : null}
          {row.sourceLabel ? <span className="shrink-0 opacity-80">· {row.sourceLabel}</span> : null}
        </span>
        <span className="ml-auto flex shrink-0 items-center gap-2">
          {row.pullRequestCount && row.pullRequestCount > 0 ? (
            <span className="inline-flex items-center gap-0.5 text-xs font-medium tabular-nums" style={{ color: 'var(--success-text)' }}>
              <PullRequestGlyph />
              <span>+{row.pullRequestCount}</span>
            </span>
          ) : null}
          <T3ProviderIcon provider={row.provider} model={row.model} size={14} />
        </span>
      </span>
    </span>
  )
}

export const localT3SessionPath = (executorId: string, threadId: string) =>
  `/dev/t3/${encodeURIComponent(executorId)}/${encodeURIComponent(threadId)}`

export const openT3SessionUrl = (url: string) => {
  if (isDesktopApp()) void openExternalUrl(url)
  else window.open(url, '_blank', 'noopener,noreferrer')
}

export const toUnifiedT3Row = (
  session: T3DisplaySession,
  options?: {
    slim?: boolean; inGroup?: boolean; sourceLabel?: string; untitled?: string
    onOpen?: (session: T3DisplaySession) => void
  },
): UnifiedSessionRow => ({
  id: session.url,
  privateContent: true,
  title: session.title || options?.untitled || 'Untitled session',
  machine: session.machine,
  updatedAt: session.updatedAt,
  activityAt: session.activityAt,
  status: session.status,
  workingStartedAt: session.workingStartedAt,
  projectMonogram: session.projectMonogram,
  projectColor: session.projectColor,
  projectIcon: session.projectIcon,
  isScratch: session.isScratch,
  provider: session.provider,
  model: session.model,
  pullRequestCount: session.pullRequestCount,
  sourceLabel: options?.sourceLabel,
  slim: options?.slim,
  href: options?.onOpen ? undefined : session.url,
  pinned: session.pinned ?? Boolean(session.pinnedAt),
  group: options?.inGroup ? undefined : session.group,
  snoozedUntil: session.snoozedUntil,
  organize: session.canOrganize ? {
    target: { executorId: session.executorId, threadId: session.id },
    title: session.title || options?.untitled || '', computer: session.machine, state: session,
    working: session.running || session.section === 'working',
  } : undefined,
  onSelect: () => {
    if (options?.onOpen) options.onOpen(session)
    else openT3SessionUrl(session.url)
  },
})
