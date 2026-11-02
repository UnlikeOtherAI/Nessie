import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { DEFAULT_MAILBOX_SIGNATURE_SETTINGS } from '@nessie/schemas'
import { Notice } from '../../primitives/Notice'
import { Input } from '../../shared/FormControls'
import { QueryState } from '../../shared/QueryState'
import { SwitchRow } from '../../shared/SwitchRow'
import {
  useAgentMailbox, useAgentMailboxOptions, useCreateMailbox, useUpdateMailbox,
} from '../../../facades/agent-mailbox/hooks'
import { useSignatureOverview } from '../../../facades/email-signature/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { MailboxSignatureSection } from '../email-signatures/MailboxSignatureSection'

const localPartOf = (address: string | null | undefined) => address?.split('@')[0] ?? ''
const domainOf = (address: string | null | undefined) => address?.split('@')[1] ?? ''

/**
 * Whether the label a person typed is free, asked of the same address check
 * that proposes one. The check answers with the address it would allocate, so
 * a label already in use comes back numbered — that is "Taken". A Personal
 * Assistant's address follows its person's name, so any address it can give is
 * the one it will use.
 */
const useLabelCheck = (agentId: string, label: string, proposal: string | null, enabled: boolean,
  followsName: boolean) => {
  const wanted = label.trim().toLowerCase()
  const [checked, setChecked] = useState(wanted)
  useEffect(() => {
    const timer = window.setTimeout(() => setChecked(wanted), 300)
    return () => window.clearTimeout(timer)
  }, [wanted])
  const isProposal = Boolean(proposal) && wanted === localPartOf(proposal)
  const check = useAgentMailboxOptions(agentId, checked, enabled && Boolean(checked) && !isProposal)
  if (!wanted) return { state: 'empty' as const, address: null }
  if (isProposal) return { state: 'available' as const, address: proposal }
  if (checked !== wanted || check.isFetching) return { state: 'checking' as const, address: null }
  if (check.isError) return { state: 'failed' as const, address: null }
  const address = check.data?.proposedAddress ?? null
  if (!address) return { state: 'invalid' as const, address: null }
  return { state: followsName || localPartOf(address) === wanted ? 'available' as const : 'taken' as const, address }
}

/** The same email doorway for team, private, built-in and personal agents. */
export const AgentEmailSection = ({ agentId, followsName = false }: {
  agentId: string
  /** A Personal Assistant: its address is made from its person's name rather than typed. */
  followsName?: boolean
}) => {
  const { t } = useTranslation('agents')
  const options = useAgentMailboxOptions(agentId)
  const mailboxQuery = useAgentMailbox(agentId)
  const createMailbox = useCreateMailbox(agentId)
  const updateMailbox = useUpdateMailbox(agentId)
  const proposal = options.data?.proposedAddress ?? null
  const [label, setLabel] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const mailbox = mailboxQuery.data
  const canManage = mailbox?.canManage ?? options.data?.canManage ?? false
  const signatureOverview = useSignatureOverview(Boolean(mailbox))
  // The field starts from the proposed address and is the person's once they type.
  const typed = label ?? localPartOf(proposal)
  const naming = !mailbox && canManage && Boolean(options.data?.available) && !(followsName && proposal)
  const check = useLabelCheck(agentId, typed, proposal, naming, followsName)
  const pending = createMailbox.isPending || updateMailbox.isPending
  const reportError = (failure: unknown) => setError(formErrorMessage(failure, t('email.updateFailed')))
  const changeEnabled = (enabled: boolean) => {
    setError(null)
    if (mailbox) updateMailbox.mutate({ enabled }, { onError: reportError })
    else createMailbox.mutate(check.address === proposal ? {} : { localPart: typed.trim().toLowerCase() },
      { onError: reportError })
  }
  const domain = domainOf(check.address ?? proposal)
  return (
    <QueryState errorLabel={t('email.loadFailed')} loadingLabel={t('email.loading')} query={options}>
      {() => (
        <QueryState errorLabel={t('email.loadFailed')} loadingLabel={t('email.loading')} query={mailboxQuery}>
          {() => (
            <div className="grid min-w-0 gap-3" data-testid="agent-email-controls">
              {!options.data?.available ? <Notice tone="info">{t('email.unavailable')}</Notice> : null}
              <SwitchRow checked={mailbox?.enabled ?? false} label={t('email.address')} onChange={changeEnabled}
                disabled={!canManage || pending || (!mailbox && (!options.data?.available
                  || (naming ? check.state !== 'available' : !proposal)))} />
              {mailbox ? (
                <div className="min-w-0">
                  <p className="break-all text-sm text-[color:var(--tx)]">{mailbox.address}</p>
                  <Link className="inline-flex min-h-11 items-center text-sm text-[color:var(--lnk)] hover:underline"
                    to={`/admin/agents/${agentId}/mailbox`}>{t('email.openMailbox')}</Link>
                  {!mailbox.enabled ? <p className="text-xs text-[color:var(--tx3)]">{t('email.disabledHelp')}</p> : null}
                </div>
              ) : naming ? (
                <div className="grid min-w-0 gap-1">
                  {/* The domain stays whole beside the name, or moves under it on a narrow screen. */}
                  <div className="flex min-w-0 max-w-md flex-wrap items-center gap-1">
                    <Input aria-label={t('email.addressName')} autoComplete="off" className="min-w-0 flex-1 basis-40"
                      maxLength={64} onChange={(event) => setLabel(event.target.value)} value={typed} />
                    {domain ? (
                      <span className="max-w-full flex-none text-sm text-[color:var(--tx2)] [overflow-wrap:anywhere]">
                        @{domain}
                      </span>
                    ) : null}
                  </div>
                  {check.state === 'empty' || check.state === 'checking' ? null : (
                    <span className={['text-sm', check.state === 'available'
                      ? 'text-[color:var(--success-text)]' : 'text-[color:var(--danger-text)]'].join(' ')}
                    role="status">{t(`email.labelState.${check.state}`)}</span>
                  )}
                </div>
              ) : proposal && options.data?.available ? (
                <p className="break-all text-sm text-[color:var(--tx2)]">{proposal}</p>
              ) : null}
              <SwitchRow checked={mailbox?.canSend ?? false} description={t('email.canSendHelp')}
                disabled={!canManage || !mailbox?.enabled || pending} label={t('email.canSend')}
                onChange={(canSend) => {
                  setError(null)
                  updateMailbox.mutate({ canSend }, { onError: reportError })
                }} />
              {!canManage ? <p className="text-xs text-[color:var(--tx3)]">{t('email.readOnly')}</p> : null}
              {mailbox?.status === 'suspended' ? <Notice tone="warning">{t('email.suspended')}</Notice> : null}
              {error ? <Notice tone="danger">{error}</Notice> : null}
              {mailbox && canManage ? (
                <MailboxSignatureSection
                  address={mailbox.address}
                  agentName={mailbox.displayName}
                  onSave={(change) => {
                    setError(null)
                    updateMailbox.mutate({ signature: change }, { onError: reportError })
                  }}
                  overview={signatureOverview.data ?? null}
                  saving={pending}
                  settings={mailbox.signature ?? DEFAULT_MAILBOX_SIGNATURE_SETTINGS}
                />
              ) : null}
            </div>
          )}
        </QueryState>
      )}
    </QueryState>
  )
}
