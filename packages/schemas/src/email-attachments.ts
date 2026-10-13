import { z } from 'zod'
import { MESSAGE_ATTACHMENT_LIMIT } from './messaging.js'

export const EmailAttachmentIdsSchema = z.array(z.string().uuid()).max(MESSAGE_ATTACHMENT_LIMIT)
  .refine((ids) => new Set(ids).size === ids.length, 'Attachment IDs must be distinct')
