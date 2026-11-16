import { useOpenRoute } from '../navigation/useOpenRoute'
import { useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { AlertRow } from '../components/shared/AlertRow'
import { PageBody, PageFooter } from '../components/shared/PageBody'
import { PaginationFooter } from '../components/shared/PaginationFooter'
import { QueryState } from '../components/shared/QueryState'
import { RowList } from '../components/shared/RowList'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import type { PageHeaderAction } from '../components/shared/ResponsivePageHeader'
import {
  ATTENTION_REFRESH_MS,
  navigateToAlert,
  useAlertEvents,
  useAttentionSummary,
  useMarkAlertsRead,
  useMarkAlertsReadBySight,
  type UserAlertRecord,
} from '../facades/alerts/hooks'
import { useSeenInForeground } from '../hooks/useSeenInForeground'
import { useAcceptTeamInvitation } from '../facades/team/invitations'
import { formErrorMessage } from '../facades/forms/form-errors'
import { alertKeys } from '../facades/alerts/keys'
import { usePagedList } from '../facades/pagination/usePagedList'

// One row of the page, marked read once it has been on screen in a visible
// page. `onSeen` is absent where seeing must not clear a row.
const AlertItem = ({ alert, children, onSeen }: {
  alert: UserAlertRecord
  children: ReactNode
  onSeen?: (alertId: string) => void
}) => {
  const ref = useRef<HTMLLIElement>(null)
  useSeenInForeground(ref, {
    enabled: alert.readAt === null && onSeen !== undefined,
    onSeen: () => onSeen?.(alert.id),
  })
  return <li className="px-3 py-2.5" ref={ref}>{children}</li>
}

export const AlertsPage = () => {
  const { t } = useTranslation('inbox')
  const navigate = useOpenRoute()
  const [unreadOnly, setUnreadOnly] = useState(false)
  const summary = useAttentionSummary()
  // Not a raw key: `alertKeys.all` is the factory; 'page' only distinguishes
  // this hook's own cache entry. See AuditLogPage's identical note. Nested
  // under `alertKeys.all` deliberately, so `useMarkAlertsRead`'s invalidation
  // of that root reaches this page's list too.
  const cacheKey = [...alertKeys.all, 'page']
  // The total is opt-in on this route: the bell polls without one, and this
  // page's "26–50 of 134" asks for it.
  const rows = usePagedList<UserAlertRecord>({ preferenceKey: 'alerts',
    params: { includeTotal: 'true', unread: unreadOnly ? 'true' : undefined },
    path: '/api/alerts',
    queryKey: cacheKey,
    refetchInterval: ATTENTION_REFRESH_MS,
  })
  // Live where the bell is not on screen (a phone, the native shell): a new or
  // read alert refreshes this page as it does the bell.
  useAlertEvents()
  const markRead = useMarkAlertsRead()
  const markSeen = useMarkAlertsReadBySight()
  const acceptInvitation = useAcceptTeamInvitation()

  const unreadCount = summary.data?.unreadCount ?? 0
  const headerActions: PageHeaderAction[] = [
    {
      id: 'unread-only',
      label: unreadOnly
        ? t('alerts.showAll')
        : unreadCount > 0
          ? t('alerts.unreadOnlyCount', { count: unreadCount })
          : t('alerts.unreadOnly'),
      onSelect: () => setUnreadOnly((value) => !value),
      priority: 80,
      selected: unreadOnly,
    },
    {
      disabled: unreadCount === 0 || markRead.isPending,
      id: 'mark-all-read',
      label: t('alerts.markAllRead'),
      onSelect: () => markRead.mutate({ all: true }),
      priority: 60,
    },
  ]

  const openAlert = (alert: UserAlertRecord) => {
    if (!alert.readAt) {
      markRead.mutate({ ids: [alert.id] })
    }
    navigateToAlert(navigate, alert)
  }

  return (
    <section className="flex h-full min-h-0 flex-col">
      <ScreenHeader actions={headerActions} title={t('alerts.title')} />

      <PageBody>
        <QueryState
          emptyLabel={unreadOnly ? t('alerts.noUnread') : t('alerts.empty')}
          errorLabel={t('alerts.loadError')}
          isEmpty={rows.items.length === 0}
          loadingLabel={t('alerts.loading')}
          query={rows.query}
        >
          {() => (
            <>
              <RowList label={t('alerts.title')}>
                {rows.items.map((alert) => {
                  const invite = alert.metadata
                  const accepting = acceptInvitation.isPending
                    && acceptInvitation.variables?.inviteId === invite?.inviteId
                  const acceptError = acceptInvitation.isError
                    && acceptInvitation.variables?.inviteId === invite?.inviteId
                    ? formErrorMessage(acceptInvitation.error, t('alerts.acceptFailed'))
                    : null
                  return (
                    // Not under Unread only: a row read by sight would leave
                    // that list before the person had read it.
                    <AlertItem alert={alert} key={alert.id} onSeen={unreadOnly ? undefined : markSeen}>
                      <AlertRow
                        acceptError={acceptError}
                        accepting={accepting}
                        alert={alert}
                        onAcceptInvitation={invite
                          ? () => acceptInvitation.mutate(invite)
                          : undefined}
                        onOpen={() => openAlert(alert)}
                      />
                    </AlertItem>
                  )
                })}
              </RowList>

            </>
          )}
        </QueryState>
      </PageBody>
      <PageFooter><PaginationFooter {...rows} /></PageFooter>
    </section>
  )
}
