import { useContextAction } from '../../components/overlays/useContextAction'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Popover } from '../../components/overlays/Popover'
import { BillingAccessAlert } from '../../components/shared/BillingAccessNotice'
import { AlertRow } from '../../components/shared/AlertRow'
import { QueryState } from '../../components/shared/QueryState'
import { SectionLabel } from '../../components/primitives/SectionLabel'
import { UnreadBadge } from '../../components/primitives/UnreadBadge'
import { useFocusMode } from '../../providers/FocusModeProvider'
import { notifyMutationError } from '../../providers/ToastProvider'
import { useShellState } from '../../providers/ShellStateContext'
import { alertsBadgeCount, billingReminderCovers } from '../../facades/billing/access-view'
import {
  navigateToAlert,
  useAlertEvents,
  useBellAlerts,
  useAttentionSummary,
  useMarkAlertsRead,
  type UserAlertRecord,
} from '../../facades/alerts/hooks'
import { useAcceptTeamInvitation } from '../../facades/team/invitations'

const DROPDOWN_ALERT_COUNT = 8

const Bell = () => (
  <svg fill="none" height={18} stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24" width={18}>
    <path
      d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path d="M13.73 21a2 2 0 0 1-3.46 0" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)

type AlertsBellProps = {
  /** The trigger's box: the desktop top bar's by default, or the mobile-web header's. */
  buttonClassName?: string
}

// Durable-attention bell: badge with the unread count plus a dropdown of
// recent alerts. Channel-derived alert frames invalidate immediately while the
// private categories use the shared short refresh interval.
//
// It stays in focus mode, quieter: an invitation or a stopped schedule still
// has to be findable while a person is heads-down (plan §6.1, R7), so focus
// mode mutes the bell rather than hiding the one doorway to it.
export const AlertsBell = ({ buttonClassName = 'admin-topbar-btn' }: AlertsBellProps) => {
  const { t } = useTranslation('inbox')
  const { focusModeEnabled } = useFocusMode()
  const navigate = useOpenRoute()
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const { rows, warm } = useBellAlerts(DROPDOWN_ALERT_COUNT, open)
  const summary = useAttentionSummary()
  const markRead = useMarkAlertsRead()
  const acceptInvitation = useAcceptTeamInvitation()
  const billingReminder = useShellState()?.billingReminder
  useAlertEvents()

  const alerts = (rows.data ?? []).filter((alert) => !billingReminderCovers(billingReminder, alert))
  // The badge counts unread alerts, which is the attention summary's fact —
  // the list route answers the paged-list contract and carries only its page.
  const unreadCount = summary.data?.unreadCount ?? 0
  const badgeCount = alertsBadgeCount(unreadCount, billingReminder)

  const markAllRead = () => markRead.mutate({ all: true }, {
    onError: () => notifyMutationError(t('alerts.markReadFailed')),
  })
  const context = useContextAction(t('alerts.title'), {
    disabled: unreadCount === 0 || markRead.isPending,
    icon: 'check',
    id: 'mark-all-read',
    label: t('markAllRead'),
    onPress: markAllRead,
  })

  const openAlert = (alert: UserAlertRecord) => {
    setOpen(false)
    if (!alert.readAt) {
      markRead.mutate({ ids: [alert.id] }, {
        onError: () => notifyMutationError(t('alerts.markReadFailed')),
      })
    }
    navigateToAlert(navigate, alert)
  }

  return (
    <div className="relative">
      <button
        {...context.gestures}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label={unreadCount > 0 ? t('alerts.unreadCount', { count: unreadCount }) : t('alerts.title')}
        className={[buttonClassName, 'relative', focusModeEnabled ? 'opacity-60' : '']
          .filter(Boolean)
          .join(' ')}
        data-focus-muted={focusModeEnabled ? 'true' : undefined}
        onClick={() => setOpen((value) => !value)}
        onFocus={warm}
        onPointerEnter={warm}
        ref={triggerRef}
        title={t('alerts.title')}
        type="button"
      >
        <Bell />
        {badgeCount > 0 ? (
          <span className="absolute -right-1 -top-1">
            <UnreadBadge muted={focusModeEnabled} value={badgeCount} />
          </span>
        ) : null}
      </button>
      {context.menu}
      <Popover
        anchorRef={triggerRef}
        className="admin-topbar-menu max-h-96 overflow-y-auto"
        label={t('alerts.title')}
        onClose={() => setOpen(false)}
        open={open}
        placement="bottom-end"
        role="menu"
        style={{ width: 320 }}
      >
        <div className="flex items-center justify-between px-2 py-1">
          <SectionLabel as="span">{t('alerts.title')}</SectionLabel>
          <button
            className="text-xs text-[color:var(--accent)] disabled:cursor-default disabled:text-[color:var(--tx3)]"
            disabled={unreadCount === 0 || markRead.isPending}
            onClick={markAllRead}
            type="button"
          >
            {t('alerts.markAllRead')}
          </button>
        </div>
        {billingReminder ? (
          <div className="border-b border-[color:var(--sep)] px-2 py-3">
            <BillingAccessAlert view={billingReminder.view} deadline={billingReminder.deadline}
              onDismiss={billingReminder.view.dismissible ? billingReminder.dismiss : undefined}
              onOpenBilling={() => setOpen(false)} />
          </div>
        ) : null}
        <QueryState className="px-3 py-2" emptyLabel={billingReminder ? undefined : t('alerts.empty')}
          errorLabel={t('alerts.loadError')} isEmpty={alerts.length === 0}
          loadingLabel={t('alerts.loading')} query={rows}>
          {() => (
          alerts.map((alert) => {
            const invite = alert.metadata
            const accepting = acceptInvitation.isPending
              && acceptInvitation.variables?.inviteId === invite?.inviteId
            const acceptError = acceptInvitation.isError
              && acceptInvitation.variables?.inviteId === invite?.inviteId
              ? acceptInvitation.error.message
              : null
            return (
              <AlertRow
                acceptError={acceptError}
                accepting={accepting}
                alert={alert}
                className="admin-topbar-menu-item"
                key={alert.id}
                onAcceptInvitation={invite
                  ? () => acceptInvitation.mutate(invite)
                  : undefined}
                onOpen={() => openAlert(alert)}
              />
            )
          })
          )}
        </QueryState>
        <button
          className="admin-topbar-menu-item justify-center text-[color:var(--accent)]"
          onClick={() => {
            setOpen(false)
            void navigate('/alerts')
          }}
          type="button"
        >
          {t('alerts.showAll')}
        </button>
      </Popover>
    </div>
  )
}
