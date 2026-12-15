import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { T3LocalProjectIcon, T3LocalProjectIconColor, T3LocalThreadStatus } from '@nessie/schemas'
import { formatT3RelativeTime, formatT3WorkingDuration, type T3DisplaySession, type T3PartitionedSessions } from '../../../lib/recent-t3-sessions'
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
  onSelect: () => void
  href?: string
}

const STATUS_META: Partial<Record<T3LocalThreadStatus, { label: string; color: string; glyph: string }>> = {
  approval: { label: 'Approval', color: '#f59e0b', glyph: 'shield' },
  input: { label: 'Input', color: '#818cf8', glyph: 'question' },
  action: { label: 'Needs you', color: '#818cf8', glyph: 'person' },
  request: { label: 'Request', color: '#e879f9', glyph: 'person' },
  preparing: { label: 'Setting up', color: '#38bdf8', glyph: 'spinner' },
  working: { label: 'Working', color: '#38bdf8', glyph: 'spinner' },
  waiting: { label: 'Waiting', color: 'var(--tx3)', glyph: 'dot' },
  failed: { label: 'Failed', color: '#f87171', glyph: 'alert' },
  limited: { label: 'Limited', color: '#f59e0b', glyph: 'alert' },
  done: { label: 'Done', color: '#34d399', glyph: 'check' },
  woke: { label: 'Woke', color: '#38bdf8', glyph: 'alarm' },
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
  const isWorking = row.status === 'working' || row.status === 'preparing' || row.status === 'waiting'
  const statusInfo = row.slim ? undefined : STATUS_META[row.status]
  const duration = row.status === 'working' ? formatT3WorkingDuration(row.workingStartedAt, now) : ''
  const relTime = formatT3RelativeTime(row.activityAt ?? row.updatedAt, now)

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
        <span className="min-w-0 flex-1 truncate text-sm font-normal text-[color:var(--tx)]" title={row.title}>
          {row.title}
        </span>
        {relTime ? (
          <span className="shrink-0 text-xs tabular-nums text-[color:var(--tx3)]">{relTime}</span>
        ) : null}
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
          {statusInfo ? (
            <span className="inline-flex items-center gap-1 text-xs font-semibold tabular-nums" style={{ color: statusInfo.color }}>
              <StatusGlyph glyph={statusInfo.glyph} color={statusInfo.color} />
              <span>{statusInfo.label}{duration ? ` ${duration}` : ''}</span>
            </span>
          ) : relTime ? (
            <span className="text-xs tabular-nums text-[color:var(--tx3)]">{relTime}</span>
          ) : null}
        </span>
      </span>
      <span className="flex min-w-0 items-center gap-2 pl-[30px] text-xs text-[color:var(--tx3)]">
        <span className="inline-flex min-w-0 flex-1 items-center gap-1.5 truncate">
          <MachineGlyph />
          <span className="truncate">{row.machine}</span>
          {row.sourceLabel ? <span className="shrink-0 opacity-80">· {row.sourceLabel}</span> : null}
        </span>
        <span className="ml-auto flex shrink-0 items-center gap-2">
          {row.pullRequestCount && row.pullRequestCount > 0 ? (
            <span className="inline-flex items-center gap-0.5 text-xs font-medium tabular-nums" style={{ color: '#34d399' }}>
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
  options?: { slim?: boolean; sourceLabel?: string; untitled?: string; onOpen?: (session: T3DisplaySession) => void },
): UnifiedSessionRow => ({
  id: session.url,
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
  onSelect: () => {
    if (options?.onOpen) options.onOpen(session)
    else openT3SessionUrl(session.url)
  },
})

const ShelfHeader = ({
  label,
  count,
  expanded,
  onToggle,
}: {
  label: string
  count: number
  expanded: boolean
  onToggle: () => void
}) => (
  <button
    type="button"
    aria-expanded={expanded}
    onClick={onToggle}
    className="flex w-full items-center gap-2 py-2 text-left text-xs font-medium text-[color:var(--tx3)] hover:text-[color:var(--tx2)]"
  >
    <span className="min-w-0 flex-1 truncate">{label}</span>
    <span className="shrink-0 tabular-nums">{count}</span>
    <svg
      aria-hidden="true"
      width="12"
      height="12"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ transform: expanded ? 'rotate(0deg)' : 'rotate(-90deg)', transition: 'transform 120ms ease' }}
    >
      <path d="m4 6 4 4 4-4" />
    </svg>
  </button>
)

