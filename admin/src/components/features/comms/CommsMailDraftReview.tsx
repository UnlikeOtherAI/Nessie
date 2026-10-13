import { useQuery, useQueryClient } from '@tanstack/react-query'
import { EmailDraftPreviewSchema } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { useApiClient } from '../../../providers/ApiClientProvider'
import { useResolveApproval } from '../../../facades/approvals/hooks'
import { customerCommsKeys } from '../../../facades/comms/keys'
import { Dialog } from '../../shared/Dialog'
import { MailApprovalForm } from '../channels/MailApprovalForm'

/** Only the pinned draft is projected; activity-channel access stays independent. */
export const CommsMailDraftReview = ({ conversationId, onClose }: {
  conversationId: string; onClose: () => void
}) => {
  const { t } = useTranslation('channels')
  const api = useApiClient()
  const client = useQueryClient()
  const draft = useQuery({
    queryKey: [...customerCommsKeys.conversation(conversationId), 'draft-approval'],
    queryFn: async () => EmailDraftPreviewSchema.parse(
      await api.get(`/api/comms/conversations/${conversationId}/draft-approval`)),
    placeholderData: undefined, gcTime: 0, staleTime: 0, retry: false,
  })
  const resolve = useResolveApproval()
  const decide = (resolution: 'approved' | 'rejected') => {
    if (!draft.data) { if (resolution === 'rejected') onClose(); return }
    resolve.mutate({ id: draft.data.approvalId, resolution }, { onSuccess: () => {
      void client.invalidateQueries({ queryKey: customerCommsKeys.all })
      onClose()
    } })
  }
  return <Dialog open onClose={onClose} title={t('child.emailToSend')} size="lg">
    <MailApprovalForm draft={draft.data} loading={draft.isLoading} failed={draft.isError}
      pending={resolve.isPending} error={resolve.isError ? t('child.approvalGate.resolveError') : null}
      onSend={() => decide('approved')} onCancel={() => decide('rejected')} />
  </Dialog>
}
