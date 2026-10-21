import type { ViewableAttachment } from '../../shared/AttachmentViewer'
import { AttachmentFileButton } from '../../shared/AttachmentFileButton'

export type EmailAttachment = ViewableAttachment & { sizeBytes: number }

/** The same received-file doorway for hosted and live-provider mail. */
export const EmailMessageAttachments = ({ attachments, onOpen }: {
  attachments: EmailAttachment[]
  onOpen: (attachment: ViewableAttachment) => void
  token: string | null
}) => (
  <ul className="email-attachments" data-testid="email-attachments">
    {attachments.map((attachment) => (
      <li className="w-full max-w-sm" key={attachment.id}>
        <AttachmentFileButton attachment={attachment} onOpen={onOpen} sizeBytes={attachment.sizeBytes} />
      </li>
    ))}
  </ul>
)
