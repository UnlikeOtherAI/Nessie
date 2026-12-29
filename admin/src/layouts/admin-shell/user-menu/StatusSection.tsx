import { Link } from 'react-router-dom'
import { CircleX, SquarePen } from 'lucide-react'
import { Pill } from '../../../components/primitives/Pill'
import {
  canChangeActiveStatus,
  useActivateStatus,
  useClearActiveStatus,
  useStatuses,
} from '../../../facades/statuses/hooks'
import { useTranslation } from 'react-i18next'

// Status block in the account menu: an "Edit statuses" link heads the user's
// statuses (tap to activate); the active one carries its clear action beside
// its pill. With no statuses yet it collapses to a single set-up link.
export const StatusSection = ({ onClose }: { onClose: () => void }) => {
  const statusList = useStatuses()
  const statuses = statusList.data ?? []
  const { t } = useTranslation('accountMenu')
  const activate = useActivateStatus()
  const clear = useClearActiveStatus()

  const activeStatus = statuses.find((status) => status.activeNow)
  const pending = !canChangeActiveStatus(statusList) || activate.isPending || clear.isPending

  if (statusList.isError || statuses.length === 0) {
    return (
      <Link className="admin-account-menu-row" onClick={onClose} to="/settings/status">
        <SquarePen aria-hidden="true" strokeWidth={2} />
        <span>{t(statusList.isSuccess ? 'setUpStatus' : 'editStatuses')}</span>
      </Link>
    )
  }

  return (
    <div>
      <Link
        className="admin-account-menu-row admin-account-menu-row-heading"
        onClick={onClose}
        to="/settings/status"
      >
        <span className="flex-1">{t('editStatuses')}</span>
        <SquarePen aria-hidden="true" strokeWidth={2} />
      </Link>

      <div className="max-h-44 overflow-y-auto">
        {statuses.map((status) => {
          const label = (
            <span className="flex min-w-0 flex-1 items-center gap-2.5">
              <span aria-hidden className="w-3.5 text-center">
                {status.emoji ?? '💬'}
              </span>
              <span className="truncate">{status.label}</span>
            </span>
          )

          // Clear affects only a manual choice. An active schedule keeps running.
          if (status.id === activeStatus?.id) {
            return (
              <div className="admin-account-menu-row admin-account-menu-row-static" key={status.id}>
                {label}
                <Pill radius="chip" size="sm" tone="success">
                  {t('active')}
                </Pill>
                {status.isActive ? <button
                  aria-label={t('clearStatus')}
                  className="admin-account-menu-row-action"
                  disabled={pending}
                  onClick={() => clear.mutate()}
                  title={t('clearStatus')}
                  type="button"
                >
                  <CircleX aria-hidden="true" strokeWidth={2} />
                </button> : null}
              </div>
            )
          }

          return (
            <button
              className="admin-account-menu-row"
              disabled={pending}
              key={status.id}
              onClick={() => activate.mutate(status.id)}
              type="button"
            >
              {label}
            </button>
          )
        })}
      </div>
    </div>
  )
}
