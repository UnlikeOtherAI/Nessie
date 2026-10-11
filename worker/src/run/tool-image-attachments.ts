import { Prisma } from '@prisma/client'
import type { StoreFileInput } from '@nessie/runtime'

/** Link a presented tool image to the exact run that may later render its bytes. */
export const reserveRunToolImageAttachment = (
  input: { organizationId: string; runId: string; toolCallId: string },
): NonNullable<StoreFileInput['admit']> => async (tx, attachmentId) => {
  await tx.$executeRaw(Prisma.sql`INSERT INTO tool_image_attachments
    (attachment_id, organization_id, tool_call_id)
    VALUES (${attachmentId}::uuid, ${input.organizationId}::uuid, ${input.toolCallId})`)
  await tx.$executeRaw(Prisma.sql`INSERT INTO tool_image_attachment_runs
    (attachment_id, run_id, tool_call_id)
    VALUES (${attachmentId}::uuid, ${input.runId}::uuid, ${input.toolCallId})`)
}

/** Grant a newly authorized continuation run access to an existing stored image. */
export const linkExistingRunToolImageAttachment = async (
  tx: Prisma.TransactionClient,
  input: { attachmentId: string; organizationId: string; runId: string; toolCallId: string },
): Promise<void> => {
  const inserted = await tx.$executeRaw(Prisma.sql`INSERT INTO tool_image_attachment_runs
    (attachment_id, run_id, tool_call_id)
    SELECT attachment_id, ${input.runId}::uuid, ${input.toolCallId}
    FROM tool_image_attachments
    WHERE attachment_id = ${input.attachmentId}::uuid AND organization_id = ${input.organizationId}::uuid
    ON CONFLICT (attachment_id, run_id) DO NOTHING`)
  if (inserted === 0) {
    const existing = await tx.$queryRaw<Array<{ attachment_id: string }>>(Prisma.sql`SELECT attachment_id
      FROM tool_image_attachment_runs WHERE attachment_id = ${input.attachmentId}::uuid
        AND run_id = ${input.runId}::uuid`)
    if (!existing.length) throw new Error('The browser image is no longer available.')
  }
}
