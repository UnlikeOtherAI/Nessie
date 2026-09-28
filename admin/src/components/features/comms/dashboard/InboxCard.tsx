import type { UseQueryResult } from '@tanstack/react-query'
import type { CommsOverviewQueue, CommsOverviewQueueRow, CommsOverviewQueueTab } from '@nessie/schemas'
import { ArrowDownLeft, ArrowUpRight, Clock, UserRound } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { formatRelativeTime } from '../../../../i18n/formatters'
import { commsInboxPath } from '../../../../layouts/admin-shell/comms-menu'
import { useAuthSession } from '../../../../providers/AuthSessionProvider'
import { TabBar } from '../../../primitives/TabBar'
import { QueryState } from '../../../shared/QueryState'
import { UserAvatar } from '../../../shared/UserAvatar'
import { CommsProviderMark } from '../CommsProviderMark'
import { CustomerIdentityTile } from '../CustomerIdentityTile'
import { DashboardCard, DashboardPager } from './DashboardCard'
import { DASHBOARD_TABS, formatWait } from './dashboard-format'

/** Every row is this tall, so the Inbox and Team members cards line up. */
export const DASHBOARD_ROW_CLASS = 'h-[60px]'
const ROWS_CLASS = 'mt-3 flex min-h-[300px] flex-col'

const TAB_VIEW = { open: 'all', assigned: 'assigned', unassigned: 'unassigned' } as const

/** The exact Inbox queue a tab stands for, inside the selected team. */
export const inboxQueuePath = (tab: CommsOverviewQueueTab, teamId: string): string =>
  commsInboxPath({ view: TAB_VIEW[tab], state: 'open', ...(teamId ? { team: teamId } : {}) })

const QueueRow = ({ now, row }: { now: number; row: CommsOverviewQueueRow }) => {
  const { t, i18n } = useTranslation('comms')
  const { token } = useAuthSession()
  const name = row.customerLabel || t('queue.unknownCustomer')
  const direction = row.latestMessage?.kind
  const directionLabel = direction === 'inbound' ? t('dashboard.inbox.customerWroteLast') : t('dashboard.inbox.replied')
  const Arrow = direction === 'inbound' ? ArrowDownLeft : ArrowUpRight
  return (
    <Link
      className={`${DASHBOARD_ROW_CLASS} flex items-center gap-3 rounded-lg px-2 hover:bg-[color:var(--overlay-weak)]`}
      to={`/comms/conversations/${encodeURIComponent(row.id)}`}
    >
      <CustomerIdentityTile name={name} seed={row.customerSeed} size={36} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-semibold text-[color:var(--tx)]">{name}</div>
        <div className="mt-0.5 flex min-w-0 items-center gap-1.5">
          <CommsProviderMark provider={row.provider} />
          <span className="min-w-0 truncate text-[13px] text-[color:var(--tx2)]">
            {row.latestMessage?.preview ?? t('dashboard.inbox.noMessages')}
          </span>
          {direction ? (
            <span className="shrink-0" title={directionLabel}>
              <Arrow
                aria-hidden="true"
                className={direction === 'inbound'
                  ? 'h-3.5 w-3.5 text-[color:var(--warning-text)]'
                  : 'h-3.5 w-3.5 text-[color:var(--accent)]'}
                strokeWidth={2}
              />
              <span className="sr-only">{directionLabel}</span>
            </span>
          ) : null}
        </div>
      </div>
      <div className="flex max-w-[112px] shrink-0 flex-col items-end gap-1 sm:w-[140px] sm:max-w-none">
        {row.oldestNeedsReplyAt ? (
          <span
            className="flex items-center gap-1 text-xs tabular-nums text-[color:var(--tx3)]"
            title={t('dashboard.inbox.waiting', {
              date: new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' })
                .format(new Date(row.oldestNeedsReplyAt)),
            })}
          >
            {formatWait(row.oldestNeedsReplyAt, now, i18n.language)}
            <Clock aria-hidden="true" className="h-3.5 w-3.5" strokeWidth={1.8} />
          </span>
        ) : row.latestMessageAt ? (
          <time className="text-xs text-[color:var(--tx3)]" dateTime={row.latestMessageAt}>
            {formatRelativeTime(row.latestMessageAt, i18n.language)}
          </time>
        ) : null}
        <span className="flex max-w-full items-center gap-1.5 text-[13px] text-[color:var(--tx2)]">
          {row.assignee ? (
            <UserAvatar displayName={row.assignee.label} size={20} token={token} userId={row.assignee.userId} />
          ) : (
            <UserRound aria-hidden="true" className="h-4 w-4 shrink-0 text-[color:var(--tx3)]" strokeWidth={1.8} />
          )}
          {/* A phone keeps the picture and leaves the room to the message. */}
          <span className="sr-only sm:not-sr-only sm:truncate">{row.assignee?.label || t('reader.unassigned')}</span>
        </span>
      </div>
    </Link>
  )
}

export const InboxCard = ({
  canAddChannel, hasAccounts, now, onPage, onTab, queue, tab, teamId,
}: {
  canAddChannel: boolean
  hasAccounts: boolean
  now: number
  onPage: (page: number) => void
  onTab: (tab: CommsOverviewQueueTab) => void
  queue: UseQueryResult<CommsOverviewQueue>
  tab: CommsOverviewQueueTab
  teamId: string
}) => {
  const { t } = useTranslation('comms')
  const data = queue.data
  return (
    <DashboardCard
      footer={(
        <>
          <DashboardPager onPage={onPage} page={data?.page ?? 1} pageCount={data?.pageCount ?? 1} />
          <Link className="admin-button admin-button-secondary admin-button-compact" to={inboxQueuePath(tab, teamId)}>
            {t('dashboard.inbox.viewAll')}
          </Link>
        </>
      )}
      labelId="comms-dashboard-inbox"
      title={t('dashboard.inbox.title')}
    >
      <div className="mt-3">
        <TabBar
          ariaLabel={t('dashboard.inbox.tabsLabel')}
          items={DASHBOARD_TABS.map((value) => ({
            value, label: t(`dashboard.inbox.tabs.${value}`), count: data?.counts[value],
          }))}
          onChange={onTab}
          role="radiogroup"
          size="sm"
          value={tab}
        />
      </div>
      <div className={ROWS_CLASS}>
        <QueryState
          errorLabel={t('dashboard.inbox.error')}
          loadingLabel={t('dashboard.inbox.loading')}
          query={queue}
        >
          {() => data && data.rows.length > 0 ? (
            data.rows.map((row) => <QueueRow key={row.id} now={now} row={row} />)
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 text-sm text-[color:var(--tx3)]">
              <span>{t('dashboard.inbox.empty')}</span>
              {canAddChannel && !hasAccounts ? (
                <Link className="text-[color:var(--lnk)] hover:underline" to="/comms/accounts">
                  {t('dashboard.inbox.connect')}
                </Link>
              ) : null}
            </div>
          )}
        </QueryState>
      </div>
    </DashboardCard>
  )
}
