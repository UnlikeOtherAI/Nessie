import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'

import type { MailboxConnectionRecord, MailboxConnectionScope } from '../../../lib/api-client'
import { connectionAnchorId } from '../../../lib/connection-anchor'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import {
  useDisconnectMailbox,
  useMailboxConnections,
  useTestMailboxConnection,
} from '../../../facades/mailbox-connections/hooks'
import { Pill } from '../../primitives/Pill'
import { SectionLabel } from '../../primitives/SectionLabel'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { EmptyState } from '../../shared/EmptyState'
import { FormError } from '../../shared/FormActions'
import { QueryState } from '../../shared/QueryState'
import { MailboxAgentAccess } from './MailboxAgentAccess'
import { MailboxConnectionForm } from './MailboxConnectionForm'

/**
 * One panel, both homes: a person's own mailboxes on their connections page and
 * a team's shared mailboxes. The scope is a parameter, not a
 * second component — the two would otherwise drift on status copy, on what a
 * disconnect warns about, and on who may see the agent-access rows.
 */

type MailboxConnectionsPanelProps = {
  embedded?: boolean
  scope: MailboxConnectionScope
  showConnectAction?: boolean
  /**
   * The one team whose shared mailboxes these are, named by the page that
   * shows it (Company connections at that team's scope): only its mailboxes
   * are listed, and a mailbox connected here is shared with it and no other.
   */
  teamId?: string
}

const SCOPE_COPY: Record<
  MailboxConnectionScope,
  { title: string; blurb: string; empty: string; disconnectBody: string }
> = {
  team: {
    blurb:
      'Connect a shared mailbox — support@, hello@, an alias a team already uses — and '
      + 'choose which agents may work in it. They read and reply live; nothing is copied '
      + 'into Nessie.',
    disconnectBody:
      'Agents will lose access to this mailbox immediately. Nothing in the mailbox itself '
      + 'is touched.',
    empty: 'No shared mailboxes are connected for any team yet.',
    title: 'Shared mailboxes',
  },
  user: {
    blurb:
      'These generic mailboxes are accessed live over IMAP and SMTP. Nothing is copied '
      + 'into Nessie, and only runs acting as you can reach a personal mailbox.',
    disconnectBody:
      'Your agents will lose access to this mailbox immediately. Nothing in the mailbox '
      + 'itself is touched.',
    empty: 'No live mailboxes are connected yet.',
    title: 'Live mailboxes',
  },
}

const STATUS_TONE = {
  active: 'success',
  disabled: 'muted',
  needs_reauthorization: 'warning',
} as const

const ConnectionRow = ({ connection }: { connection: MailboxConnectionRecord }) => {
  const { t } = useTranslation('mailConnections')
  const navigate = useNavigate()
  const test = useTestMailboxConnection()
  const disconnect = useDisconnectMailbox()
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<string | null>(null)

  return (
    <div
      className="border-t border-[color:var(--sep)] pt-3 first:border-t-0 first:pt-0"
      id={connectionAnchorId(connection.id)}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium text-[color:var(--tx)]">{connection.label}</p>
          <p className="text-sm text-[color:var(--tx2)]">
            {connection.address} · {t('panel.secureProtocol')}
          </p>
          {connection.statusReason ? (
            <p className="mt-1 text-sm text-[color:var(--danger)]">{connection.statusReason}</p>
          ) : null}
          {result ? <p className="mt-1 text-sm text-[color:var(--tx2)]">{result}</p> : null}
        </div>
        <Pill tone={STATUS_TONE[connection.status]}>
          {t(`panel.${connection.status === 'active' ? 'connected' : connection.status === 'disabled' ? 'disabled' : 'reconnect'}`)}
        </Pill>
      </div>

      <div className="mt-2 flex gap-2">
        {connection.status === 'active' ? (
          <button
            className="admin-button admin-button-secondary admin-button-compact"
            onClick={() => navigate(`/mail/mailbox/${encodeURIComponent(connection.id)}`)}
            type="button"
          >
            {t('panel.openMail')}
          </button>
        ) : null}
        <button
          className="admin-button admin-button-secondary admin-button-compact"
          disabled={test.isPending}
          onClick={() => {
            setError(null)
            setResult(null)
            test.mutate(connection.id, {
              onError: (cause: unknown) =>
                setError(formErrorMessage(cause, t('panel.testError'))),
              onSuccess: (outcome) => setResult(outcome.detail),
            })
          }}
          type="button"
        >
          {test.isPending ? t('panel.testing') : t('panel.test')}
        </button>
        <button
          className="admin-button admin-button-danger admin-button-compact"
          onClick={() => setConfirming(true)}
          type="button"
        >
          {t('panel.disconnect')}
        </button>
      </div>

      {/* Shown for a personal mailbox too: a connection nobody's agent may use
          does nothing, and the person who connected it is the one who decides. */}
      <div className="mt-3">
        <SectionLabel>{t('panel.agentsAccess')}</SectionLabel>
        <div className="mt-2">
          <MailboxAgentAccess connection={connection} />
        </div>
      </div>

      <FormError className="mt-2">{error}</FormError>

      <ConfirmDialog
        body={t(`panel.${connection.scope === 'team' ? 'teamDisconnect' : 'userDisconnect'}`)}
        confirmLabel={t('panel.disconnect')}
        destructive
        onCancel={() => setConfirming(false)}
        onConfirm={() =>
          disconnect.mutate(connection.id, {
            onError: (cause: unknown) => {
              setError(formErrorMessage(cause, t('panel.disconnectError')))
              setConfirming(false)
            },
            onSuccess: () => setConfirming(false),
          })}
        open={confirming}
        pending={disconnect.isPending}
        title={t('panel.disconnectTitle', { label: connection.label })}
      />
    </div>
  )
}

export const MailboxConnectionsPanel = ({
  embedded = false,
  scope,
  showConnectAction = true,
  teamId,
}: MailboxConnectionsPanelProps) => {
  const { t } = useTranslation('mailConnections')
  const connections = useMailboxConnections()
  const copy = SCOPE_COPY[scope]
  const rows = (connections.data?.connections ?? []).filter((row) =>
    row.scope === scope && (!teamId || row.teamId === teamId))
  const empty = teamId ? 'No shared mailboxes are connected for this team yet.' : copy.empty

  return (
    <section
      aria-label={t(`panel.${scopeKey}Title`)}
      className={embedded ? 'grid gap-4' : 'admin-card p-4'}
      id={`mailbox-connections-${scope}`}
    >
      {!embedded ? (
        <>
          <SectionLabel>{t('panel.connectedMailboxes')}</SectionLabel>
          <h2 className="mt-3 font-semibold text-[color:var(--tx)]">{t(`panel.${scopeKey}Title`)}</h2>
          <p className="mt-1 max-w-2xl text-sm text-[color:var(--tx2)]">{t(`panel.${scopeKey}Blurb`)}</p>
        </>
      ) : null}

      <div className={embedded ? '' : 'mt-4'}>
        <QueryState
          errorLabel={t('panel.loadError')}
          loadingLabel={t('panel.loading')}
          query={connections}
        >
          {() =>
            rows.length === 0 ? (
              <EmptyState title="No mailbox connected">{empty}</EmptyState>
            ) : (
              <div className="grid gap-4">
                {rows.map((connection) => (
                  <ConnectionRow connection={connection} key={connection.id} />
                ))}
              </div>
            )}
        </QueryState>
      </div>

      {showConnectAction ? (
        <MailboxConnectionForm scope={scope} {...(teamId ? { teamId } : {})} />
      ) : null}
    </section>
  )
}
