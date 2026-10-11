import { Prisma } from '@prisma/client'
import type { StoreFileInput } from '@nessie/runtime'

/** Link a presented tool image to the exact run that may later render its bytes. */
export const reserveRunToolImageAttachment = (
  input: { organizationId: string; runId: string; toolCallId: string },
): StoreFileInput['admit'] => async (tx, attachmentId) => {
  await tx.$executeRaw(Prisma.sql`INSERT INTO tool_image_attachments
    (attachment_id, organization_id, run_id, tool_call_id)
    VALUES (${attachmentId}::uuid, ${input.organizationId}::uuid, ${input.runId}::uuid, ${input.toolCallId})`)
}
