import { useState } from 'react'
import { useNavigate } from 'react-router-dom'

import type { MailboxConnectionRecord } from '../../../lib/api-client'
import { useDisconnectMailbox, useTestMailboxConnection } from '../../../facades/mailbox-connections/hooks'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { FormError } from '../../shared/FormActions'

/**
 * A connected mailbox's own controls, on its account page: open it, test both
 * legs against the stored password, or disconnect it. Which agents may use it
 * is the page's Agents with access, and who may press these is the mailbox
 * routes' own rule — the person who connected a personal mailbox, or an owner
 * or admin for a team's shared one — which the page passes as `canManage`.
 */

const DISCONNECT_BODY: Record<MailboxConnectionRecord['scope'], string> = {
  team: 'Agents will lose access to this mailbox immediately. Nothing in the mailbox itself is touched.',
  user: 'Your agents will lose access to this mailbox immediately. Nothing in the mailbox itself is touched.',
}

export const MailboxAccountControls = ({
  canManage,
  connection,
  onDisconnected,
}: {
  canManage: boolean
  connection: MailboxConnectionRecord
  onDisconnected: () => void
}) => {
  const navigate = useNavigate()
  const test = useTestMailboxConnection()
  const disconnect = useDisconnectMailbox()
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<string | null>(null)

  return (
    <div className="grid gap-2" data-testid="mailbox-account-controls">
      <p className="text-sm text-[color:var(--tx2)]">
        {connection.address} · read live and never copied into Nessie
      </p>
      <div className="flex flex-wrap gap-2">
        {connection.status === 'active' ? (
          <button
            className="admin-button admin-button-secondary admin-button-compact"
            onClick={() => void navigate(`/mail/mailbox/${encodeURIComponent(connection.id)}`)}
            type="button"
          >
            Open mail
          </button>
        ) : null}
        {canManage ? (
          <>
            <button
              className="admin-button admin-button-secondary admin-button-compact"
              disabled={test.isPending}
              onClick={() => {
                setError(null)
                setResult(null)
                test.mutate(connection.id, {
                  onError: (cause: unknown) =>
                    setError(cause instanceof Error ? cause.message : 'Could not test the mailbox.'),
                  onSuccess: (outcome) => setResult(outcome.detail),
                })
              }}
              type="button"
            >
              {test.isPending ? 'Testing…' : 'Test'}
            </button>
            <button
              className="admin-button admin-button-danger admin-button-compact"
              onClick={() => setConfirming(true)}
              type="button"
            >
              Disconnect
            </button>
          </>
        ) : null}
      </div>
      {result ? <p className="text-sm text-[color:var(--tx2)]" role="status">{result}</p> : null}
      <FormError>{error}</FormError>
      <ConfirmDialog
        body={DISCONNECT_BODY[connection.scope]}
        confirmLabel="Disconnect"
        destructive
        onCancel={() => setConfirming(false)}
        onConfirm={() =>
          disconnect.mutate(connection.id, {
            onError: (cause: unknown) => {
              setError(cause instanceof Error ? cause.message : 'Could not disconnect.')
              setConfirming(false)
            },
            onSuccess: () => {
              setConfirming(false)
              onDisconnected()
            },
          })}
        open={confirming}
        pending={disconnect.isPending}
        title={`Disconnect ${connection.label}?`}
      />
    </div>
  )
}
