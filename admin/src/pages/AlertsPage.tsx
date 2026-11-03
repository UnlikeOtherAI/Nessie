import { useOpenRoute } from '../navigation/useOpenRoute'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { AlertRow } from '../components/shared/AlertRow'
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
import { usePagedList } from '../facades/pagination/usePagedList'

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
  })
  const markRead = useMarkAlertsRead()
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
                    <li className="px-3 py-2.5" key={alert.id}>
                      <AlertRow
                        acceptError={acceptError}
                        accepting={accepting}
                        alert={alert}
                        onAcceptInvitation={invite
                          ? () => acceptInvitation.mutate(invite)
                          : undefined}
                        onOpen={() => openAlert(alert)}
                      />
                    </li>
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
