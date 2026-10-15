import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useCommsDraftApproval } from '../../../facades/comms/hooks'
import { useResolveApproval } from '../../../facades/approvals/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { customerCommsKeys } from '../../../facades/comms/keys'
import { Dialog } from '../../shared/Dialog'
import { MailApprovalForm } from '../channels/MailApprovalForm'

/** Only the pinned draft is projected; activity-channel access stays independent. */
export const CommsMailDraftReview = ({ conversationId, onClose }: {
  conversationId: string; onClose: () => void
}) => {
  const { t } = useTranslation('channels')
  const client = useQueryClient()
  const draft = useCommsDraftApproval(conversationId)
  const resolve = useResolveApproval()
  const decide = (resolution: 'approved' | 'rejected') => {
    if (!draft.data) { if (resolution === 'rejected') onClose(); return }
    resolve.mutate({ id: draft.data.approvalId, resolution }, { onSuccess: () => {
      void client.invalidateQueries({ queryKey: customerCommsKeys.all })
      onClose()
    } })
  }
  return <Dialog open onClose={onClose} title={t('child.emailToSend')} size="lg">
    <MailApprovalForm draft={draft.data} loading={draft.isLoading} failed={draft.isError} showHeading={false}
      pending={resolve.isPending} error={resolve.isError ? formErrorMessage(resolve.error, t('child.approvalGate.resolveError')) : null}
      onSend={() => decide('approved')} onCancel={() => decide('rejected')} />
  </Dialog>
}
