import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'


import type { MailboxConnectionRecord } from '../../../lib/api-client'
import { useDisconnectMailbox, useTestMailboxConnection } from '../../../facades/mailbox-connections/hooks'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { FormError } from '../../shared/FormActions'
import { EditMailbox } from './EditMailbox'
import { PrivateMailboxTransfer } from './PrivateMailboxTransfer'

/**
 * A connected mailbox's own controls, on its account page: open it, edit its
 * name, password or servers in place, test both legs against the stored
 * password, or disconnect it. Which agents may use it
 * is the page's Agents with access, and who may press these is the mailbox
 * routes' own rule — the person who connected a personal mailbox, or an owner
 * or admin for a team's shared one — which the page passes as `canManage`.
 */

export const MailboxAccountControls = ({
  canManage,
  connection,
  onDisconnected,
}: {
  canManage: boolean
  connection: MailboxConnectionRecord
  onDisconnected: () => void
}) => {
  const { t } = useTranslation('settingsConnections')
  const navigate = useOpenRoute()
  const test = useTestMailboxConnection()
  const disconnect = useDisconnectMailbox()
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<string | null>(null)

  return (
    <div className="grid gap-2" data-testid="mailbox-account-controls">
      <p className="text-sm text-[color:var(--tx2)]">
        {t('mailboxAccountControls.live', { address: connection.address })}
      </p>
      <div className="flex flex-wrap gap-2">
        {connection.status === 'active' ? (
          <button
            className="admin-button admin-button-secondary admin-button-compact"
            onClick={() => void navigate(`/mail/mailbox/${encodeURIComponent(connection.id)}`)}
            type="button"
          >
            {t('mailboxAccountControls.openMail')}
          </button>
        ) : null}
        {canManage ? (
          <>
            <EditMailbox connectionId={connection.id} />
            {connection.scope === 'user' ? (
              <PrivateMailboxTransfer address={connection.address} connectionId={connection.id}
                onTransferred={onDisconnected} />
            ) : null}
            <button
              className="admin-button admin-button-secondary admin-button-compact"
              disabled={test.isPending}
              onClick={() => {
                setError(null)
                setResult(null)
                test.mutate(connection.id, {
                  onError: (cause: unknown) =>
                    setError(cause instanceof Error ? cause.message : t('mailboxAccountControls.testFailed')),
                  onSuccess: (outcome) => setResult(outcome.detail),
                })
              }}
              type="button"
            >
              {test.isPending ? t('mailboxAccountControls.testing') : t('mailboxAccountControls.test')}
            </button>
            <button
              className="admin-button admin-button-danger admin-button-compact"
              onClick={() => setConfirming(true)}
              type="button"
            >
              {t('mailboxAccountControls.disconnect')}
            </button>
          </>
        ) : null}
      </div>
      {result ? <p className="text-sm text-[color:var(--tx2)]" role="status">{result}</p> : null}
      <FormError>{error}</FormError>
      <ConfirmDialog
        body={t(connection.scope === 'team'
          ? 'mailboxAccountControls.teamDisconnect'
          : 'mailboxAccountControls.userDisconnect')}
        confirmLabel={t('mailboxAccountControls.disconnect')}
        destructive
        onCancel={() => setConfirming(false)}
        onConfirm={() =>
          disconnect.mutate(connection.id, {
            onError: (cause: unknown) => {
              setError(cause instanceof Error ? cause.message : t('mailboxAccountControls.disconnectFailed'))
              setConfirming(false)
            },
            onSuccess: () => {
              setConfirming(false)
              onDisconnected()
            },
          })}
        open={confirming}
        pending={disconnect.isPending}
        title={t('mailboxAccountControls.disconnectTitle', { name: connection.label })}
      />
    </div>
  )
}
