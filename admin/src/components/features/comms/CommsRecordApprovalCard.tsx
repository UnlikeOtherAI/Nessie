import { useTranslation } from 'react-i18next'
import { CommsRecordApprovalContextSchema } from '@nessie/schemas'

import { useCommsConversationRecords } from '../../../facades/comms/records'
import { CommsRecordLines } from './CommsRecordLines'

/**
 * A `clients.record.apply` card in the agent's activity or a Personal
 * Assistant conversation (docs/standards/clients-records.md → "Approval").
 * It is the conversation's own record line, read as the viewer — the same
 * component the Inbox draws under the customer's message, with the same
 * Approve and Cancel — so the card and the Inbox can never disagree. A reader
 * who may not read the conversation sees the card's fixed sentence and no
 * buttons; nothing the customer or the agent wrote is drawn as Markdown.
 */
export const CommsRecordApprovalCard = ({ context, fallback }: {
  context: Record<string, unknown> | null | undefined
  fallback: string
}) => {
  const { t } = useTranslation('comms')
  const parsed = CommsRecordApprovalContextSchema.safeParse(context ?? null)
  const conversationId = parsed.success ? parsed.data.clientsRecord.conversationId : ''
  const records = useCommsConversationRecords(conversationId, parsed.success)
  const record = parsed.success
    ? records.data?.records.find((entry) => entry.id === parsed.data.clientsRecord.entryId) : undefined
  if (!record) {
    return <p className="text-sm text-[color:var(--tx2)] [overflow-wrap:anywhere]">
      {records.isLoading ? t('records.loading') : fallback}
    </p>
  }
  return <CommsRecordLines conversationId={conversationId} flagged={false} records={[record]} />
}
