import { useTranslation } from 'react-i18next'
import { useState } from 'react'

import { type SessionSummary } from '@nessie/schemas'
import { useRevokeSession } from '../../../facades/auth/hooks'
import { describeSessionDevice } from '../../../lib/session-device'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { DataTable, type DataTableColumn } from '../../shared/DataTable'
import { EmptyState } from '../../shared/EmptyState'
import { FormError } from '../../shared/FormActions'
import { Pill } from '../../primitives/Pill'
import i18n from '../../../i18n/i18n'
import { formErrorMessage } from '../../../facades/forms/form-errors'

type ActiveSessionsTableProps = {
  isLoading: boolean
  sessions: SessionSummary[]
}

const formatWhen = (iso: string): string =>
  new Date(iso).toLocaleString(i18n.resolvedLanguage ?? i18n.language)

/** A screen-bounded session list: paging keeps every revoke decision in view. */
export const ActiveSessionsTable = ({ isLoading, sessions }: ActiveSessionsTableProps) => {
  const { t } = useTranslation('settings')
  const revokeSession = useRevokeSession()
  const [error, setError] = useState<string | null>(null)
  const [pendingRevoke, setPendingRevoke] = useState<SessionSummary | null>(null)
  const confirmRevoke = async (session: SessionSummary) => {
    setPendingRevoke(null)
    setError(null)
    try {
      await revokeSession.mutateAsync(session.sessionId)
    } catch (caught) {
      setError(formErrorMessage(caught, t('security.revokeFailed')))
    }
  }

  const columns: DataTableColumn<SessionSummary>[] = [
    {
      header: t('security.device'),
      key: 'device',
      render: (session) => {
        const device = describeSessionDevice(session)
        return (
          <div className="flex min-w-0 items-center gap-2">
            <div className="min-w-0">
              <div className="truncate text-sm font-medium text-[color:var(--tx)]" title={device.name}>
                {device.name}
              </div>
              <div className="truncate text-xs text-[color:var(--tx3)]" title={device.detail}>
                {device.detail}
                <span className="sm:hidden"> · {t('security.lastActive')} {formatWhen(session.lastUsedAt)}</span>
              </div>
            </div>
            {session.current ? (
          <Pill radius="chip" size="sm" tone="accent" uppercase={false}>{t('security.thisDevice')}</Pill>
            ) : null}
          </div>
        )
      },
    },
    {
      header: t('security.lastActive'),
      key: 'lastActive',
      render: (session) => <time dateTime={session.lastUsedAt}>{formatWhen(session.lastUsedAt)}</time>,
      secondary: true,
    },
    {
      align: 'right',
      header: t('security.action'),
      key: 'action',
      render: (session) => (
        session.current ? (
        <span className="text-sm text-[color:var(--tx3)]">{t('security.current')}</span>
        ) : (
          <button
            className="admin-button admin-button-secondary admin-button-compact"
            disabled={revokeSession.isPending}
            onClick={() => setPendingRevoke(session)}
            type="button"
          >
            {t('profile.signOut')}
          </button>
        )
      ),
      width: '7rem',
    },
  ]

  return (
    <div>
      <DataTable
        columns={columns}
        empty={<EmptyState>{t('security.noSessions')}</EmptyState>}
        expandable={false}
        label={t('security.sessionsTable')}
        loading={isLoading}
        rowKey={(session) => session.sessionId}
        rows={sessions}
        skeletonRows={10}
      />
      <FormError className="mt-2">{error}</FormError>
      <ConfirmDialog
        body={
          pendingRevoke
            ? t('security.revokeSessionBody', { name: describeSessionDevice(pendingRevoke).name })
            : undefined
        }
        confirmLabel={t('profile.signOut')}
        destructive
        onCancel={() => setPendingRevoke(null)}
        onConfirm={() => {
          if (pendingRevoke) void confirmRevoke(pendingRevoke)
        }}
        open={pendingRevoke !== null}
        title={t('security.signOutDeviceTitle')}
      />
    </div>
  )
}