const RowLink = ({ row, now }: { row: UnifiedSessionRow; now: number }) => (
  <li className="border-b border-[color:var(--border)] last:border-b-0">
    {row.href ? (
      <a
        href={row.href}
        target="_blank"
        rel="noopener noreferrer"
        className="flex min-w-0 items-center px-1 py-1 hover:bg-[color:var(--surface-hover,rgba(255,255,255,0.04))]"
        onClick={event => {
          if (!isDesktopApp()) return
          event.preventDefault()
          row.onSelect()
        }}
      >
        <T3SessionRowContent row={row} now={now} />
      </a>
    ) : (
      <button
        type="button"
        onClick={row.onSelect}
        className="flex w-full min-w-0 items-center px-1 py-1 text-left hover:bg-[color:var(--surface-hover,rgba(255,255,255,0.04))]"
      >
        <T3SessionRowContent row={row} now={now} />
      </button>
    )}
  </li>
)

const SETTLED_PAGE = 15

/** Full T3 mobile sectioned list: Active (top unlabelled), Working (N), Snoozed (N), Settled (N). */
export const T3PartitionedSessionList = ({
  partition,
  now,
  untitled,
  onOpenSession,
}: {
  partition: T3PartitionedSessions
  now: number
  untitled?: string
  onOpenSession?: (session: T3DisplaySession) => void
}) => {
  const { t } = useTranslation('dev')
  const [workingOpen, setWorkingOpen] = useState(true)
  const [snoozedOpen, setSnoozedOpen] = useState(false)
  const [settledOpen, setSettledOpen] = useState(true)
  const [settledLimit, setSettledLimit] = useState(SETTLED_PAGE)

  return (
    <div className="grid min-w-0 gap-2" data-t3-partitioned-list="true">
      {partition.active.length > 0 ? (
        <ul className="min-w-0">
          {partition.active.map(session => (
            <RowLink key={session.url} row={toUnifiedT3Row(session, { untitled, onOpen: onOpenSession })} now={now} />
          ))}
        </ul>
      ) : null}
      {partition.working.length > 0 ? (
        <section className="min-w-0">
          <ShelfHeader
            label={t('t3Session.shelves.working')}
            count={partition.working.length}
            expanded={workingOpen}
            onToggle={() => setWorkingOpen(v => !v)}
          />
          {workingOpen ? (
            <ul className="min-w-0">
              {partition.working.map(session => (
                <RowLink
                  key={session.url}
                  row={toUnifiedT3Row(session, { untitled, onOpen: onOpenSession })}
                  now={now}
                />
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}
      {partition.snoozed.length > 0 ? (
        <section className="min-w-0">
          <ShelfHeader
            label={t('t3Session.shelves.snoozed')}
            count={partition.snoozed.length}
            expanded={snoozedOpen}
            onToggle={() => setSnoozedOpen(v => !v)}
          />
          {snoozedOpen ? (
            <ul className="min-w-0">
              {partition.snoozed.map(session => (
                <RowLink
                  key={session.url}
                  row={toUnifiedT3Row(session, { untitled, onOpen: onOpenSession })}
                  now={now}
                />
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}
      {partition.settled.length > 0 ? (
        <section className="min-w-0">
          <ShelfHeader
            label={t('t3Session.shelves.settled')}
            count={partition.settled.length}
            expanded={settledOpen}
            onToggle={() => setSettledOpen(v => !v)}
          />
          {settledOpen ? (
            <>
              <ul className="min-w-0">
                {partition.settled.slice(0, settledLimit).map(session => (
                  <RowLink
                    key={session.url}
                    row={toUnifiedT3Row(session, { slim: true, untitled, onOpen: onOpenSession })}
                    now={now}
                  />
                ))}
              </ul>
              {settledLimit < partition.settled.length ? (
                <button
                  type="button"
                  onClick={() => setSettledLimit(n => n + SETTLED_PAGE)}
                  className="mt-1 text-xs font-medium text-[color:var(--tx3)] hover:text-[color:var(--tx)]"
                >
                  {t('t3Session.shelves.showMore', {
                    count: Math.min(SETTLED_PAGE, partition.settled.length - settledLimit),
                  })}
                </button>
              ) : null}
            </>
          ) : null}
        </section>
      ) : null}
    </div>
  )
}

/** Flat chronological list across all sources, latest updated always on top. */
export const UnifiedChronologicalSessionList = ({
  rows,
  now,
}: {
  rows: readonly UnifiedSessionRow[]
  now: number
}) => (
  <ul className="min-w-0" data-unified-chronological-list="true">
    {rows.map(row => <RowLink key={row.id} row={row} now={now} />)}
  </ul>
)
