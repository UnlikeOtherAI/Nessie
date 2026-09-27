import { Fragment, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { AgentMailboxSendPolicy } from '@nessie/schemas'

import { Notice } from '../../primitives/Notice'
import {
  useAgentEmailConfig,
  useAgentMailbox,
  useCreateMailbox,
  useDeleteMailbox,
  useUpdateMailbox,
} from '../../../facades/agent-mailbox/hooks'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { formErrorMessage } from '../../../facades/forms/form-errors'

/**
 * The agent's Email section: claim an address, see its state, set how much the
 * agent may send on its own, and get into the mailbox.
 *
 * This is the doorway Rule zero asks for — the mailbox has its own page, but
 * this is the screen a person is standing on when the question "can this agent
 * have an email address" arises.
 */

const SEND_POLICIES: AgentMailboxSendPolicy[] = ['approval', 'auto_reply', 'auto']

export const AgentEmailSection = ({
  agentId,
  canManage,
}: {
  agentId: string
  canManage: boolean
}) => {
  const { t } = useTranslation('agents')
  const configQuery = useAgentEmailConfig()
  const mailboxQuery = useAgentMailbox(agentId)
  const createMailbox = useCreateMailbox(agentId)
  const updateMailbox = useUpdateMailbox(agentId)
  const deleteMailbox = useDeleteMailbox(agentId)

  const [localPart, setLocalPart] = useState('')
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [suggestions, setSuggestions] = useState<string[]>([])

  const config = configQuery.data
  const mailbox = mailboxQuery.data

  if (configQuery.isLoading || mailboxQuery.isLoading) {
    return <p className="text-sm text-[color:var(--tx3)]">{t('email.loading')}</p>
  }

  // Unconfigured deployment. An owner is told exactly which variables are
  // missing; a member is told only that it is unavailable.
  if (config && !config.available) {
    return (
      <Notice tone="info">
        <p>{t('email.unavailable')}</p>
        {config.reason && (
          <p className="mt-1 text-xs">
            {config.reason}
            {config.missing && config.missing.length > 0 && (
              // One `<code>` per name: joining markup into a string printed
              // the tags themselves.
              <> {t('email.missingPrefix')} {config.missing.map((name, index) => (
                <Fragment key={name}>{index > 0 ? ', ' : null}<code>{name}</code></Fragment>
              ))}.</>
            )}
          </p>
        )}
      </Notice>
    )
  }

  if (!mailbox) {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-sm text-[color:var(--tx2)]">
          {t('email.createIntro')}
        </p>
        {!canManage ? (
          <Notice tone="info">
            {t('email.ownerCanCreate')}
          </Notice>
        ) : (
          <form
            className="flex flex-col gap-2"
            onSubmit={(event) => {
              event.preventDefault()
              setError(null)
              setSuggestions([])
              createMailbox.mutate(
                { localPart: localPart.trim().toLowerCase() },
                {
                  onError: (mutationError) => {
                    const details = mutationError as {
                      message?: string
                      details?: { suggestions?: string[] }
                    }
                    setError(formErrorMessage(mutationError, t('email.claimFailed')))
                    setSuggestions(details.details?.suggestions ?? [])
                  },
                },
              )
            }}
          >
            <label className="flex items-center gap-2 text-sm" htmlFor="mailbox-local-part">
              <input
                autoComplete="off"
                className="w-48 rounded-md border border-[var(--border)] bg-[var(--surface-1)] px-2 py-1.5 text-sm"
                id="mailbox-local-part"
                onChange={(event) => setLocalPart(event.target.value)}
                placeholder={t('email.addressPlaceholder')}
                value={localPart}
              />
              <span className="text-[color:var(--tx3)]">@{config?.domain}</span>
            </label>
            <div>
              <button
                className="rounded-md bg-[var(--accent)] px-3 py-1.5 text-sm text-[color:var(--accent-fg)] disabled:opacity-50"
                disabled={localPart.trim().length < 3 || createMailbox.isPending}
                type="submit"
              >
                {createMailbox.isPending ? t('email.claiming') : t('email.claimAddress')}
              </button>
            </div>
            {error && (
              <Notice tone="danger">
                <p>{error}</p>
                {suggestions.length > 0 && (
                  <p className="mt-1 text-xs">{t('email.availableSuggestions', { suggestions: suggestions.join(', ') })}</p>
                )}
              </Notice>
            )}
          </form>
        )}
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <div>
        <p className="text-sm font-medium text-[color:var(--tx1)]">{mailbox.address}</p>
        {mailbox.status === 'suspended' && mailbox.statusReason && (
          <Notice tone="danger">{mailbox.statusReason}</Notice>
        )}
        <Link
          className="mt-1 inline-flex text-sm text-[color:var(--lnk)] hover:underline"
          to={`/admin/agents/${agentId}/mailbox`}
        >
          {t('email.openMailbox')}
        </Link>
      </div>

      <fieldset className="flex flex-col gap-2" disabled={!canManage}>
        <legend className="text-sm font-medium text-[color:var(--tx1)]">{t('email.sending')}</legend>
        {SEND_POLICIES.map((policy) => (
          <label className="flex items-start gap-2 text-sm" key={policy}>
            <input
              checked={mailbox.sendPolicy === policy}
              className="mt-1"
              name="send-policy"
              onChange={() => updateMailbox.mutate({ sendPolicy: policy })}
              type="radio"
              value={policy}
            />
            <span>
              <span className="text-[color:var(--tx1)]">{t(`email.policy.${policy}.label`)}</span>
              <span className="block text-xs text-[color:var(--tx3)]">
                {t(`email.policy.${policy}.detail`)}
              </span>
            </span>
          </label>
        ))}
        <p className="text-xs text-[color:var(--tx3)]">
          {t('email.sendPolicyHelp', { tool: 'email_send' })}
        </p>
      </fieldset>

      {canManage && (
        <div>
          <button
            className="text-sm text-[color:var(--danger-text)] hover:underline"
            onClick={() => setConfirmingDelete(true)}
            type="button"
          >
            {t('email.deleteMailbox')}
          </button>
          <ConfirmDialog
            body={
              t('email.deleteBodyRetired', { address: mailbox.address })
            }
            confirmLabel={t('email.deleteMailbox')}
            destructive
            onCancel={() => setConfirmingDelete(false)}
            onConfirm={() => {
              deleteMailbox.mutate(undefined, { onSuccess: () => setConfirmingDelete(false) })
            }}
            open={confirmingDelete}
            pending={deleteMailbox.isPending}
            title={t('email.deleteTitle')}
          />
        </div>
      )}
    </div>
  )
}
