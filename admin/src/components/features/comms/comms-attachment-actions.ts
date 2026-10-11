import { createContext, useContext } from 'react'

import type { ViewableAttachment } from '../../shared/AttachmentViewer'

/**
 * What a timeline's attachments can do beyond showing themselves: open the
 * one full-size viewer the timeline owns, and — for a person who manages the
 * channel — ask again for a customer's file whose download was given up on.
 * Provided once by `CommsTimeline`, so no bubble or group has to thread it.
 */
export type CommsAttachmentActions = {
  open: (attachment: ViewableAttachment) => void
  /** Null when the reader may not ask again. */
  retry: ((messageId: string) => void) | null
  /** The message whose files are being asked for again, while that request runs. */
  retrying: string | null
}

export const CommsAttachmentActionsContext = createContext<CommsAttachmentActions | null>(null)

export const useCommsAttachmentActions = (): CommsAttachmentActions | null => useContext(CommsAttachmentActionsContext)
