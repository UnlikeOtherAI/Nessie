import { useEffect } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { useOpenRoute } from '../navigation/useOpenRoute'
import { useRedirect } from '../navigation/redirect'
import { AlertRow } from '../components/shared/AlertRow'
import { BillingAccessAlert } from '../components/shared/BillingAccessNotice'
import { billingReminderCovers } from '../facades/billing/access-view'
import { useShellState } from '../providers/ShellStateContext'
import { PageBody, PageFooter } from '../components/shared/PageBody'
import { PaginationFooter } from '../components/shared/PaginationFooter'
import { QueryState } from '../components/shared/QueryState'
import { RowList } from '../components/shared/RowList'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import type { PageHeaderAction } from '../components/shared/ResponsivePageHeader'
import {
  navigateToAlert,
  useAttentionSummary,
  useMarkAlertsRead,
  type UserAlertRecord,
} from '../facades/alerts/hooks'
import { useAcceptTeamInvitation } from '../facades/team/invitations'
import { formErrorMessage } from '../facades/forms/form-errors'
import { alertKeys } from '../facades/alerts/keys'
import { firstPageParams, pagedListParamNames } from '../facades/pagination/cursor-trail'
import { usePagedList } from '../facades/pagination/usePagedList'

export const AlertsPage = () => {
  const { t } = useTranslation('inbox')
  const navigate = useOpenRoute()
  const redirect = useRedirect()
  const location = useLocation()
  const [params, setParams] = useSearchParams()
  const unreadOnly = params.get('unread') === 'true'
  const toggleUnread = () => {
    // A cursor belongs to one result set. Replace filter and page together so
    // the first read and a subsequent reload both use the right boundary.
    const next = firstPageParams(params, pagedListParamNames(''))
    if (unreadOnly) next.delete('unread')
    else next.set('unread', 'true')
    setParams(next, { replace: true, state: location.state })
  }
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
    path: '/api/v1/messaging/alerts',
    queryKey: cacheKey,
  })
  // Reading alerts here, from the bell or on another device can remove
  // the current page. Wait for the list's own count before moving the reader.
  const pageGone = unreadOnly && rows.query.isSuccess && !rows.query.isFetching
    && rows.total !== undefined && (rows.page >= rows.pageCount || (rows.total === 0 && params.has('cursor')))
  useEffect(() => {
    if (!pageGone) return
    const search = firstPageParams(params, pagedListParamNames('')).toString()
    redirect({ pathname: location.pathname, hash: location.hash, search }, { state: location.state })
  }, [location, pageGone, params, redirect])

  const markRead = useMarkAlertsRead()
  const acceptInvitation = useAcceptTeamInvitation()
  const billingReminder = useShellState()?.billingReminder
  const storedAlerts = rows.query.isLoading || rows.query.isError ? [] : rows.items.filter(
    (alert) => !billingReminderCovers(billingReminder, alert),
  )

  const unreadCount = summary.data?.unreadCount ?? 0
  const headerActions: PageHeaderAction[] = [
    {
      id: 'unread-only',
      label: unreadOnly
        ? t('alerts.showAll')
        : unreadCount > 0
          ? t('alerts.unreadOnlyCount', { count: unreadCount })
          : t('alerts.unreadOnly'),
      onSelect: toggleUnread,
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
        {billingReminder || storedAlerts.length > 0 ? (
          <RowList label={t('alerts.title')}>
            {billingReminder ? (
              <li className="px-3 py-3">
                <BillingAccessAlert view={billingReminder.view} deadline={billingReminder.deadline}
                  onDismiss={billingReminder.view.dismissible ? billingReminder.dismiss : undefined} />
              </li>
            ) : null}
            {storedAlerts.map((alert) => {
              const invite = alert.metadata
              const accepting = acceptInvitation.isPending
                && acceptInvitation.variables?.inviteId === invite?.inviteId
              const acceptError = acceptInvitation.isError
                && acceptInvitation.variables?.inviteId === invite?.inviteId
                ? formErrorMessage(acceptInvitation.error, t('alerts.acceptFailed'))
                : null
              return (
                <li className="px-3 py-2.5" key={alert.id}>
                  <AlertRow
                    acceptError={acceptError}
                    accepting={accepting}
                    alert={alert}
                    onAcceptInvitation={invite ? () => acceptInvitation.mutate(invite) : undefined}
                    onOpen={() => openAlert(alert)}
                  />
                </li>
              )
            })}
          </RowList>
        ) : null}
        <QueryState
          emptyLabel={billingReminder ? undefined : unreadOnly ? t('alerts.noUnread') : t('alerts.empty')}
          errorLabel={t('alerts.loadError')}
          isEmpty={storedAlerts.length === 0}
          loadingLabel={t('alerts.loading')}
          query={rows.query}
        >
          {() => null}
        </QueryState>
      </PageBody>
      <PageFooter>{pageGone ? null : <PaginationFooter {...rows} />}</PageFooter>
    </section>
  )
}
