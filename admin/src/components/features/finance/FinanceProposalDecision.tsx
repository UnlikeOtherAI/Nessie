import { useTranslation } from 'react-i18next'
import { financeProposalStatusKey } from '../../../facades/finance-proposals'

export type FinanceProposalStatusCode = keyof typeof financeProposalStatusKey

export function FinanceProposalStatus({ status, expiresAt, showExpiry = true }: {
  status: FinanceProposalStatusCode; expiresAt?: string; showExpiry?: boolean
}) {
  const { t: decision, i18n } = useTranslation('emailTriggerReplies')
  const { t: approval } = useTranslation('channels')
  return <>
    <p role="status">{approval(financeProposalStatusKey[status])}</p>
    {showExpiry && expiresAt ? <p>{decision('expires')} <time dateTime={expiresAt}>{new Intl.DateTimeFormat(i18n.language, {
      dateStyle: 'medium', timeStyle: 'short',
    }).format(new Date(expiresAt))}</time></p> : null}
  </>
}

export function FinanceProposalDecision({
  approveLabel, canApprove, saving, canUse, decide, minHeight = true, declineLabel, hideApprove = false,
}: {
  approveLabel: string; canApprove: boolean; saving: boolean; canUse: () => boolean
  decide: (value: 'approved' | 'declined') => void; minHeight?: boolean; declineLabel?: string; hideApprove?: boolean
}) {
  const { t: decision } = useTranslation('emailTriggerReplies')
  const height = minHeight ? ' min-h-11' : ''
  return <div className="flex flex-wrap gap-2">
    {!hideApprove ? <button type="button" className={'admin-button admin-button-primary' + height}
      disabled={saving || !canApprove || !canUse()} onClick={() => decide('approved')}>{approveLabel}</button> : null}
    <button type="button" className={'admin-button admin-button-secondary' + height}
      disabled={saving || !canUse()} onClick={() => decide('declined')}>{declineLabel ?? decision('decline')}</button>
  </div>
}
