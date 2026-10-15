import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Checkbox } from '../../primitives/Checkbox'
import { Notice } from '../../primitives/Notice'
import { QueryState } from '../../shared/QueryState'
import {
  useAgentMailbox, useAgentMailboxOptions, useCreateMailbox, useUpdateMailbox,
} from '../../../facades/agent-mailbox/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'

/** The same email doorway for team, private, built-in and personal agents. */
export const AgentEmailSection = ({ agentId }: { agentId: string }) => {
  const { t } = useTranslation('agents')
  const options = useAgentMailboxOptions(agentId)
  const mailboxQuery = useAgentMailbox(agentId)
  const createMailbox = useCreateMailbox(agentId)
  const updateMailbox = useUpdateMailbox(agentId)
  const [localPart, setLocalPart] = useState('')
  const [previewLabel, setPreviewLabel] = useState('')
  const preview = useAgentMailboxOptions(agentId, previewLabel, Boolean(previewLabel))
  const [error, setError] = useState<string | null>(null)
  const mailbox = mailboxQuery.data
  const canManage = mailbox?.canManage ?? options.data?.canManage ?? false
  const needsLabel = !options.data?.proposedAddress
  const labelReviewed = previewLabel === localPart.trim() && Boolean(preview.data?.proposedAddress)
  const pending = createMailbox.isPending || updateMailbox.isPending
  const reportError = (failure: unknown) => setError(formErrorMessage(failure, t('email.updateFailed')))
  const changeEnabled = (enabled: boolean) => {
    setError(null)
    if (mailbox) updateMailbox.mutate({ enabled }, { onError: reportError })
    else createMailbox.mutate(needsLabel ? { localPart: previewLabel } : {}, { onError: reportError })
  }
  return (
    <QueryState errorLabel={t('email.loadFailed')} loadingLabel={t('email.loading')} query={options}>
      {() => (
        <QueryState errorLabel={t('email.loadFailed')} loadingLabel={t('email.loading')} query={mailboxQuery}>
          {() => (
            <div className="grid min-w-0 gap-3" data-testid="agent-email-controls">
              {!options.data?.available ? <Notice tone="info">{t('email.unavailable')}</Notice> : null}
              {!mailbox && options.data?.available ? (
                options.data.proposedAddress ? (
                  <p className="break-all text-sm text-[color:var(--tx2)]">
                    {t('email.proposedAddress', { address: options.data.proposedAddress })}
                  </p>
                ) : canManage ? (
                  <form className="grid gap-2" onSubmit={(event) => {
                    event.preventDefault()
                    setPreviewLabel(localPart.trim())
                  }}>
                    <label className="grid gap-1 text-sm text-[color:var(--tx2)]">
                    {t('email.chooseLabel')}
                    <input autoComplete="off" className="admin-input max-w-sm" maxLength={64} value={localPart}
                      onChange={(event) => setLocalPart(event.target.value)} />
                    <span className="text-xs text-[color:var(--tx3)]">{t('email.chooseLabelHelp')}</span>
                    </label>
                    <div><button className="admin-button admin-button-secondary" type="submit"
                      disabled={!localPart.trim() || preview.isFetching}>{t('email.previewAddress')}</button></div>
                    {previewLabel && previewLabel === localPart.trim() ? (
                      <QueryState errorLabel={t('email.previewFailed')} loadingLabel={t('email.loading')} query={preview}>
                        {() => <p className="break-all text-sm text-[color:var(--tx2)]">
                          {preview.data?.proposedAddress
                            ? t('email.proposedAddress', { address: preview.data.proposedAddress }) : t('email.previewFailed')}
                        </p>}
                      </QueryState>
                    ) : null}
                  </form>
                ) : null
              ) : null}
              <Checkbox target="touch" checked={mailbox?.enabled ?? false} label={t('email.hasEmail')} onChange={changeEnabled}
                disabled={!canManage || pending || (!mailbox && (!options.data?.available
                  || (needsLabel && !labelReviewed)))} />
              {mailbox ? (
                <div className="min-w-0 pl-6">
                  <p className="break-all text-sm text-[color:var(--tx)]">{mailbox.address}</p>
                  <Link className="inline-flex min-h-11 items-center text-sm text-[color:var(--lnk)] hover:underline"
                    to={`/admin/agents/${agentId}/mailbox`}>{t('email.openMailbox')}</Link>
                  {!mailbox.enabled ? <p className="text-xs text-[color:var(--tx3)]">{t('email.disabledHelp')}</p> : null}
                </div>
              ) : null}
              <Checkbox target="touch" checked={mailbox?.canSend ?? false} disabled={!canManage || !mailbox?.enabled || pending}
                label={t('email.canSend')} description={t('email.canSendHelp')} onChange={(canSend) => {
                  setError(null)
                  updateMailbox.mutate({ canSend }, { onError: reportError })
                }} />
              {!canManage ? <p className="text-xs text-[color:var(--tx3)]">{t('email.readOnly')}</p> : null}
              {mailbox?.status === 'suspended' ? <Notice tone="warning">{t('email.suspended')}</Notice> : null}
              {error ? <Notice tone="danger">{error}</Notice> : null}
            </div>
          )}
        </QueryState>
      )}
    </QueryState>
  )
}
