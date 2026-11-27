import { useTranslation } from 'react-i18next'

const statusKey = {
  pending: 'child.approvalGate.statusPending', completed: 'child.approvalGate.statusApproved',
  declined: 'child.approvalGate.statusRejected', cancelled: 'child.approvalGate.statusCancelled',
  expired: 'child.approvalGate.statusExpired',
} as const

export function FinanceProposalStatus({ status, expiresAt }: {
  status: keyof typeof statusKey; expiresAt: string
}) {
  const { t: decision, i18n } = useTranslation('emailTriggerReplies')
  const { t: approval } = useTranslation('channels')
  return <>
    <p role="status">{approval(statusKey[status])}</p>
    <p>{decision('expires')} <time dateTime={expiresAt}>{new Intl.DateTimeFormat(i18n.language, {
      dateStyle: 'medium', timeStyle: 'short',
    }).format(new Date(expiresAt))}</time></p>
  </>
}

export function FinanceProposalDecision({ approveLabel, canApprove, saving, canUse, decide }: {
  approveLabel: string; canApprove: boolean; saving: boolean; canUse: () => boolean;
  decide: (value: 'approved' | 'declined') => void
}) {
  const { t: decision } = useTranslation('emailTriggerReplies')
  return <div className="flex flex-wrap gap-2">
    <button type="button" className="admin-button admin-button-primary min-h-11"
      disabled={saving || !canApprove || !canUse()} onClick={() => decide('approved')}>{approveLabel}</button>
    <button type="button" className="admin-button admin-button-secondary min-h-11"
      disabled={saving || !canUse()} onClick={() => decide('declined')}>{decision('decline')}</button>
  </div>
}
