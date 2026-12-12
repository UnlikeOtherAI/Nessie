import { createContext, useContext } from 'react'

/**
 * Where a message feed reads its files from. Everywhere a feed is drawn for
 * someone in the conversation, nothing is provided and the files come from the
 * ordinary routes (`/api/v1/knowledge/messages/:id/attachments`, `/api/attachments/:id`),
 * judged by the ordinary access check. The supervisors' read
 * (`SupervisedConversationsReader`) provides its own routes, which check the
 * supervisors' arm instead (docs/standards/member-supervision.md), so one feed
 * draws both and the ordinary check is never widened.
 */
export type MessageAttachmentSource = {
  listPath: (messageId: string) => string
  filePath: (attachmentId: string) => string
  thumbnailPath: (attachmentId: string) => string
}

export const MessageAttachmentSourceContext = createContext<MessageAttachmentSource | null>(null)

export const useMessageAttachmentSource = (): MessageAttachmentSource | null =>
  useContext(MessageAttachmentSourceContext)
