import { z } from 'zod'
import { ConnectedMailAccountRecordSchema } from './connected-mail.js'
import { CommsEndpointListResponseSchema } from './customer-comms.js'

/** One mail account and the same viewer's optional Add channel choice. */
export const CommsMailDirectoryEntrySchema = z.object({
  account: ConnectedMailAccountRecordSchema.nullable(),
  availableMailbox: CommsEndpointListResponseSchema.shape.availableMailboxes.element.nullable(),
})
